import { isIP } from 'node:net';
import { NextRequest } from 'next/server';
import { createHash } from 'node:crypto';

const REDACT_KEYS = /(token|authorization|cookie|secret|password|key)/i;

export type SecurityEventCode =
  | 'RATE_LIMIT_EXCEEDED'
  | 'INVALID_CHAT_URL'
  | 'OVERSIZED_PAYLOAD'
  | 'SERVER_BUSY'
  | 'PDF_GENERATION_FAILED'
  | 'COUNTER_INCREMENT_SUCCESS'
  | 'COUNTER_INCREMENT_FAILED'
  | 'COUNTER_READ'
  | 'PDF_GENERATION_COMPLETED'
  | 'CHAT_PAGE_PARSE_DIAGNOSTICS'
  | 'BACKGROUND_OPERATION_FAILED'
  | 'REDIRECT_DOMAIN_BLOCKED'
  | 'REDIRECT_LIMIT_EXCEEDED'
  | 'FETCH_BODY_LIMIT_EXCEEDED'
  | 'MALFORMED_REQUEST_BODY'
  | 'PDF_PIPELINE_STAGE';

type SecurityMeta = Record<string, unknown>;

function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactValue);
  }

  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};

    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (REDACT_KEYS.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactValue(child);
      }
    }

    return out;
  }

  return value;
}

export function logSecurityEvent(level: 'info' | 'warn' | 'error', code: SecurityEventCode, meta?: SecurityMeta) {
  const payload = {
    ts: new Date().toISOString(),
    code,
    ...(meta ? { meta: redactValue(meta) } : {})
  };

  if (level === 'error') {
    console.error(JSON.stringify(payload));
    return;
  }

  if (level === 'warn') {
    console.warn(JSON.stringify(payload));
    return;
  }

  console.info(JSON.stringify(payload));
}

type RequestLike = Pick<Request, 'headers'> | Pick<NextRequest, 'headers'>;

const MAX_TRUSTED_PROXY_HOPS = 10;

export function parseTrustedProxyHops(raw = process.env.TRUST_PROXY_HOPS): number {
  if (!raw) return 0;
  if (!/^(?:0|[1-9]\d*)$/.test(raw)) return 0;

  const hops = Number(raw);
  if (!Number.isSafeInteger(hops) || hops > MAX_TRUSTED_PROXY_HOPS) {
    return 0;
  }

  return hops;
}

export function getClientIp(req: RequestLike) {
  // Enable only behind ingress that overwrites CF-Connecting-IP on every
  // untrusted path. Direct access must be restricted to trusted callers.
  if (process.env.NODE_ENV === 'production') {
    const source = process.env.GPTPDF_CLIENT_IP_SOURCE;
    if (source === 'cloudflare') {
      const ip = req.headers.get('cf-connecting-ip')?.trim();
      return ip && !ip.includes('%') && isIP(ip) ? ip : 'unknown';
    }
    if (source && source !== 'xff') return 'unknown';
  }

  const trustedHops = parseTrustedProxyHops();
  if (trustedHops > 0) {
    const rawForwardedFor = req.headers.get('x-forwarded-for');
    if (!rawForwardedFor) return 'unknown';

    const addresses = rawForwardedFor
      .split(',')
      .map(value => value.trim());

    if (addresses.length < trustedHops) return 'unknown';

    const trusted = addresses[addresses.length - trustedHops];

    return trusted && isIP(trusted) ? trusted : 'unknown';
  }

  // Local development does not trust arbitrary forwarded headers.
  return process.env.NODE_ENV === 'production'
    ? 'unknown'
    : '127.0.0.1';
}

export function getUserAgent(req: RequestLike) {
  return req.headers.get('user-agent') || 'unknown';
}

export function getRequestFingerprint(ip: string, userAgent: string) {
  return createHash('sha256').update(`${ip}|${userAgent}`).digest('hex');
}

export async function readJsonBodyWithLimit(
  req: NextRequest,
  limitBytes: number,
  signal: AbortSignal = req.signal
) {
  const cancelled = () => ({
    ok: false as const,
    tooLarge: false as const,
    malformed: false as const,
    cancelled: true as const
  });

  if (signal.aborted) return cancelled();

  const rawLength = req.headers.get('content-length');

  if (rawLength) {
    const parsedLength = Number(rawLength);
    if (Number.isFinite(parsedLength) && parsedLength > limitBytes) {
      return { ok: false as const, tooLarge: true as const, malformed: false as const, cancelled: false as const };
    }
  }

  if (!req.body) {
    return { ok: false as const, tooLarge: false as const, malformed: true as const, cancelled: false as const };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const cancelReader = (reason: string, operation: string) => {
    void reader.cancel(reason).catch((error) => {
      logSecurityEvent('warn', 'BACKGROUND_OPERATION_FAILED', {
        operation,
        errorType: error instanceof Error ? error.name : typeof error
      });
    });
  };
  const cancelOnAbort = () => cancelReader('request aborted', 'request_body_cancellation');
  signal.addEventListener('abort', cancelOnAbort, { once: true });

  try {
    while (true) {
      if (signal.aborted) return cancelled();
      const { value, done } = await reader.read();
      if (signal.aborted) return cancelled();
      if (done) break;

      const chunk = value || new Uint8Array(0);
      total += chunk.byteLength;

      if (total > limitBytes) {
        await reader.cancel('payload too large').catch((error) => {
          logSecurityEvent('warn', 'BACKGROUND_OPERATION_FAILED', {
            operation: 'oversized_request_body_cancellation',
            errorType: error instanceof Error ? error.name : typeof error
          });
        });
        return { ok: false as const, tooLarge: true as const, malformed: false as const, cancelled: false as const };
      }

      chunks.push(chunk);
    }

    const body = new Uint8Array(total);
    let offset = 0;

    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }

    if (signal.aborted) return cancelled();
    const text = new TextDecoder().decode(body);
    try {
      const data = JSON.parse(text) as unknown;
      return signal.aborted
        ? cancelled()
        : { ok: true as const, data };
    } catch {
      return signal.aborted
        ? cancelled()
        : { ok: false as const, tooLarge: false as const, malformed: true as const, cancelled: false as const };
    }
  } catch (error) {
    if (signal.aborted) return cancelled();
    throw error;
  } finally {
    signal.removeEventListener('abort', cancelOnAbort);
    reader.releaseLock();
  }
}
