import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

const CONCURRENCY_KEY = 'lock:pdf:concurrency';
const RETRIEVAL_CONCURRENT_KEY = 'lock:retrieval:concurrency';
const CONCURRENCY_TTL_SECONDS = 120;
const MAX_CONCURRENT_GENERATIONS = 3;
const MAX_CONCURRENT_RETRIEVALS = 10;
const MAX_FALLBACK_RATE_LIMIT_KEYS = 10_000;

type FallbackWindow = {
  timestamps: number[];
  windowMs: number;
};

const FALLBACK_WINDOW_STORE = new Map<string, FallbackWindow>();
let fallbackConcurrent = 0;
let fallbackRetrievalConcurrent = 0;

let redisClient: Redis | null = null;

function getRedisClient() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) {
    return null;
  }

  if (!redisClient) {
    redisClient = new Redis({ url, token });
  }

  return redisClient;
}

const redis = getRedisClient();

const generateBurstLimiter = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(10, '10 m'),
      analytics: false,
      prefix: 'rl:generate:burst'
    })
  : null;

const generateDailyLimiter = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(50, '1 d'),
      analytics: false,
      prefix: 'rl:generate:daily'
    })
  : null;

const generateFingerprintLimiter = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(10, '10 m'),
      analytics: false,
      prefix: 'rl:generate:fingerprint'
    })
  : null;

const statsLimiter = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(60, '1 m'),
      analytics: false,
      prefix: 'rl:stats:ip'
    })
  : null;

type RateLimitDecision = {
  success: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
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

async function limitOrFallback(
  redisLimiter: Ratelimit | null,
  key: string,
  limit: number,
  windowMs: number,
  fallbackKey = key
): Promise<RateLimitDecision> {
  if (!redisLimiter) {
    return runFallbackWindow(fallbackKey, limit, windowMs);
  }

  try {
    const result = await redisLimiter.limit(key);
    const retryAfterSeconds = result.success ? 0 : Math.max(1, Math.ceil((result.reset - Date.now()) / 1000));

    return {
      success: result.success,
      limit: result.limit,
      remaining: Math.max(0, result.remaining),
      retryAfterSeconds
    };
  } catch {
    return runFallbackWindow(fallbackKey, limit, windowMs);
  }
}

export async function enforceGenerateRateLimits(ip: string, fingerprint: string) {
  const burst = await limitOrFallback(
    generateBurstLimiter,
    `ip:${ip}`,
    10,
    10 * 60 * 1000,
    `generate:burst:ip:${ip}`
  );
  if (!burst.success) return burst;

  const daily = await limitOrFallback(
    generateDailyLimiter,
    `ip:${ip}`,
    50,
    24 * 60 * 60 * 1000,
    `generate:daily:ip:${ip}`
  );
  if (!daily.success) return daily;

  const fp = await limitOrFallback(
    generateFingerprintLimiter,
    `fp:${fingerprint}`,
    10,
    10 * 60 * 1000,
    `generate:fingerprint:${fingerprint}`
  );
  if (!fp.success) return fp;

  return { success: true as const };
}

export async function enforceStatsRateLimit(ip: string) {
  return limitOrFallback(statsLimiter, `stats:ip:${ip}`, 60, 60 * 1000);
}

export async function acquirePdfConcurrencySlot() {
  if (!redis) {
    fallbackConcurrent += 1;
    if (fallbackConcurrent > MAX_CONCURRENT_GENERATIONS) {
      fallbackConcurrent -= 1;
      return { acquired: false as const };
    }

    let released = false;
    return {
      acquired: true as const,
      release: async () => {
        if (released) return;
        released = true;
        fallbackConcurrent = Math.max(0, fallbackConcurrent - 1);
      }
    };
  }

  const count = await redis.incr(CONCURRENCY_KEY);
  if (count === 1) {
    try {
      await redis.expire(CONCURRENCY_KEY, CONCURRENCY_TTL_SECONDS);
    } catch (error) {
      try {
        const decremented = await redis.decr(CONCURRENCY_KEY);
        if (decremented <= 0) await redis.del(CONCURRENCY_KEY);
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'Failed to initialize and release the concurrency slot');
      }
      throw error;
    }
  }

  if (count > MAX_CONCURRENT_GENERATIONS) {
    await redis.decr(CONCURRENCY_KEY);
    return { acquired: false as const };
  }

  let released = false;
  return {
    acquired: true as const,
    release: async () => {
      if (released) return;
      released = true;
      await redis.decr(CONCURRENCY_KEY);
    }
  };
}

export async function acquireConversationRetrievalSlot() {
  if (!redis) {
    fallbackRetrievalConcurrent += 1;
    if (fallbackRetrievalConcurrent > MAX_CONCURRENT_RETRIEVALS) {
      fallbackRetrievalConcurrent -= 1;
      return { acquired: false as const };
    }

    let released = false;
    return {
      acquired: true as const,
      release: async () => {
        if (released) return;
        released = true;
        fallbackRetrievalConcurrent = Math.max(0, fallbackRetrievalConcurrent - 1);
      }
    };
  }

  const count = await redis.incr(RETRIEVAL_CONCURRENT_KEY);
  if (count === 1) {
    try {
      await redis.expire(RETRIEVAL_CONCURRENT_KEY, CONCURRENCY_TTL_SECONDS);
    } catch (error) {
      try {
        const decremented = await redis.decr(RETRIEVAL_CONCURRENT_KEY);
        if (decremented <= 0) await redis.del(RETRIEVAL_CONCURRENT_KEY);
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'Failed to initialize and release the retrieval slot');
      }
      throw error;
    }
  }

  if (count > MAX_CONCURRENT_RETRIEVALS) {
    await redis.decr(RETRIEVAL_CONCURRENT_KEY);
    return { acquired: false as const };
  }

  let released = false;
  return {
    acquired: true as const,
    release: async () => {
      if (released) return;
      released = true;
      await redis.decr(RETRIEVAL_CONCURRENT_KEY);
    }
  };
}
