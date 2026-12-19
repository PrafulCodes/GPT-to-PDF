import { NextRequest } from 'next/server';
import { z } from 'zod';
import {
  MAX_CANONICAL_RESPONSE_BYTES,
  RETRIEVAL_DEADLINE_MS,
  retrieveCanonicalConversation,
  serializeCanonicalConversation
} from '../../../lib/conversation-retrieval';
import {
  acquireConversationRetrievalSlot,
  enforceGenerateRateLimits
} from '../../../lib/abuse-protection';
import {
  getClientIp,
  getRequestFingerprint,
  getUserAgent,
  logSecurityEvent,
  readJsonBodyWithLimit
} from '../../../lib/security';

export const runtime = 'nodejs';
export const maxDuration = 20;

const MAX_REQUEST_BODY_BYTES = 100 * 1024;

const conversationSchema = z.object({
  shareUrl: z.string().trim().min(1).max(2048)
}).strict();

function response(status: number, payload: Record<string, unknown>, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      ...headers
    }
  });
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {}
) {
  return response(status, { ok: false, error: { code, message } }, headers);
}

function rawResponse(status: number, json: string, headers: Record<string, string> = {}) {
  return new Response(json, {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      ...headers
    }
  });
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const fingerprint = getRequestFingerprint(ip, getUserAgent(req));

  if (req.signal.aborted) {
    return errorResponse(499, 'REQUEST_CANCELLED', 'The conversation retrieval request was cancelled.');
  }

  const rateLimit = await enforceGenerateRateLimits(ip, fingerprint);
  if (!rateLimit.success) {
    if (rateLimit.unavailable) {
      return errorResponse(
        503,
        'RATE_LIMIT_UNAVAILABLE',
        'Retrieval temporarily unavailable.',
        { 'Retry-After': '30' }
      );
    }

    logSecurityEvent('warn', 'RATE_LIMIT_EXCEEDED', {
      route: '/api/conversation',
      ip
    });
    return errorResponse(
      429,
      'RATE_LIMITED',
      'Retrieval rate limit exceeded.',
      {
        'Retry-After': String(rateLimit.retryAfterSeconds),
        'X-RateLimit-Limit': String(rateLimit.limit),
        'X-RateLimit-Remaining': String(rateLimit.remaining)
      }
    );
  }

  const bodyResult = await readJsonBodyWithLimit(req, MAX_REQUEST_BODY_BYTES, req.signal);
  if (bodyResult.cancelled || req.signal.aborted) {
    return errorResponse(499, 'REQUEST_CANCELLED', 'The conversation retrieval request was cancelled.');
  }
  if (!bodyResult.ok) {
    if (bodyResult.tooLarge) {
      return errorResponse(413, 'REQUEST_TOO_LARGE', 'The request body is too large.');
    }
    return errorResponse(400, 'INVALID_REQUEST', 'Malformed or missing JSON request body.');
  }

  const parsedBody = conversationSchema.safeParse(bodyResult.data);
  if (!parsedBody.success) {
    return errorResponse(400, 'INVALID_REQUEST', 'The request must contain only a valid shareUrl field.');
  }

  let releaseSlot: (() => Promise<void>) | null = null;
  try {
    const slot = await acquireConversationRetrievalSlot();
    if (!slot.acquired) {
      logSecurityEvent('warn', 'SERVER_BUSY', {
        route: '/api/conversation',
        ip
      });
      return errorResponse(503, 'SERVER_BUSY', 'The retrieval service is busy. Try again shortly.');
    }
    releaseSlot = slot.release;

    if (req.signal.aborted) {
      return errorResponse(499, 'REQUEST_CANCELLED', 'The conversation retrieval request was cancelled.');
    }

    const result = await retrieveCanonicalConversation(parsedBody.data.shareUrl, {
      signal: req.signal,
      deadlineMs: RETRIEVAL_DEADLINE_MS
    });

    if (!result.ok) {
      if (result.code === 'INVALID_SHARE_URL') {
        logSecurityEvent('warn', 'INVALID_CHAT_URL', {
          route: '/api/conversation',
          ip,
          reason: 'invalid_share_url'
        });
      }
      return errorResponse(
        result.httpStatus,
        result.code,
        result.message,
        result.httpStatus === 429 ? { 'Retry-After': '1' } : {}
      );
    }

    const serialized = serializeCanonicalConversation(result.document);
    if (!serialized.ok) {
      logSecurityEvent('error', 'PDF_GENERATION_FAILED', {
        route: '/api/conversation',
        stage: 'canonical_response_too_large',
        maxBytes: MAX_CANONICAL_RESPONSE_BYTES
      });
      return errorResponse(413, 'CANONICAL_RESPONSE_TOO_LARGE', 'The extracted conversation is too large to return.');
    }

    return rawResponse(200, serialized.json, {
      'X-Canonical-Schema-Version': '1',
      'X-Retrieval-Upstream-Bytes': String(result.upstreamBytes),
      'X-Retrieval-Canonical-Bytes': String(serialized.bytes)
    });
  } catch {
    logSecurityEvent('error', 'PDF_GENERATION_FAILED', {
      route: '/api/conversation',
      stage: 'retrieval_route_exception'
    });
    return errorResponse(500, 'INTERNAL_PROCESSING_ERROR', 'The conversation could not be retrieved.');
  } finally {
    if (releaseSlot) {
      try {
        await releaseSlot();
      } catch (error) {
        logSecurityEvent('error', 'PDF_GENERATION_FAILED', {
          route: '/api/conversation',
          stage: 'retrieval_slot_release',
          errorType: error instanceof Error ? error.name : typeof error
        });
      }
    }
  }
}
