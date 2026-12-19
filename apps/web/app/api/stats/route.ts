import { NextResponse } from 'next/server';
import { bytesToMegabytes, getPdfGenerationStats } from '../../../lib/pdf-stats';
import { enforceStatsRateLimit } from '../../../lib/abuse-protection';
import { getClientIp, logSecurityEvent } from '../../../lib/security';
import { withTimeout } from '../../../lib/with-timeout';

export const runtime = 'nodejs';

const STATS_CACHE_CONTROL = 'private, max-age=15';
const STATS_NO_STORE = 'no-store';
const STATS_TIMEOUT_MS = 3000;

export async function GET(req: Request) {
  const ip = getClientIp(req);
  const rateLimit = await enforceStatsRateLimit(ip);

  if (!rateLimit.success) {
    if (rateLimit.unavailable) {
      return NextResponse.json(
        { error: 'Statistics temporarily unavailable' },
        {
          status: 503,
          headers: {
            'Retry-After': '30',
            'Cache-Control': 'no-store'
          }
        }
      );
    }

    logSecurityEvent('warn', 'RATE_LIMIT_EXCEEDED', {
      route: '/api/stats',
      ip,
      limit: rateLimit.limit,
      remaining: rateLimit.remaining
    });

    return NextResponse.json(
      { error: 'Rate limit exceeded' },
      {
        status: 429,
        headers: {
          'Retry-After': String(rateLimit.retryAfterSeconds),
          'X-RateLimit-Limit': String(rateLimit.limit),
          'X-RateLimit-Remaining': String(rateLimit.remaining),
          'Cache-Control': STATS_NO_STORE
        }
      }
    );
  }

  try {
    const stats = await withTimeout(getPdfGenerationStats(), STATS_TIMEOUT_MS);
    if (!stats) {
      return NextResponse.json(
        { error: 'Statistics temporarily unavailable' },
        { status: 503, headers: { 'Cache-Control': STATS_NO_STORE, 'Retry-After': '30' } }
      );
    }

    return NextResponse.json({
      pdfGeneratedCount: stats.pdfGeneratedCount,
      pdfGeneratedMegabytes: bytesToMegabytes(stats.pdfGeneratedBytes),
      pdfGeneratedBytes: stats.pdfGeneratedBytes
    }, { headers: { 'Cache-Control': STATS_CACHE_CONTROL } });
  } catch {
    return NextResponse.json(
      { error: 'Statistics temporarily unavailable' },
      { status: 503, headers: { 'Cache-Control': STATS_NO_STORE, 'Retry-After': '30' } }
    );
  }
}