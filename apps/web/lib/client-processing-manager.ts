import type { CanonicalDocument } from './canonical-document';
import type {
  ClientProcessingCancel,
  ClientProcessingRequest,
  ClientProcessingResponse
} from './client-processing-worker';
import type { PreparedDocument } from './client-document-processing';

export type WorkerProcessingProgress = {
  type: 'progress';
  jobId: string;
  phase: 'validating' | 'normalizing' | 'preparing-math' | 'serializing';
  processedUnits: number;
  totalUnits: number;
};

export type WorkerProcessingResult =
  | {
      ok: true;
      document: PreparedDocument;
      transferBytes: number;
      workerInitializationMs?: number;
      postMessageDurationMs: number;
      endToEndMs: number;
    }
  | { ok: false; code: string; message: string };

export class ClientDocumentProcessor {
  private worker: Worker | null = null;
  private workerReady: Promise<number> | null = null;
  private resolveWorkerReady: ((elapsedMs: number) => void) | null = null;
  private rejectWorkerReady: ((error: Error) => void) | null = null;
  private activeJobId: string | null = null;
  private activeResolve: ((result: WorkerProcessingResult) => void) | null = null;
  private deadlineTimer: ReturnType<typeof setTimeout> | null = null;
  private activeStartedAt = 0;
  private activeWorkerInitializationMs: number | undefined;
  private activePostMessageDurationMs = 0;

  constructor(
    private readonly onProgress?: (progress: WorkerProcessingProgress) => void
  ) {}

  process(
    document: CanonicalDocument,
    timeoutMs = 10_000
  ): Promise<WorkerProcessingResult> {
    if (this.activeJobId) {
      return Promise.resolve({
        ok: false,
        code: 'RESOURCE_LIMIT_EXCEEDED',
        message: 'One client processing job is already active.'
      });
    }
    if (typeof Worker === 'undefined') {
      return Promise.resolve({
        ok: false,
        code: 'WORKER_UNAVAILABLE',
        message: 'Web Workers are unavailable in this browser.'
      });
    }

    const jobId = crypto.randomUUID();
    const coldWorker = this.worker === null;
    this.activeJobId = jobId;
    this.activeStartedAt = performance.now();
    this.activeWorkerInitializationMs = undefined;
    this.activePostMessageDurationMs = 0;

    if (!this.worker) {
      const workerCreatedAt = performance.now();
      this.worker = new Worker(
        new URL('./client-processing.worker.ts', import.meta.url),
        { type: 'module', name: 'gptpdf-document-processing' }
      );
      this.workerReady = new Promise<number>((resolve, reject) => {
        this.resolveWorkerReady = resolve;
        this.rejectWorkerReady = reject;
      });
      this.worker.onmessage = (event: MessageEvent<ClientProcessingResponse>) => {
        const message = event.data;
        if (message.type === 'ready') {
          this.resolveWorkerReady?.(performance.now() - workerCreatedAt);
          this.resolveWorkerReady = null;
          this.rejectWorkerReady = null;
          return;
        }
        if (!this.activeJobId || message.jobId !== this.activeJobId) return;

        if (message.type === 'progress') {
          this.onProgress?.({
            type: 'progress',
            jobId: message.jobId,
            phase: message.phase,
            processedUnits: message.processedUnits,
            totalUnits: message.totalUnits
          });
          return;
        }

        if (message.type === 'success') {
          this.complete({
            ok: true,
            document: message.result,
            transferBytes: message.transferBytes,
            ...(this.activeWorkerInitializationMs === undefined
              ? {}
              : { workerInitializationMs: this.activeWorkerInitializationMs }),
            postMessageDurationMs: this.activePostMessageDurationMs,
            endToEndMs: performance.now() - this.activeStartedAt
          });
          return;
        }

        if (message.type === 'failure') {
          const result = message.result;
          this.complete({
            ok: false,
            code: result.ok ? 'PROCESSING_FAILED' : result.code,
            message: result.ok ? 'Unexpected client processing failure.' : result.message
          });
        }
      };
      this.worker.onerror = () => {
        this.rejectWorkerReady?.(new Error('The client processing worker failed.'));
        this.resolveWorkerReady = null;
        this.rejectWorkerReady = null;
        this.worker?.terminate();
        this.worker = null;
        this.workerReady = null;
        this.complete({
          ok: false,
          code: 'WORKER_PROCESSING_FAILED',
          message: 'The client processing worker failed.'
        });
      };
    }

    return new Promise<WorkerProcessingResult>((resolve) => {
      this.activeResolve = resolve;

      this.deadlineTimer = setTimeout(() => {
        this.cancel(jobId);
        this.worker?.terminate();
        this.worker = null;
        this.workerReady = null;
        this.complete({
          ok: false,
          code: 'WORKER_DEADLINE',
          message: 'Client document processing exceeded its deadline.'
        });
      }, timeoutMs);

      const ready = this.workerReady;
      if (!ready) {
        this.complete({
          ok: false,
          code: 'WORKER_PROCESSING_FAILED',
          message: 'The client processing worker did not initialize.'
        });
        return;
      }

      void ready.then((initializationMs) => {
        if (!this.activeJobId || this.activeJobId !== jobId) return;
        const request: ClientProcessingRequest = {
          type: 'process',
          jobId,
          document,
          ...(coldWorker ? { coldWorkerInitializationMs: initializationMs } : {})
        };
        const postStartedAt = performance.now();
        this.worker?.postMessage(request);
        this.activePostMessageDurationMs = performance.now() - postStartedAt;
        if (coldWorker) {
          this.activeWorkerInitializationMs = initializationMs;
        }
      }).catch(() => {
        if (this.activeJobId === jobId) {
          this.complete({
            ok: false,
            code: 'WORKER_PROCESSING_FAILED',
            message: 'The client processing worker failed to initialize.'
          });
        }
      });
    });
  }

  cancel(jobId = this.activeJobId || '') {
    if (!jobId || jobId !== this.activeJobId) return;
    const cancel: ClientProcessingCancel = { type: 'cancel', jobId };
    this.worker?.postMessage(cancel);
  }

  terminate() {
    if (this.activeJobId) {
      this.complete({
        ok: false,
        code: 'CANCELLED',
        message: 'Client document processing was cancelled.'
      });
    }
    if (this.deadlineTimer) clearTimeout(this.deadlineTimer);
    this.deadlineTimer = null;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.workerReady = null;
    this.resolveWorkerReady = null;
    this.rejectWorkerReady = null;
  }

  private complete(result: WorkerProcessingResult) {
    if (this.deadlineTimer) clearTimeout(this.deadlineTimer);
    this.deadlineTimer = null;
    const resolve = this.activeResolve;
    this.activeResolve = null;
    this.activeJobId = null;
    resolve?.(result);
  }
}
