import { validateCanonicalDocument, type CanonicalDocument } from './canonical-document';
import type { ClientProcessingResponse } from './client-processing-worker';

export const CLIENT_RESPONSE_BYTE_BUDGET = 16 * 1024 * 1024;

export type ClientConversationFailure =
  | {
      ok: false;
      code:
        | 'INVALID_REQUEST'
        | 'INVALID_RESPONSE'
        | 'UNSUPPORTED_SCHEMA'
        | 'RESOURCE_LIMIT_EXCEEDED'
        | 'CANCELLED'
        | 'NETWORK_ERROR';
      message: string;
      status?: number;
    };

export type ClientConversationResult =
  | { ok: true; document: CanonicalDocument; responseBytes: number }
  | ClientConversationFailure;

export async function retrieveCanonicalDocumentForClient(
  shareUrl: string,
  signal?: AbortSignal
): Promise<ClientConversationResult> {
  if (signal?.aborted) {
    return { ok: false, code: 'CANCELLED', message: 'Conversation retrieval was cancelled.' };
  }

  let response: Response;
  try {
    response = await fetch('/api/conversation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ shareUrl }),
      signal,
      cache: 'no-store'
    });
  } catch (error) {
    if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      return { ok: false, code: 'CANCELLED', message: 'Conversation retrieval was cancelled.' };
    }
    return { ok: false, code: 'NETWORK_ERROR', message: 'The conversation could not be retrieved.' };
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return { ok: false, code: 'INVALID_RESPONSE', message: 'The conversation response was not JSON.', status: response.status };
  }

  if (!response.body) {
    return { ok: false, code: 'INVALID_RESPONSE', message: 'The conversation response had no body.', status: response.status };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const cancelOnAbort = () => {
    void reader.cancel('cancelled').catch(() => {});
  };
  signal?.addEventListener('abort', cancelOnAbort, { once: true });

  try {
    while (true) {
      if (signal?.aborted) {
        await reader.cancel('cancelled').catch(() => {});
        return { ok: false, code: 'CANCELLED', message: 'Conversation retrieval was cancelled.' };
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > CLIENT_RESPONSE_BYTE_BUDGET) {
        await reader.cancel('response too large').catch(() => {});
        return { ok: false, code: 'RESOURCE_LIMIT_EXCEEDED', message: 'The conversation response exceeds the client budget.', status: response.status };
      }
      chunks.push(value);
    }
  } finally {
    signal?.removeEventListener('abort', cancelOnAbort);
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return { ok: false, code: 'INVALID_RESPONSE', message: 'The conversation response was malformed.', status: response.status };
  }

  if (!response.ok) {
    const error = payload as { error?: { code?: string; message?: string } };
    return {
      ok: false,
      code: 'INVALID_RESPONSE',
      message: error.error?.message || 'The conversation retrieval request failed.',
      status: response.status
    };
  }

  if (!payload || typeof payload !== 'object' || !('document' in payload)) {
    return { ok: false, code: 'INVALID_RESPONSE', message: 'The conversation response is missing its document.', status: response.status };
  }

  const documentPayload = (payload as { document: unknown }).document;
  const validated = validateCanonicalDocument(documentPayload);
  if (!validated.ok) {
    return {
      ok: false,
      code: validated.code === 'unsupported-schema' ? 'UNSUPPORTED_SCHEMA' : 'INVALID_RESPONSE',
      message: validated.message,
      status: response.status
    };
  }

  return { ok: true, document: validated.document, responseBytes: total };
}

export type ClientWorkerProgress = Extract<ClientProcessingResponse, { type: 'progress' }>;
