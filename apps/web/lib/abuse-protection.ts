import { db } from '@repo/db';
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { logSecurityEvent } from './security';

const MAX_FALLBACK_RATE_LIMIT_KEYS = 10_000;

type FallbackWindow = {
  timestamps: number[];
  windowMs: number;
};

const FALLBACK_WINDOW_STORE = new Map<string, FallbackWindow>();

type Scope = 'generate' | 'stats' | 'telemetry';

type RateLimitDecision = {
  success: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  unavailable?: boolean;
};

export function runFallbackWindow(key: string, limit: number, windowMs: number): RateLimitDecision {
  const now = Date.now();
  const lowerBound = now - windowMs;
  const existing = FALLBACK_WINDOW_STORE.get(key);
  const recent = (existing?.timestamps || []).filter((ts) => ts > lowerBound);

  if (recent.length >= limit) {
    const earliest = recent[0] || now;
    const retryAfterSeconds = Math.max(1, Math.ceil((earliest + windowMs - now) / 1000));
    FALLBACK_WINDOW_STORE.set(key, { timestamps: recent, windowMs });
    return { success: false, limit, remaining: 0, retryAfterSeconds };
  }

  if (!existing && FALLBACK_WINDOW_STORE.size >= MAX_FALLBACK_RATE_LIMIT_KEYS) {
    for (const [storedKey, storedWindow] of FALLBACK_WINDOW_STORE) {
      const activeTimestamps = storedWindow.timestamps.filter(
        (timestamp) => timestamp > now - storedWindow.windowMs
      );
      if (activeTimestamps.length === 0) {
        FALLBACK_WINDOW_STORE.delete(storedKey);
      } else if (activeTimestamps.length !== storedWindow.timestamps.length) {
        FALLBACK_WINDOW_STORE.set(storedKey, {
          timestamps: activeTimestamps,
          windowMs: storedWindow.windowMs
        });
      }
    }

    if (FALLBACK_WINDOW_STORE.size >= MAX_FALLBACK_RATE_LIMIT_KEYS) {
      let earliestExpiry = Number.POSITIVE_INFINITY;
      for (const storedWindow of FALLBACK_WINDOW_STORE.values()) {
        const expiry = (storedWindow.timestamps[0] || now) + storedWindow.windowMs;
        if (expiry < earliestExpiry) earliestExpiry = expiry;
      }

      return {
        success: false,
        limit,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((earliestExpiry - now) / 1000))
      };
    }
  }

  recent.push(now);
  FALLBACK_WINDOW_STORE.set(key, { timestamps: recent, windowMs });
  return { success: true, limit, remaining: Math.max(0, limit - recent.length), retryAfterSeconds: 0 };
}


const budgets = {
  generate: 1000,
  stats: 20000,
  telemetry: 5000
} as const;

function unavailable(): RateLimitDecision {
  return {
    success: false,
    limit: 0,
    remaining: 0,
    retryAfterSeconds: 30,
    unavailable: true
  };
}

function dailyBudget(scope: Scope): number {
  const configured = process.env[
    `RATE_LIMIT_${scope.toUpperCase()}_DAILY_BUDGET`
  ];

  if (!configured) return budgets[scope];

  const value = Number(configured);

  if (
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > 100000
  ) {
    throw new Error('Invalid daily rate limit budget');
  }

  return value;
}

export function normalizeRateIdentity(ip: string): string {
  const family = isIP(ip);

  if (family === 4) return ip;

  if (family === 6) {
    const canonical = new URL(`http://[${ip}]/`)
      .hostname.slice(1, -1);

    const mapped = canonical.match(
      /^::ffff:([a-f0-9]+):([a-f0-9]+)$/i
    );

    if (mapped) {
      const a = parseInt(mapped[1], 16);
      const b = parseInt(mapped[2], 16);

      return [
        a >> 8,
        a & 255,
        b >> 8,
        b & 255
      ].join('.');
    }

    const halves = canonical.split('::');
    const left = halves[0].split(':').filter(Boolean);
    const right = (halves[1] || '').split(':').filter(Boolean);

    const expanded = halves.length === 2
      ? [...left, ...Array(8 - left.length - right.length)
          .fill('0'), ...right]
      : left;

    return expanded.slice(0, 4)
      .map(part => parseInt(part, 16).toString(16))
      .join(':') + '::/64';
  }

  return 'unknown';
}

let lastCleanupAt = 0;

async function cleanupExpiredLimits() {
  const now = Date.now();

  if (now - lastCleanupAt < 300000) return;

  lastCleanupAt = now;

  try {
    await db.$executeRaw`
      WITH expired AS (
        SELECT "scope", "key"
        FROM "RateLimitState"
        WHERE "expiresAt" < NOW()
        LIMIT 200
        FOR UPDATE SKIP LOCKED
      ),
      removed AS (
        DELETE FROM "RateLimitState" r
        USING expired e
        WHERE r."scope" = e."scope"
          AND r."key" = e."key"
        RETURNING r."key"
      )
      DELETE FROM "RateLimitBudget"
      WHERE "day" <
        (NOW() AT TIME ZONE 'UTC')::date - 2
    `;
  } catch (error) {
    logSecurityEvent('warn', 'BACKGROUND_OPERATION_FAILED', {
      operation: 'rate_limit_cleanup',
      errorType: error instanceof Error ? error.name : typeof error
    });
  }
}

async function enforceLimit(
  scope: Scope,
  ip: string
): Promise<RateLimitDecision> {
  const production = process.env.NODE_ENV === 'production';
  const secret = process.env.RATE_LIMIT_SECRET;
  const identity = normalizeRateIdentity(ip);

  if (!process.env.DATABASE_URL || !secret || secret.length < 32) {
    if (production) return unavailable();

    // Development only. Never used as a production fallback.
    if (scope === 'generate') {
      const short = runFallbackWindow(
        `generate:burst:${identity}`, 10, 600000
      );

      if (!short.success) return short;

      return runFallbackWindow(
        `generate:daily:${identity}`, 50, 86400000
      );
    }

    return runFallbackWindow(
      `${scope}:${identity}`,
      scope === 'stats' ? 60 : 10,
      60000
    );
  }

  if (identity === 'unknown') return unavailable();

  const key = createHmac('sha256', secret)
    .update(identity)
    .digest('hex');

  try {
    const rows = await db.$queryRaw<RateLimitDecision[]>`
      SELECT *
      FROM gptpdf_consume_limit(
        ${scope}::text,
        ${key}::text,
        ${dailyBudget(scope)}::integer
      )
    `;

    const decision = rows[0];

    if (!decision) return unavailable();

    if (decision.success) {
      await cleanupExpiredLimits();
    }

    return decision;
  } catch (error) {
    logSecurityEvent('error', 'BACKGROUND_OPERATION_FAILED', {
      operation: 'distributed_rate_limit',
      errorType: error instanceof Error ? error.name : typeof error
    });

    return unavailable();
  }
}

export function enforceGenerateRateLimits(
  ip: string,
  _fingerprint?: string
) {
  return enforceLimit('generate', ip);
}

export function enforceStatsRateLimit(ip: string) {
  return enforceLimit('stats', ip);
}

export function enforceTelemetryRateLimit(ip: string) {
  return enforceLimit('telemetry', ip);
}

function createConcurrencyLimiter(maximum: number) {
  let active = 0;

  return async () => {
    if (active >= maximum) {
      return { acquired: false as const };
    }

    active++;

    let released = false;

    return {
      acquired: true as const,
      release: async () => {
        if (released) return;
        released = true;
        active--;
      }
    };
  };
}

export const acquirePdfConcurrencySlot =
  createConcurrencyLimiter(1);

export const acquireConversationRetrievalSlot =
  createConcurrencyLimiter(4);

export const acquireTelemetrySlot =
  createConcurrencyLimiter(1);
