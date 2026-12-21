import { NextRequest } from 'next/server';
import { z } from 'zod';
import { trackExportEvent } from '@repo/analytics';

export const runtime = 'nodejs';
export const maxDuration = 60;

import { validateChatGptShareUrl } from '../../../lib/validate-url';
import {
  RETRIEVAL_DEADLINE_MS,
  retrieveCanonicalConversation
} from '../../../lib/conversation-retrieval';
import { createPdfDeadline, generatePdf } from '../../../lib/generate-pdf';
import { incrementPdfGenerationStats } from '../../../lib/pdf-stats';
import { scheduleAfterResponse } from '../../../lib/after-request';
import { createPipelineObserver } from '../../../lib/pipeline-observability';
import { createPdfFileName } from '../../../lib/pdf-filename';
import { acquirePdfConcurrencySlot, enforceGenerateRateLimits } from '../../../lib/abuse-protection';
import {
  getClientIp,
  getRequestFingerprint,
  getUserAgent,
  logSecurityEvent,
  readJsonBodyWithLimit
} from '../../../lib/security';

const MAX_REQUEST_BODY_BYTES = 100 * 1024;
const EXPORT_DEADLINE_MS = 55_000;

const generatePdfSchema = z.object({
  url: z.string().trim().min(1).max(2048)
}).strict();

function jsonError(status: number, payload: Record<string, unknown>, headers?: Record<string, string>) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...(headers || {})
    }
  });
}

export async function POST(req: NextRequest) {
  const startTime = Date.now();
  const pipeline = createPipelineObserver();
  const deadline = createPdfDeadline(EXPORT_DEADLINE_MS);
  const ip = getClientIp(req);
  const userAgent = getUserAgent(req);
  const fingerprint = getRequestFingerprint(ip, userAgent);
  // Geography stays unavailable until the hosting provider documents trusted,
  // edge-sanitized location headers.
  const country = 'Unknown';
  const city = 'Unknown';
  const referrer = req.headers.get('referer') || 'Direct';
  const errorResponse = (status: number, payload: Record<string, unknown>, headers?: Record<string, string>) =>
    jsonError(status, payload, {
      ...(headers || {}),
      'X-Request-Id': pipeline.correlationId
    });
  const cancelledResponse = () => errorResponse(499, {
    error: true,
    code: 'REQUEST_CANCELLED',
    message: 'Request was cancelled'
  });

  pipeline.start('request_received');
  pipeline.complete('request_received');
  if (req.signal.aborted) return cancelledResponse();

  const recordExportEvent = (
    success: boolean,
    failureReason?: string | null,
    failureStage?: string | null,
    httpStatus?: number | null,
    pdfSize?: number | null
  ) => {
    pipeline.start('analytics_event_processing');
    pipeline.complete('analytics_event_processing', { scheduled: true, success });
    scheduleAfterResponse(
      () => trackExportEvent({
        success,
        failureReason,
        failureStage,
        httpStatus,
        pdfSize,
        chatSource: 'chatgpt-shared',
        referrer,
        userAgent,
        country,
        city,
        generationDuration: (Date.now() - startTime) / 1000
      }),
      'export_analytics'
    );
  };

  pipeline.start('rate_limit_check');
  const rateLimit = await enforceGenerateRateLimits(ip, fingerprint);
  pipeline.complete('rate_limit_check', {
    success: rateLimit.success,
    status: rateLimit.success ? 200 : 429
  });
  if (req.signal.aborted) return cancelledResponse();

  if (!rateLimit.success) {
    if (rateLimit.unavailable) {
      return errorResponse(503, {
        error: true,
        code: 'RATE_LIMIT_UNAVAILABLE',
        message: 'Service temporarily unavailable. Please try again.'
      }, {
        'Retry-After': '30'
      });
    }

    logSecurityEvent('warn', 'RATE_LIMIT_EXCEEDED', {
      route: '/api/generate-pdf',
      ip,
      limit: rateLimit.limit,
      remaining: rateLimit.remaining
    });
    return errorResponse(
      429,
      { error: 'Rate limit exceeded' },
      {
        'Retry-After': String(rateLimit.retryAfterSeconds),
        'X-RateLimit-Limit': String(rateLimit.limit),
        'X-RateLimit-Remaining': String(rateLimit.remaining)
      }
    );
  }

  pipeline.start('request_validation');
  const bodyResult = await readJsonBodyWithLimit(req, MAX_REQUEST_BODY_BYTES, req.signal);
  if (bodyResult.cancelled || req.signal.aborted) return cancelledResponse();

  if (!bodyResult.ok) {
    pipeline.fail('request_validation', { errorCode: bodyResult.tooLarge ? 'PAYLOAD_TOO_LARGE' : 'INVALID_REQUEST_BODY' }, 'warn');
    if (bodyResult.tooLarge) {
      logSecurityEvent('warn', 'OVERSIZED_PAYLOAD', {
        route: '/api/generate-pdf',
        ip,
        maxBytes: MAX_REQUEST_BODY_BYTES
      });
      return errorResponse(413, { error: 'Payload too large' });
    }

    logSecurityEvent('warn', 'MALFORMED_REQUEST_BODY', {
      route: '/api/generate-pdf',
      ip
    });
    return errorResponse(400, { error: 'Invalid request body' });
  }

  const parsedBody = generatePdfSchema.safeParse(bodyResult.data);
  if (!parsedBody.success) {
    pipeline.fail('request_validation', { errorCode: 'INVALID_REQUEST_BODY' }, 'warn');
    logSecurityEvent('warn', 'MALFORMED_REQUEST_BODY', {
      route: '/api/generate-pdf',
      ip,
      reason: 'schema_validation_failed'
    });
    return errorResponse(400, { error: 'Invalid request body' });
  }
  pipeline.complete('request_validation', { status: 200 });

  let releaseSlot: (() => Promise<void>) | null = null;
  try {
    const urlInput = parsedBody.data.url;
    const valid = validateChatGptShareUrl(urlInput);
    if ('reason' in valid) {
      logSecurityEvent('warn', 'INVALID_CHAT_URL', {
        route: '/api/generate-pdf',
        ip,
        reason: valid.reason
      });
      return errorResponse(400, { error: valid.reason });
    }

    if (req.signal.aborted) return cancelledResponse();

    if (deadline.remainingMs() <= 0) {
      logSecurityEvent('error', 'PDF_GENERATION_FAILED', {
        route: '/api/generate-pdf',
        stage: 'deadline',
        reason: 'export_deadline_exceeded',
        ip
      });
      recordExportEvent(false, 'Export exceeded the safe execution budget', 'deadline', 504);
      return errorResponse(504, {
        error: true,
        message: 'This conversation is too large to safely export within the time limit. Try a shorter conversation.'
      });
    }

    pipeline.start('concurrency_check');
    const slot = await acquirePdfConcurrencySlot();
    pipeline.complete('concurrency_check', { success: slot.acquired, status: slot.acquired ? 200 : 503 });
    if (slot.acquired) releaseSlot = slot.release;
    if (req.signal.aborted) return cancelledResponse();

    if (!slot.acquired) {
      logSecurityEvent('warn', 'SERVER_BUSY', {
        route: '/api/generate-pdf',
        ip
      });
      recordExportEvent(false, 'Server Busy', 'concurrency_limits', 503);
      return errorResponse(503, { error: 'Server busy. Try again shortly.' });
    }

    pipeline.start('chat_page_fetch');
    const retrieved = await retrieveCanonicalConversation(valid.url, {
      signal: req.signal,
      deadlineMs: Math.min(RETRIEVAL_DEADLINE_MS, deadline.remainingMs())
    });
    if (req.signal.aborted) return cancelledResponse();

    if (!retrieved.ok) {
      pipeline.fail('chat_page_fetch', {
        errorCode: retrieved.code,
        httpStatus: retrieved.httpStatus,
        upstreamStatus: retrieved.upstreamStatus
      });
      logSecurityEvent('error', 'PDF_GENERATION_FAILED', {
        route: '/api/generate-pdf',
        stage: 'conversation_retrieval',
        reason: retrieved.code,
        status: retrieved.upstreamStatus,
        ip
      });
      recordExportEvent(false, retrieved.code, 'conversation_retrieval', retrieved.httpStatus);
      return errorResponse(retrieved.httpStatus, {
        error: true,
        code: retrieved.code,
        message: retrieved.message
      });
    }

    pipeline.complete('chat_page_fetch', {
      httpStatus: retrieved.upstreamStatus,
      bytes: retrieved.upstreamBytes
    });
    pipeline.start('page_classification');
    pipeline.complete('page_classification', { classification: 'VALID_CONVERSATION' });
    pipeline.start('html_parsing');
    pipeline.complete('html_parsing', {
      strategy: retrieved.diagnostics.successfulStrategy,
      extractedMessageCount: retrieved.diagnostics.extractedMessageCount,
      durationMs: retrieved.parsingDurationMs
    });
    pipeline.start('message_extraction');
    pipeline.complete('message_extraction', {
      extractedMessageCount: retrieved.diagnostics.extractedMessageCount
    });
    pipeline.start('content_normalization');
    pipeline.complete('content_normalization', {
      partialExtraction: retrieved.diagnostics.partialExtraction
    });
    pipeline.start('pdf_rendering');
    const pdfResult = await generatePdf(retrieved.document, EXPORT_DEADLINE_MS, deadline, req.signal);

    if ('reason' in pdfResult) {
      pipeline.fail('pdf_rendering', {
        errorCode: pdfResult.stage,
        timing: pdfResult.timing
      });
      if (pdfResult.stage === 'cancelled' || req.signal.aborted) return cancelledResponse();

      logSecurityEvent('error', 'PDF_GENERATION_FAILED', {
        route: '/api/generate-pdf',
        stage: pdfResult.stage,
        reason: pdfResult.reason,
        timing: pdfResult.timing,
        ip
      });
      if (pdfResult.stage === 'resource_limit') {
        recordExportEvent(
          false,
          pdfResult.reason,
          'resource_limit',
          413
        );

        return errorResponse(413, {
          error: true,
          code: 'RESOURCE_LIMIT',
          message: 'This conversation is too large to export safely. Try a shorter conversation.'
        });
      }

      const timedOut = pdfResult.stage === 'deadline';
      recordExportEvent(false, pdfResult.reason || 'PDF Generation Failed', pdfResult.stage, timedOut ? 504 : 500);
      return errorResponse(timedOut ? 504 : 500, {
        error: true,
        message: timedOut
          ? 'This conversation is too large to safely export within the time limit. Try a shorter conversation.'
          : 'PDF generation failed. Please try again.'
      });
    }
    pipeline.complete('pdf_rendering', {
      messageCount: retrieved.document.messages.length,
      timing: pdfResult.timing
    });

    logSecurityEvent('info', 'PDF_GENERATION_COMPLETED', {
      route: '/api/generate-pdf',
      timing: pdfResult.timing,
      messageCount: retrieved.document.messages.length,
      ip
    });

    const fileName = createPdfFileName(retrieved.document.title);
    const pdfBuffer = pdfResult.buffer;

    // Persist successful generation before responding to the client.
    const updatedStats = await incrementPdfGenerationStats(
      pdfBuffer.byteLength
    );

    if (!updatedStats) {
      logSecurityEvent('error', 'PDF_GENERATION_FAILED', {
        route: '/api/generate-pdf',
        stage: 'stats_increment',
        reason: 'persistent_stats_unavailable',
        ip
      });

      if (process.env.NODE_ENV === 'production') {
        recordExportEvent(
          false,
          'Persistent counter unavailable',
          'stats_increment',
          503
        );

        return errorResponse(503, {
          error: true,
          code: 'STATS_UNAVAILABLE',
          message: 'Service temporarily unavailable. Please try again shortly.'
        }, {
          'Retry-After': '30'
        });
      }
    }

    recordExportEvent(true, null, null, 200, pdfBuffer.byteLength);

    pipeline.start('pdf_response_delivery');
    const response = new Response(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${fileName}"`,
        'X-PDF-Stats': JSON.stringify(retrieved.stats || {
          messages: retrieved.document.messages.length,
          equations: 0,
          codeBlocks: 0,
          tables: 0,
          blockquotes: 0
        }),
        'Server-Timing': [
          `html;dur=${pdfResult.timing.htmlGenerationMs}`,
          `chromium;dur=${pdfResult.timing.chromiumLaunchMs}`,
          `render;dur=${pdfResult.timing.pageRenderMs}`,
          `pdf;dur=${pdfResult.timing.pdfGenerateMs}`
        ].join(', '),
        'Cache-Control': 'no-store'
      }
    });
    pipeline.complete('pdf_response_delivery', {
      status: 200,
      bytes: pdfBuffer.byteLength
    });
    response.headers.set('X-Request-Id', pipeline.correlationId);
    return response;
  } catch (error) {
    if (req.signal.aborted) return cancelledResponse();

    logSecurityEvent('error', 'PDF_GENERATION_FAILED', {
      route: '/api/generate-pdf',
      stage: 'route_exception',
      errorType: error instanceof Error ? error.name : typeof error,
      ip
    });
    recordExportEvent(false, 'Unknown', 'route_exception', 500);
    return errorResponse(500, { error: true, message: 'PDF generation failed. Please try again.' });
  } finally {
    if (releaseSlot) {
      try {
        await releaseSlot();
      } catch (error) {
        logSecurityEvent('error', 'PDF_GENERATION_FAILED', {
          route: '/api/generate-pdf',
          stage: 'concurrency_release',
          errorType: error instanceof Error ? error.name : typeof error,
          ip
        });
      }
    }
  }
}
