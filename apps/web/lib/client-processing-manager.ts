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
  | { ok: true; document: PreparedDocument; transferBytes: number }
  | { ok: false; code: string; message: string };

export class ClientDocumentProcessor {
  private worker: Worker | null = null;
  private activeJobId: string | null = null;
  private activeResolve: ((result: WorkerProcessingResult) => void) | null = null;
  private activeReject: ((error: Error) => void) | null = null;
  private deadlineTimer: ReturnType<typeof setTimeout> | null = null;
  private workerStartedAt = 0;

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
    this.activeJobId = jobId;
    this.workerStartedAt = performance.now();

    if (!this.worker) {
      this.worker = new Worker(
        new URL('./client-processing.worker.ts', import.meta.url),
        { type: 'module', name: 'gptpdf-document-processing' }
      );
      this.worker.onmessage = (event: MessageEvent<ClientProcessingResponse>) => {
        const message = event.data;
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
          this.complete({ ok: true, document: message.result, transferBytes: message.transferBytes });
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
        this.complete({
          ok: false,
          code: 'WORKER_PROCESSING_FAILED',
          message: 'The client processing worker failed.'
        });
      };
    }

    return new Promise<WorkerProcessingResult>((resolve, reject) => {
      this.activeResolve = resolve;
      this.activeReject = reject;

      this.deadlineTimer = setTimeout(() => {
        this.cancel(jobId);
        this.worker?.terminate();
        this.worker = null;
        this.complete({
          ok: false,
          code: 'WORKER_DEADLINE',
          message: 'Client document processing exceeded its deadline.'
        });
      }, timeoutMs);

      const request: ClientProcessingRequest = {
        type: 'process',
        jobId,
        document,
        coldWorkerInitializationMs: performance.now() - this.workerStartedAt
      };
      this.worker?.postMessage(request);
    });
  }

  cancel(jobId = this.activeJobId || '') {
    if (!jobId || jobId !== this.activeJobId) return;
    const cancel: ClientProcessingCancel = { type: 'cancel', jobId };
    this.worker?.postMessage(cancel);
  }

  terminate() {
    if (this.deadlineTimer) clearTimeout(this.deadlineTimer);
    this.deadlineTimer = null;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.activeJobId = null;
    this.activeResolve = null;
    this.activeReject = null;
  }

  private complete(result: WorkerProcessingResult) {
    if (this.deadlineTimer) clearTimeout(this.deadlineTimer);
    this.deadlineTimer = null;
    const resolve = this.activeResolve;
    this.activeResolve = null;
    this.activeReject = null;
    this.activeJobId = null;
    resolve?.(result);
  }
}
