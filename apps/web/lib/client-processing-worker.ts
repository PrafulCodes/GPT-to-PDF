import {
  prepareCanonicalDocument,
  type ClientProcessingResult,
  type PreparedDocument
} from './client-document-processing';
import type { CanonicalDocument } from './canonical-document';

export type ClientProcessingRequest = {
  type: 'process';
  jobId: string;
  document: CanonicalDocument;
  coldWorkerInitializationMs?: number;
};

export type ClientProcessingCancel = {
  type: 'cancel';
  jobId: string;
};

export type ClientProcessingProgress = {
  type: 'progress';
  jobId: string;
  phase: 'validating' | 'normalizing' | 'preparing-math' | 'serializing';
  processedUnits: number;
  totalUnits: number;
};

export type ClientProcessingReady = {
  type: 'ready';
};

export type ClientProcessingResponse =
  | ClientProcessingReady
  | {
      type: 'success';
      jobId: string;
      result: PreparedDocument;
      transferBytes: number;
    }
  | {
      type: 'failure';
      jobId: string;
      result: ClientProcessingResult;
    }
  | ClientProcessingProgress;
