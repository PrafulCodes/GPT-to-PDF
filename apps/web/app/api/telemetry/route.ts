import { NextRequest, NextResponse } from 'next/server';
import { trackTelemetry } from '@repo/analytics';
import {
  readJsonBodyWithLimit,
  getClientIp
} from '../../../lib/security';

import {
  enforceTelemetryRateLimit,
  acquireTelemetrySlot
} from '../../../lib/abuse-protection';
import { scheduleAfterResponse } from '../../../lib/after-request';

export const runtime = 'nodejs';

const MAX_TELEMETRY_BODY_BYTES = 256 * 1024;
const MAX_TELEMETRY_BATCH_SIZE = 50;
const TELEMETRY_CONCURRENCY = 2;

async function processWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
) {
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const item = items[nextIndex];
      nextIndex += 1;
      await worker(item);
    }
  });

  await Promise.all(workers);
}

/**
 * Decoupled batch-ready telemetry logging endpoint.
 * Accepts either a single TelemetryPayload or an array of payloads.
 * Returns immediately to the client to avoid blocking.
 */
export async function POST(req: NextRequest) {
  try {
    const rateLimit = await enforceTelemetryRateLimit(
      getClientIp(req)
    );

    if (!rateLimit.success) {
      return NextResponse.json(
        { error: 'Telemetry temporarily restricted' },
        {
          status: rateLimit.unavailable ? 503 : 429,
          headers: {
            'Retry-After': String(rateLimit.retryAfterSeconds)
          }
        }
      );
    }

    const bodyResult = await readJsonBodyWithLimit(req, MAX_TELEMETRY_BODY_BYTES, req.signal);
    if (bodyResult.cancelled || req.signal.aborted) {
      return new Response(null, { status: 499 });
    }

    if (!bodyResult.ok) {
      return NextResponse.json(
        { error: bodyResult.tooLarge ? 'Telemetry payload too large' : 'Invalid telemetry payload' },
        { status: bodyResult.tooLarge ? 413 : 400 }
      );
    }

    const body = bodyResult.data;
    
    // Extract Vercel geography and client user-agent headers
    const country = req.headers.get('x-vercel-ip-country') || undefined;
    const region = req.headers.get('x-vercel-ip-country-region') || undefined;
    const city = req.headers.get('x-vercel-ip-city') || undefined;
    const timezone = req.headers.get('x-vercel-ip-timezone') || undefined;
    const userAgent = req.headers.get('user-agent') || undefined;

    const payloads = Array.isArray(body) ? body : [body];
    if (payloads.length > MAX_TELEMETRY_BATCH_SIZE) {
      return NextResponse.json({ error: 'Telemetry batch too large' }, { status: 413 });
    }

    const enrichedPayloads = payloads.map((payload) => ({
      ...payload,
      country: country || payload.country,
      region: region || payload.region,
      city: city || payload.city,
      timezone: timezone || payload.timezone,
      userAgent: userAgent || payload.userAgent
    }));

    if (req.signal.aborted) return new Response(null, { status: 499 });

    const slot = await acquireTelemetrySlot();

    if (!slot.acquired) {
      return NextResponse.json(
        { error: 'Telemetry service busy' },
        {
          status: 503,
          headers: { 'Retry-After': '10' }
        }
      );
    }

    try {
      scheduleAfterResponse(async () => {
        try {
          await processWithConcurrency(
            enrichedPayloads,
            TELEMETRY_CONCURRENCY,
            async (payload) => {
              await trackTelemetry(payload);
            }
          );
        } finally {
          await slot.release();
        }
      }, 'telemetry_batch');
    } catch (error) {
      await slot.release();
      throw error;
    }

    return NextResponse.json({ ok: true, processed: payloads.length });
  } catch {
    return NextResponse.json({ error: 'Failed to process telemetry batch payload' }, { status: 400 });
  }
}
