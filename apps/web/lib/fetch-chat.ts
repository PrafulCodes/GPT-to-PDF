import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import dns from 'node:dns/promises';
import type { LookupOptions, LookupAddress } from 'node:dns';
import type { LookupFunction } from 'node:net';
import { Agent } from 'undici';

import { isAllowedChatHost, parseAndValidateChatUrl } from './validate-url';
import { logSecurityEvent } from './security';

const MAX_REDIRECTS = 3;
export const MAX_FETCH_ATTEMPTS = 3;
export const MAX_RETRY_DELAY_MS = 3000;
const RETRY_BASE_DELAY_MS = 200;
export const MAX_HTML_BYTES = 8 * 1024 * 1024;
export const CHAT_PAGE_TOO_LARGE_REASON = 'Fetched page is too large to export. Try a shorter conversation.';

export function isPrivateOrReservedAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) {
    const [a, b, c] = address.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 88 && c === 99) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 192 && b === 0) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224
    );
  }
  if (family === 6) {
    const normalized = address.toLowerCase();
    const first = parseInt(normalized.split(':')[0], 16);
    const second = parseInt(normalized.split(':')[1] || '0', 16);

    return (
      !Number.isFinite(first) ||
      first < 0x2000 ||
      first >= 0x4000 ||
      (first === 0x2001 && second <= 0x01ff) ||
      (first === 0x2001 && second === 0x0db8) ||
      first === 0x2002 ||
      first === 0x3fff
    );
  }
  return true;
}

export type DnsLookup = (hostname: string) => Promise<Array<{ address: string }>>;

const defaultDnsLookup: DnsLookup = (hostname) =>
  dns.lookup(hostname, { all: true, verbatim: true });

export function createPublicLookup(
  lookup: DnsLookup = defaultDnsLookup
): LookupFunction {
  return ((
    hostname: string,
    options: LookupOptions,
    callback: (
      error: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number
    ) => void
  ) => {
    void (async () => {
      if (!isAllowedChatHost(hostname)) {
        throw new Error('Upstream hostname is not allowed');
      }

      const resolved = await lookup(hostname);

      if (
        resolved.length === 0 ||
        resolved.some(({ address }) =>
          isPrivateOrReservedAddress(address)
        )
      ) {
        throw new Error('Unsafe upstream DNS destination');
      }

      const addresses = resolved
        .map(({ address }) => ({
          address,
          family: net.isIP(address)
        }))
        .filter(({ family }) =>
          !options.family || family === options.family
        );

      if (!addresses.length) {
        throw new Error('No compatible public IP address');
      }

      return addresses;
    })().then(
      (addresses) => {
        if (options.all) {
          callback(null, addresses);
        } else {
          callback(
            null,
            addresses[0].address,
            addresses[0].family
          );
        }
      },
      (error: NodeJS.ErrnoException) => {
        callback(error, '', 0);
      }
    );
  }) as LookupFunction;
}

const upstreamAgent = new Agent({
  connect: {
    lookup: createPublicLookup()
  }
});

type GuardedRequestInit = RequestInit & {
  dispatcher: Agent;
};

function fetchAllowedUpstream(
  input: string,
  init: RequestInit
): Promise<Response> {
  const target = new URL(input);

  if (
    target.protocol !== 'https:' ||
    !isAllowedChatHost(target.hostname) ||
    (target.port && target.port !== '443') ||
    target.username ||
    target.password
  ) {
    throw new Error('Upstream URL is not allowed');
  }

  const guardedInit: GuardedRequestInit = {
    ...init,
    redirect: 'manual',
    dispatcher: upstreamAgent
  };

  return fetch(input, guardedInit);
}

export async function validateResolvedDestination(
  url: URL,
  lookup: DnsLookup = defaultDnsLookup
): Promise<boolean> {
  if (!isAllowedChatHost(url.hostname) || url.protocol !== 'https:' || (url.port && url.port !== '443')) {
    return false;
  }
  try {
    if (net.isIP(url.hostname)) return !isPrivateOrReservedAddress(url.hostname);
    const addresses = await lookup(url.hostname);
    return addresses.length > 0 && addresses.every(({ address }) => !isPrivateOrReservedAddress(address));
  } catch {
    return false;
  }
}

export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36';

export const BROWSER_NAVIGATION_HEADERS: Record<string, string> = {
  'User-Agent': BROWSER_USER_AGENT,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-User': '?1',
  'Upgrade-Insecure-Requests': '1'
};

export function extractShareId(url: URL): string | null {
  const match = url.pathname.match(/^\/share\/([a-zA-Z0-9_-]{8,128})$/);
  return match ? match[1] : null;
}

export function isCrawlerStub(html: string): boolean {
  return (
    html.length < 15000 &&
    html.includes('og:title') &&
    html.includes('Check out this chat') &&
    !html.includes('streamController.enqueue') &&
    !html.includes('linear_conversation') &&
    !html.includes('__WEB_MOBILE_DATA__') &&
    !html.includes('data-message-author-role')
  );
}

type DebugChatEnvironment = Partial<
  Pick<NodeJS.ProcessEnv, 'NODE_ENV' | 'GPTPDF_DEBUG_CHAT_HTML'>
>;

export function isDebugChatCaptureEnabled(
  environment: DebugChatEnvironment = process.env
): boolean {
  return environment.NODE_ENV === 'development' &&
    environment.GPTPDF_DEBUG_CHAT_HTML === '1';
}

async function captureDebugChatPage(
  html: string,
  response: Response,
  finalUrl: string
) {
  if (!isDebugChatCaptureEnabled()) return;

  const diagnostics = {
    status: response.status,
    finalUrl,
    bytes: Buffer.byteLength(html),
    hasReactRouterContext: html.includes('__reactRouterContext'),
    hasStreamController: html.includes('streamController.enqueue'),
    hasLinearConversation: html.includes('linear_conversation'),
    hasDomMessageNodes: html.includes('data-message-author-role'),
    hasCloudflareChallenge: /cdn-cgi\/challenge-platform|_cf_chl_opt|just a moment|attention required/i.test(html),
    pageTitle: html.match(/<title[^>]*>(.*?)<\/title>/is)?.[1] ?? null
  };
  console.info('GPTPDF_CHAT_HTML_DIAGNOSTICS', diagnostics);

  try {
    const workspaceRoot = path.basename(process.cwd()) === 'web'
      ? path.resolve(process.cwd(), '..', '..')
      : process.cwd();
    const debugDirectory = path.join(workspaceRoot, 'apps', 'web', '.debug');
    await mkdir(debugDirectory, { recursive: true });
    await writeFile(path.join(debugDirectory, 'chat-page-debug.html'), html, 'utf8');
  } catch (error) {
    console.error('GPTPDF_CHAT_HTML_DEBUG_CAPTURE_FAILED', {
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

export type FetchErrorCategory =
  | 'UPSTREAM_RATE_LIMITED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'UPSTREAM_TIMEOUT'
  | 'NETWORK_ERROR'
  | 'REDIRECT_ERROR'
  | 'INVALID_RESPONSE'
  | 'RESPONSE_TOO_LARGE'
  | 'ACCESS_DENIED'
  | 'RESOURCE_NOT_FOUND'
  | 'INVALID_URL';

export type FetchChatFailure = {
  ok: false;
  status: number;
  reason: string;
  category: FetchErrorCategory;
  attempt: number;
  retriesExhausted: boolean;
  durationMs: number;
};

export type FetchChatOptions = {
  sleep?: (delayMs: number) => Promise<void>;
  random?: () => number;
  signal?: AbortSignal;
  lookup?: DnsLookup;
  now?: () => number;
};

function isRedirect(status: number) {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function resolveRedirectUrl(location: string, from: URL) {
  try {
    return new URL(location, from);
  } catch {
    return null;
  }
}

function isTransientStatus(status: number) {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function categoryForStatus(status: number): FetchErrorCategory {
  if (status === 429) return 'UPSTREAM_RATE_LIMITED';
  if (status === 401 || status === 403) return 'ACCESS_DENIED';
  if (status === 404 || status === 410) return 'RESOURCE_NOT_FOUND';
  if (status >= 500) return 'UPSTREAM_UNAVAILABLE';
  return 'INVALID_RESPONSE';
}

function parseRetryAfter(value: string | null) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(MAX_RETRY_DELAY_MS, seconds * 1000);

  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  return Math.min(MAX_RETRY_DELAY_MS, Math.max(0, timestamp - Date.now()));
}

function retryDelay(attempt: number, retryAfter: number | null, random: () => number) {
  if (retryAfter !== null) return retryAfter;
  const exponential = Math.min(MAX_RETRY_DELAY_MS, RETRY_BASE_DELAY_MS * (2 ** (attempt - 1)));
  return Math.min(MAX_RETRY_DELAY_MS, Math.floor(exponential * (0.75 + random() * 0.5)));
}

function defaultSleep(delayMs: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, delayMs);
    signal?.addEventListener('abort', finish, { once: true });
    if (signal?.aborted) finish();
  });
}

function sleepWithSignal(
  delayMs: number,
  sleep: (delayMs: number) => Promise<void>,
  signal?: AbortSignal
) {
  if (!signal) return sleep(delayMs);
  if (signal.aborted) return Promise.resolve();

  return new Promise<void>((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => {
      cleanup();
      resolve();
    };

    signal.addEventListener('abort', onAbort, { once: true });
    sleep(delayMs).then(
      () => {
        cleanup();
        resolve();
      },
      (error) => {
        cleanup();
        reject(error);
      }
    );
    if (signal.aborted) onAbort();
  });
}

function failure(
  category: FetchErrorCategory,
  status: number,
  reason: string,
  attempt: number,
  startedAt: number,
  retriesExhausted = false,
  now: () => number = Date.now
): FetchChatFailure {
  return {
    ok: false,
    status,
    reason,
    category,
    attempt,
    retriesExhausted,
    durationMs: Math.max(0, now() - startedAt)
  };
}

export async function readHtmlWithCap(response: Response, signal: AbortSignal) {
  const declaredLengthHeader = response.headers.get('content-length');
  const declaredLength = declaredLengthHeader ? Number(declaredLengthHeader) : null;

  if (declaredLength !== null && Number.isFinite(declaredLength) && declaredLength > MAX_HTML_BYTES) {
    await response.body?.cancel('body too large').catch(() => {});
    logSecurityEvent('warn', 'FETCH_BODY_LIMIT_EXCEEDED', {
      maxBytes: MAX_HTML_BYTES,
      declaredBytes: declaredLength,
      receivedBytes: 0,
      source: 'content-length'
    });
    return { ok: false as const, status: 413, reason: CHAT_PAGE_TOO_LARGE_REASON };
  }

  if (!response.body) {
    return { ok: false as const, status: 502, reason: 'Empty response body' };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const cancelOnAbort = () => {
    void reader.cancel('aborted').catch((error) => {
      logSecurityEvent('warn', 'BACKGROUND_OPERATION_FAILED', {
        operation: 'upstream_body_cancellation',
        errorType: error instanceof Error ? error.name : typeof error
      });
    });
  };
  signal.addEventListener('abort', cancelOnAbort, { once: true });

  try {
    while (true) {
      if (signal.aborted) {
        await reader.cancel('aborted').catch(() => {});
        return { ok: false as const, status: 0, reason: 'Fetch timed out' };
      }

      const { value, done } = await reader.read();
      if (signal.aborted) {
        await reader.cancel('aborted').catch(() => {});
        return { ok: false as const, status: 0, reason: 'Fetch timed out' };
      }
      if (done) break;

      const chunk = value || new Uint8Array(0);
      const nextTotal = total + chunk.byteLength;

      if (nextTotal > MAX_HTML_BYTES) {
        await reader.cancel('body too large').catch(() => {});
        logSecurityEvent('warn', 'FETCH_BODY_LIMIT_EXCEEDED', {
          maxBytes: MAX_HTML_BYTES,
          declaredBytes: declaredLength,
          receivedBytes: nextTotal,
          source: 'stream'
        });
        return { ok: false as const, status: 413, reason: CHAT_PAGE_TOO_LARGE_REASON };
      }

      total = nextTotal;
      chunks.push(chunk);
    }
  } finally {
    signal.removeEventListener('abort', cancelOnAbort);
    reader.releaseLock();
  }

  const body = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  if (signal.aborted) {
    return { ok: false as const, status: 0, reason: 'Fetch timed out' };
  }

  return { ok: true as const, html: new TextDecoder().decode(body) };
}

export async function fetchChatPage(
  url: string,
  timeoutMs = 10000,
  options: FetchChatOptions = {}
): Promise<
  | { ok: true; html: string; status: number; contentType: string | null; finalUrl: string; bytes: number; attempts: number }
  | FetchChatFailure
> {
  const now = options.now || Date.now;
  const startedAt = now();
  const startValidation = parseAndValidateChatUrl(url);
  if (!startValidation.ok) {
    return failure('INVALID_URL', 400, startValidation.reason, 0, startedAt, false, now);
  }

  const sleep = options.sleep || ((delayMs) => defaultSleep(delayMs, options.signal));
  const random = options.random || Math.random;
  const lookup = options.lookup || defaultDnsLookup;

  for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt += 1) {
    if (options.signal?.aborted) {
      return failure('UPSTREAM_TIMEOUT', 0, 'Fetch cancelled', attempt, startedAt, false, now);
    }

    const remainingMs = timeoutMs - (now() - startedAt);
    if (remainingMs <= 0) {
      return failure('UPSTREAM_TIMEOUT', 0, 'Fetch timed out', attempt, startedAt, attempt > 1, now);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), remainingMs);
    const abortAttempt = () => controller.abort();
    options.signal?.addEventListener('abort', abortAttempt, { once: true });
    let currentUrl = startValidation.url;
    const visited = new Set<string>();
    let retryAfter: number | null = null;
    let lastTransientStatus = 503;
    let lastTransientCategory: FetchErrorCategory = 'UPSTREAM_UNAVAILABLE';

    try {
      for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
        const normalizedCurrent = currentUrl.toString();
        if (visited.has(normalizedCurrent)) {
          logSecurityEvent('warn', 'REDIRECT_LIMIT_EXCEEDED', { reason: 'loop_detected' });
          return failure('REDIRECT_ERROR', 400, 'Redirect loop detected', attempt, startedAt);
        }

        visited.add(normalizedCurrent);

        const res = await fetchAllowedUpstream(normalizedCurrent, {
          method: 'GET',
          redirect: 'manual',
          headers: BROWSER_NAVIGATION_HEADERS,
          signal: controller.signal
        });
        if (options.signal?.aborted) {
          return failure('UPSTREAM_TIMEOUT', 0, 'Fetch cancelled', attempt, startedAt);
        }

        if (isRedirect(res.status)) {
          const location = res.headers.get('location');
          if (!location) {
            await res.body?.cancel('redirect missing location').catch(() => {});
            return failure('REDIRECT_ERROR', 502, 'Redirect missing location header', attempt, startedAt);
          }

          const nextUrl = resolveRedirectUrl(location, currentUrl);
          if (!nextUrl) {
            await res.body?.cancel('invalid redirect').catch(() => {});
            return failure('REDIRECT_ERROR', 400, 'Invalid redirect target', attempt, startedAt);
          }

          if (nextUrl.protocol !== 'https:' || !isAllowedChatHost(nextUrl.hostname)) {
            await res.body?.cancel('redirect target not allowed').catch(() => {});
            logSecurityEvent('warn', 'REDIRECT_DOMAIN_BLOCKED', {
              fromHost: currentUrl.hostname,
              toHost: nextUrl.hostname
            });
            return failure('REDIRECT_ERROR', 400, 'Redirect target is not allowed', attempt, startedAt);
          }
          if (!(await validateResolvedDestination(nextUrl, lookup))) {
            await res.body?.cancel('redirect destination not allowed').catch(() => {});
            logSecurityEvent('warn', 'REDIRECT_DOMAIN_BLOCKED', {
              fromHost: currentUrl.hostname,
              toHost: nextUrl.hostname,
              reason: 'private_or_reserved_destination'
            });
            return failure('REDIRECT_ERROR', 400, 'Redirect destination is not allowed', attempt, startedAt);
          }

          currentUrl = nextUrl;
          continue;
        }

        if (!res.ok) {
          retryAfter = parseRetryAfter(res.headers.get('retry-after'));
          await res.body?.cancel('upstream failure').catch(() => {});
          if (!isTransientStatus(res.status)) {
            return failure(categoryForStatus(res.status), res.status, `Fetch failed with ${res.status}`, attempt, startedAt);
          }
          lastTransientStatus = res.status;
          lastTransientCategory = categoryForStatus(res.status);
          break;
        }

        const body = await readHtmlWithCap(res, controller.signal);
        if (!body.ok) {
          if (body.status === 413) {
            return failure('RESPONSE_TOO_LARGE', body.status, body.reason, attempt, startedAt);
          }
          if (body.status === 0) {
            lastTransientStatus = 0;
            lastTransientCategory = 'UPSTREAM_TIMEOUT';
            if (now() - startedAt >= timeoutMs) {
              return failure('UPSTREAM_TIMEOUT', 0, body.reason, attempt, startedAt, attempt > 1, now);
            }
            break;
          }
          return failure('INVALID_RESPONSE', body.status, body.reason, attempt, startedAt);
        }

        if (!body.html.trim()) {
          return failure('INVALID_RESPONSE', 502, 'Empty response body', attempt, startedAt);
        }

        if (isCrawlerStub(body.html)) {
          const shareId = extractShareId(currentUrl);
          if (shareId) {
            try {
              const apiRes = await fetchAllowedUpstream(`https://chatgpt.com/backend-api/share/${shareId}`, {
                method: 'GET',
                headers: {
                  'User-Agent': BROWSER_USER_AGENT,
                  Accept: 'application/json, text/plain, */*',
                  'Accept-Language': 'en-US,en;q=0.9'
                },
                signal: controller.signal
              });
              if (apiRes.ok) {
                const apiBody = await readHtmlWithCap(apiRes, controller.signal);
                if (
                  apiBody.ok &&
                  apiBody.html.trim() &&
                  (apiBody.html.includes('linear_conversation') || apiBody.html.includes('mapping'))
                ) {
                  await captureDebugChatPage(apiBody.html, apiRes, normalizedCurrent);
                  return {
                    ok: true,
                    html: apiBody.html,
                    status: apiRes.status,
                    contentType: 'application/json',
                    finalUrl: normalizedCurrent,
                    bytes: new TextEncoder().encode(apiBody.html).byteLength,
                    attempts: attempt
                  };
                }
              } else {
                await apiRes.body?.cancel().catch(() => {});
              }
            } catch {
              // fallback failed, continue with original body
            }
          }
        }

        if (options.signal?.aborted) {
          return failure('UPSTREAM_TIMEOUT', 0, 'Fetch cancelled', attempt, startedAt);
        }

        await captureDebugChatPage(body.html, res, normalizedCurrent);

        return {
          ok: true,
          html: body.html,
          status: res.status,
          contentType: res.headers.get('content-type'),
          finalUrl: normalizedCurrent,
          bytes: new TextEncoder().encode(body.html).byteLength,
          attempts: attempt
        };
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        if (options.signal?.aborted) {
          return failure('UPSTREAM_TIMEOUT', 0, 'Fetch cancelled', attempt, startedAt);
        }
        if (now() - startedAt >= timeoutMs) {
          return failure('UPSTREAM_TIMEOUT', 0, 'Fetch timed out', attempt, startedAt, attempt > 1, now);
        }
        lastTransientStatus = 0;
        lastTransientCategory = 'UPSTREAM_TIMEOUT';
      } else {
        retryAfter = null;
        if (attempt === MAX_FETCH_ATTEMPTS) {
          return failure('NETWORK_ERROR', 0, String(err?.message ?? err), attempt, startedAt, true);
        }
      }
    } finally {
      clearTimeout(timeoutId);
      options.signal?.removeEventListener('abort', abortAttempt);
    }

    if (attempt === MAX_FETCH_ATTEMPTS) {
      return failure(lastTransientCategory, lastTransientStatus, 'Upstream request failed after retries', attempt, startedAt, true);
    }

    const remainingAfterAttempt = timeoutMs - (now() - startedAt);
    const delayMs = retryDelay(attempt, retryAfter, random);
    if (remainingAfterAttempt <= delayMs) {
      return failure('UPSTREAM_TIMEOUT', 0, 'Fetch timed out before retry', attempt, startedAt, true, now);
    }

    await sleepWithSignal(delayMs, sleep, options.signal);
    if (options.signal?.aborted) {
      return failure('UPSTREAM_TIMEOUT', 0, 'Fetch cancelled', attempt, startedAt);
    }
  }

  return failure('UPSTREAM_UNAVAILABLE', 503, 'Upstream request failed after retries', MAX_FETCH_ATTEMPTS, startedAt, true);
}
