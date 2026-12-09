import { fetchChatPage, CHAT_PAGE_TOO_LARGE_REASON } from './fetch-chat';
import { parseChatGptSourceDetailed } from './chatgpt-source-adapter';
import {
  validateCanonicalDocument,
  type CanonicalDocument
} from './canonical-document';
import type { ConversationStats, ParserDiagnostics } from './parse-chat';

export const RETRIEVAL_DEADLINE_MS = 12_000;
export const MAX_CANONICAL_RESPONSE_BYTES = 16 * 1024 * 1024;

export type ConversationRetrievalFailure =
  | {
      ok: false;
      code:
        | 'INVALID_SHARE_URL'
        | 'UPSTREAM_ACCESS_DENIED'
        | 'CONVERSATION_UNAVAILABLE'
        | 'UPSTREAM_TIMEOUT'
        | 'UPSTREAM_RATE_LIMITED'
        | 'UPSTREAM_UNAVAILABLE'
        | 'RESPONSE_TOO_LARGE'
        | 'INVALID_UPSTREAM_CONTENT'
        | 'INVALID_CANONICAL_DOCUMENT'
        | 'CANONICAL_RESPONSE_TOO_LARGE'
        | 'REDIRECT_ERROR'
        | 'REQUEST_CANCELLED'
        | 'INTERNAL_PROCESSING_ERROR';
      message: string;
      httpStatus: number;
      upstreamStatus?: number;
      upstreamDurationMs?: number;
      upstreamBytes?: number;
    };

export type ConversationRetrievalSuccess = {
  ok: true;
  document: CanonicalDocument;
  upstreamStatus: number;
  upstreamDurationMs: number;
  upstreamBytes: number;
  parsingDurationMs: number;
  canonicalBytes?: number;
  diagnostics: ParserDiagnostics;
  stats: ConversationStats;
};

export type ConversationRetrievalResult =
  | ConversationRetrievalSuccess
  | ConversationRetrievalFailure;

export type RetrieveConversationOptions = {
  signal?: AbortSignal;
  deadlineMs?: number;
  sleep?: (delayMs: number) => Promise<void>;
  random?: () => number;
};

function cancelled(code: 'REQUEST_CANCELLED' = 'REQUEST_CANCELLED'): ConversationRetrievalFailure {
  return {
    ok: false,
    code,
    message: 'The conversation retrieval request was cancelled.',
    httpStatus: 499
  };
}

export async function retrieveCanonicalConversation(
  shareUrl: string,
  options: RetrieveConversationOptions = {}
): Promise<ConversationRetrievalResult> {
  const deadlineMs = options.deadlineMs ?? RETRIEVAL_DEADLINE_MS;
  const startedAt = Date.now();

  if (options.signal?.aborted) return cancelled();
  if (deadlineMs <= 0) {
    return {
      ok: false,
      code: 'UPSTREAM_TIMEOUT',
      message: 'The conversation retrieval deadline expired.',
      httpStatus: 504
    };
  }

  let fetched;
  try {
    fetched = await fetchChatPage(shareUrl, Math.max(1, deadlineMs - (Date.now() - startedAt)), {
      signal: options.signal,
      sleep: options.sleep,
      random: options.random
    });
  } catch {
    return {
      ok: false,
      code: 'INTERNAL_PROCESSING_ERROR',
      message: 'The conversation could not be retrieved.',
      httpStatus: 500
    };
  }

  if (options.signal?.aborted) return cancelled();
  if (!fetched.ok) {
    if (fetched.category === 'INVALID_URL') {
      return {
        ok: false,
        code: 'INVALID_SHARE_URL',
        message: 'The supplied conversation link is invalid.',
        httpStatus: 400
      };
    }
    if (fetched.category === 'ACCESS_DENIED') {
      return {
        ok: false,
        code: 'UPSTREAM_ACCESS_DENIED',
        message: 'This shared conversation is not accessible.',
        httpStatus: 403,
        upstreamStatus: fetched.status
      };
    }
    if (fetched.category === 'RESOURCE_NOT_FOUND') {
      return {
        ok: false,
        code: 'CONVERSATION_UNAVAILABLE',
        message: 'This shared conversation was not found or has expired.',
        httpStatus: 410,
        upstreamStatus: fetched.status
      };
    }
    if (fetched.category === 'UPSTREAM_TIMEOUT') {
      return {
        ok: false,
        code: 'UPSTREAM_TIMEOUT',
        message: 'The upstream conversation request timed out.',
        httpStatus: 504
      };
    }
    if (fetched.category === 'UPSTREAM_RATE_LIMITED') {
      return {
        ok: false,
        code: 'UPSTREAM_RATE_LIMITED',
        message: 'The upstream provider is temporarily rate limiting requests.',
        httpStatus: 429,
        upstreamStatus: fetched.status
      };
    }
    if (fetched.category === 'RESPONSE_TOO_LARGE') {
      return {
        ok: false,
        code: 'RESPONSE_TOO_LARGE',
        message: CHAT_PAGE_TOO_LARGE_REASON,
        httpStatus: 413,
        upstreamStatus: fetched.status,
        upstreamDurationMs: fetched.durationMs
      };
    }
    if (fetched.category === 'REDIRECT_ERROR') {
      return {
        ok: false,
        code: 'REDIRECT_ERROR',
        message: 'The upstream redirect target was not allowed.',
        httpStatus: 400,
        upstreamStatus: fetched.status
      };
    }
    if (fetched.category === 'UPSTREAM_UNAVAILABLE' || fetched.category === 'NETWORK_ERROR') {
      return {
        ok: false,
        code: 'UPSTREAM_UNAVAILABLE',
        message: 'The upstream conversation service is temporarily unavailable.',
        httpStatus: 502,
        upstreamStatus: fetched.status || undefined
      };
    }
    return {
      ok: false,
      code: 'INVALID_UPSTREAM_CONTENT',
      message: 'The upstream conversation response was not usable.',
      httpStatus: 422,
      upstreamStatus: fetched.status
    };
  }

  if (options.signal?.aborted) return cancelled();
  if (Date.now() - startedAt >= deadlineMs) {
    return {
      ok: false,
      code: 'UPSTREAM_TIMEOUT',
      message: 'The conversation retrieval deadline expired.',
      httpStatus: 504
    };
  }

  const parsingStartedAt = Date.now();
  const parsed = parseChatGptSourceDetailed(fetched.html, {
    upstreamStatus: fetched.status,
    contentType: fetched.contentType
  });
  const parsingDurationMs = Date.now() - parsingStartedAt;

  if (options.signal?.aborted) return cancelled();
  if (!parsed.ok) {
    const unavailable = parsed.classification === 'EXPIRED_OR_UNAVAILABLE';
    const restricted =
      parsed.classification === 'AUTH_REQUIRED'
      || parsed.classification === 'ACCESS_DENIED'
      || parsed.classification === 'CAPTCHA_OR_CHALLENGE';
    return {
      ok: false,
      code: restricted
        ? 'UPSTREAM_ACCESS_DENIED'
        : unavailable
          ? 'CONVERSATION_UNAVAILABLE'
          : 'INVALID_UPSTREAM_CONTENT',
      message: parsed.message,
      httpStatus: restricted ? 403 : unavailable ? 410 : 422,
      upstreamStatus: fetched.status,
      upstreamDurationMs: Date.now() - startedAt,
      upstreamBytes: fetched.bytes
    };
  }

  const validated = validateCanonicalDocument(parsed.document);
  if (!validated.ok) {
    return {
      ok: false,
      code: 'INVALID_CANONICAL_DOCUMENT',
      message: 'The extracted conversation could not be represented safely.',
      httpStatus: 422,
      upstreamStatus: fetched.status,
      upstreamDurationMs: Date.now() - startedAt,
      upstreamBytes: fetched.bytes
    };
  }

  return {
    ok: true,
    document: validated.document,
    upstreamStatus: fetched.status,
    upstreamDurationMs: Date.now() - startedAt,
    upstreamBytes: fetched.bytes,
    parsingDurationMs,
    diagnostics: parsed.diagnostics,
    stats: parsed.stats
  };
}

export function serializeCanonicalConversation(
  document: CanonicalDocument
): { ok: true; json: string; bytes: number } | { ok: false } {
  const json = JSON.stringify({ ok: true, document });
  const bytes = Buffer.byteLength(json, 'utf8');
  if (bytes > MAX_CANONICAL_RESPONSE_BYTES) return { ok: false };
  return { ok: true, json, bytes };
}
