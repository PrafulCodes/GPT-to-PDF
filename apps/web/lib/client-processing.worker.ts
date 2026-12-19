import { prepareCanonicalDocument } from './client-document-processing';
import type {
  ClientProcessingCancel,
  ClientProcessingRequest,
  ClientProcessingResponse
} from './client-processing-worker';

type WorkerScope = {
  onmessage: ((event: MessageEvent<ClientProcessingRequest | ClientProcessingCancel>) => void) | null;
  postMessage: (message: ClientProcessingResponse) => void;
};

const workerScope = self as unknown as WorkerScope;
let activeJobId: string | null = null;

workerScope.onmessage = (event) => {
  const message = event.data;
  if (message.type === 'cancel') {
    if (activeJobId === message.jobId) activeJobId = null;
    return;
  }

  activeJobId = message.jobId;
  const startedAt = Date.now();
  const totalUnits = message.document.messages.reduce(
    (total, messageBlock) => total + messageBlock.blocks.length,
    0
  );

  workerScope.postMessage({
    type: 'progress',
    jobId: message.jobId,
    phase: 'validating',
    processedUnits: 0,
    totalUnits
  });

  workerScope.postMessage({
    type: 'progress',
    jobId: message.jobId,
    phase: 'normalizing',
    processedUnits: 0,
    totalUnits
  });

  const result = prepareCanonicalDocument(
    message.document,
    startedAt,
    message.coldWorkerInitializationMs
  );

  if (activeJobId !== message.jobId) {
    workerScope.postMessage({
      type: 'failure',
      jobId: message.jobId,
      result: { ok: false, code: 'CANCELLED', message: 'Client document processing was cancelled.' }
    });
    return;
  }

  if (!result.ok) {
    workerScope.postMessage({ type: 'failure', jobId: message.jobId, result });
    activeJobId = null;
    return;
  }

  workerScope.postMessage({
    type: 'progress',
    jobId: message.jobId,
    phase: 'preparing-math',
    processedUnits: totalUnits,
    totalUnits
  });

  const transferJson = JSON.stringify(result.document);
  workerScope.postMessage({
    type: 'progress',
    jobId: message.jobId,
    phase: 'serializing',
    processedUnits: totalUnits,
    totalUnits
  });

  workerScope.postMessage({
    type: 'success',
    jobId: message.jobId,
    result: result.document,
    transferBytes: new TextEncoder().encode(transferJson).byteLength
  });
  activeJobId = null;
};

workerScope.postMessage({ type: 'ready' });
