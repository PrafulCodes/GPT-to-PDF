import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import {
  CHAT_PAGE_TOO_LARGE_REASON,
  fetchChatPage,
  MAX_HTML_BYTES,
  readHtmlWithCap,
  validateResolvedDestination,
  createPublicLookup,
  isPrivateOrReservedAddress,
  isDebugChatCaptureEnabled
} from './fetch-chat';

const sharedUrl = 'https://chatgpt.com/share/test-share';
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test('raw chat HTML capture is enabled only by an explicit development opt-in', () => {
  assert.equal(
    isDebugChatCaptureEnabled({
      NODE_ENV: 'development',
      GPTPDF_DEBUG_CHAT_HTML: '1'
    }),
    true
  );

  assert.equal(
    isDebugChatCaptureEnabled({
      NODE_ENV: 'production',
      GPTPDF_DEBUG_CHAT_HTML: '1'
    }),
    false
  );

  assert.equal(
    isDebugChatCaptureEnabled({ NODE_ENV: 'development' }),
    false
  );
});

function responseWithBody(body: Uint8Array, headers?: Record<string, string>) {
  return new Response(Buffer.from(body), { status: 200, headers });
}

function chunkedResponse(chunks: Uint8Array[], headers?: Record<string, string>) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    }
  });
  return new Response(stream, { status: 200, headers });
}

test('accepts a response below the maximum', async () => {
  const result = await readHtmlWithCap(responseWithBody(new TextEncoder().encode('<html>ok</html>')), new AbortController().signal);

  assert.deepEqual(result, { ok: true, html: '<html>ok</html>' });
});

test('accepts a response exactly at the maximum', async () => {
  const body = new Uint8Array(MAX_HTML_BYTES).fill(97);
  const result = await readHtmlWithCap(responseWithBody(body, { 'content-length': String(MAX_HTML_BYTES) }), new AbortController().signal);

  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.html.length, MAX_HTML_BYTES);
});

test('rejects a declared response above the maximum before reading it', async () => {
  const result = await readHtmlWithCap(
    responseWithBody(new Uint8Array(0), { 'content-length': String(MAX_HTML_BYTES + 1) }),
    new AbortController().signal
  );

  assert.deepEqual(result, { ok: false, status: 413, reason: CHAT_PAGE_TOO_LARGE_REASON });
});

test('rejects a streamed response above the maximum', async () => {
  const result = await readHtmlWithCap(
    chunkedResponse([new Uint8Array(MAX_HTML_BYTES - 1), new Uint8Array(2)]),
    new AbortController().signal
  );

  assert.deepEqual(result, { ok: false, status: 413, reason: CHAT_PAGE_TOO_LARGE_REASON });
});

test('handles chunked responses without Content-Length', async () => {
  const result = await readHtmlWithCap(
    chunkedResponse([new TextEncoder().encode('<html>'), new TextEncoder().encode('chunked</html>')]),
    new AbortController().signal
  );

  assert.deepEqual(result, { ok: true, html: '<html>chunked</html>' });
});

test('rejects a misleading Content-Length when received bytes exceed the maximum', async () => {
  const result = await readHtmlWithCap(
    chunkedResponse([new Uint8Array(MAX_HTML_BYTES), new Uint8Array(1)], { 'content-length': '1' }),
    new AbortController().signal
  );

  assert.deepEqual(result, { ok: false, status: 413, reason: CHAT_PAGE_TOO_LARGE_REASON });
});

test('returns upstream fetch failures without disguising them as successful exports', async () => {
  globalThis.fetch = async () => {
    throw new Error('upstream unavailable');
  };

  const result = await fetchChatPage(sharedUrl, 1000, { sleep: async () => {} });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.category, 'NETWORK_ERROR');
    assert.equal(result.attempt, 3);
    assert.equal(result.retriesExhausted, true);
  }
});

test('applies the bounded reader to a fetched shared page', async () => {
  globalThis.fetch = async () => responseWithBody(
    new TextEncoder().encode('<html>ok</html>'),
    { 'content-length': '15' }
  );

  const result = await fetchChatPage(sharedUrl);

  assert.deepEqual(result, {
    ok: true,
    html: '<html>ok</html>',
    status: 200,
    contentType: null,
    finalUrl: sharedUrl,
    bytes: 15,
    attempts: 1
  });
});

test('retries HTTP 503 and succeeds', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return calls === 1 ? new Response(null, { status: 503 }) : responseWithBody(new TextEncoder().encode('<html>ok</html>'));
  };

  const result = await fetchChatPage(sharedUrl, 1000, { sleep: async () => {}, random: () => 0 });

  assert.equal(result.ok, true);
  assert.equal(calls, 2);
});

test('retries HTTP 502 and succeeds', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return calls === 1 ? new Response(null, { status: 502 }) : responseWithBody(new TextEncoder().encode('<html>ok</html>'));
  };

  const result = await fetchChatPage(sharedUrl, 1000, { sleep: async () => {}, random: () => 0 });

  assert.equal(result.ok, true);
  assert.equal(calls, 2);
});

test('retries HTTP 429 using a bounded Retry-After delay', async () => {
  let calls = 0;
  const delays: number[] = [];
  globalThis.fetch = async () => {
    calls += 1;
    return calls === 1
      ? new Response(null, { status: 429, headers: { 'retry-after': '1' } })
      : responseWithBody(new TextEncoder().encode('<html>ok</html>'));
  };

  const result = await fetchChatPage(sharedUrl, 2000, {
    sleep: async (delay) => { delays.push(delay); },
    random: () => 0
  });

  assert.equal(result.ok, true);
  assert.deepEqual(delays, [1000]);
  assert.equal(calls, 2);
});

test('exhausts retries for repeated transient responses', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(null, { status: 503 });
  };

  const result = await fetchChatPage(sharedUrl, 1000, { sleep: async () => {}, random: () => 0 });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.category, 'UPSTREAM_UNAVAILABLE');
    assert.equal(result.attempt, 3);
    assert.equal(result.retriesExhausted, true);
  }
  assert.equal(calls, 3);
});

test('does not retry permanent access and not-found failures', async () => {
  for (const status of [403, 404]) {
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return new Response(null, { status });
    };

    const result = await fetchChatPage(sharedUrl, 1000, { sleep: async () => {} });

    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.category, status === 403 ? 'ACCESS_DENIED' : 'RESOURCE_NOT_FOUND');
    assert.equal(calls, 1);
  }
});

test('retries a network failure and succeeds', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) throw new Error('ECONNRESET');
    return responseWithBody(new TextEncoder().encode('<html>ok</html>'));
  };

  const result = await fetchChatPage(sharedUrl, 1000, { sleep: async () => {}, random: () => 0 });

  assert.equal(result.ok, true);
  assert.equal(calls, 2);
});

test('retries an aborted attempt and succeeds before the deadline', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) throw Object.assign(new Error('timed out'), { name: 'AbortError' });
    return responseWithBody(new TextEncoder().encode('<html>ok</html>'));
  };

  const result = await fetchChatPage(sharedUrl, 1000, { sleep: async () => {}, random: () => 0 });

  assert.equal(result.ok, true);
  assert.equal(calls, 2);
});

test('does not start a retry after the overall deadline', async () => {
  let calls = 0;
  let currentTime = 1_000;
  globalThis.fetch = async () => {
    calls += 1;
    currentTime += 50;
    return new Response(null, { status: 503 });
  };

  const result = await fetchChatPage(sharedUrl, 10, {
    sleep: async () => {},
    now: () => currentTime
  });

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.category, 'UPSTREAM_TIMEOUT');
  assert.equal(calls, 1);
});

test('stops immediately when the caller has cancelled the request', async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return responseWithBody(new TextEncoder().encode('<html>ok</html>'));
  };

  const result = await fetchChatPage(sharedUrl, 1000, { signal: controller.signal, sleep: async () => {} });

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'Fetch cancelled');
  assert.equal(calls, 0);
});

test('cancels a pending response-body read when the caller aborts', async () => {
  const controller = new AbortController();
  const response = new Response(new ReadableStream<Uint8Array>({ start() {} }));
  const pending = readHtmlWithCap(response, controller.signal);
  controller.abort();

  const result = await pending;

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 0);
});

test('cancels retry backoff without starting another upstream attempt', async () => {
  const controller = new AbortController();
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(null, { status: 503 });
  };
  const abortTimer = setTimeout(() => controller.abort(), 10);

  try {
    const result = await fetchChatPage(sharedUrl, 1000, {
      signal: controller.signal,
      sleep: () => new Promise<void>(() => {})
    });

    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.reason, 'Fetch cancelled');
    assert.equal(calls, 1);
  } finally {
    clearTimeout(abortTimer);
  }
});

test('follows safe redirects', async () => {
  const requested: string[] = [];
  globalThis.fetch = async (input) => {
    requested.push(String(input));
    return requested.length === 1
      ? new Response(null, { status: 302, headers: { location: 'https://chatgpt.com/share/redirected' } })
      : responseWithBody(new TextEncoder().encode('<html>ok</html>'));
  };

  const result = await fetchChatPage(sharedUrl, 1000, {
    sleep: async () => {},
    lookup: async () => [{ address: '104.18.32.47' }]
  });

  assert.equal(result.ok, true);
  assert.deepEqual(requested, [sharedUrl, 'https://chatgpt.com/share/redirected']);
});

test('validates public, private, reserved and failed DNS resolution outcomes deterministically', async () => {
  const target = new URL('https://chatgpt.com/share/redirected');

  assert.equal(
    await validateResolvedDestination(target, async () => [{ address: '104.18.32.47' }, { address: '2606:4700::6812:202f' }]),
    true
  );
  assert.equal(
    await validateResolvedDestination(target, async () => [{ address: '127.0.0.1' }]),
    false
  );
  assert.equal(
    await validateResolvedDestination(target, async () => [{ address: '10.0.0.5' }]),
    false
  );
  assert.equal(
    await validateResolvedDestination(target, async () => [{ address: '169.254.169.254' }]),
    false
  );
  assert.equal(
    await validateResolvedDestination(target, async () => [{ address: '::1' }]),
    false
  );
  assert.equal(
    await validateResolvedDestination(target, async () => [{ address: '104.18.32.47' }, { address: '192.168.1.1' }]),
    false
  );
  assert.equal(
    await validateResolvedDestination(target, async () => []),
    false
  );
  assert.equal(
    await validateResolvedDestination(target, async () => {
      throw Object.assign(new Error('getaddrinfo EAI_AGAIN chatgpt.com'), { code: 'EAI_AGAIN' });
    }),
    false
  );
});

test('rejects unsafe redirects without retrying', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } });
  };

  const result = await fetchChatPage(sharedUrl, 1000, { sleep: async () => {} });

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.category, 'REDIRECT_ERROR');
  assert.equal(calls, 1);
});

test('stops redirect loops at the redirect limit', async () => {
  let calls = 0;
  globalThis.fetch = async (input) => {
    calls += 1;
    return new Response(null, {
      status: 302,
      headers: { location: String(input) }
    });
  };

  const result = await fetchChatPage(sharedUrl, 1000, { sleep: async () => {} });

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.category, 'REDIRECT_ERROR');
  assert.equal(calls, 1);
});

test('classifies empty successful responses as invalid responses', async () => {
  globalThis.fetch = async () => responseWithBody(new TextEncoder().encode('   '));

  const result = await fetchChatPage(sharedUrl, 1000, { sleep: async () => {} });

  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.category, 'INVALID_RESPONSE');
});

test('recovers from crawler preview stub using backend-api fallback', async () => {
  const stubHtml = `<!doctype html><html><head><title>Check out this chat</title><meta property="og:title" content="Check out this chat"></head><body><a href="${sharedUrl}">Check out this chat</a></body></html>`;
  const apiJson = JSON.stringify({
    title: 'Recovered Chat',
    linear_conversation: [{ id: '1', message: { author: { role: 'user' }, content: { parts: ['Hello'] } } }]
  });

  const calls: string[] = [];
  globalThis.fetch = async (input) => {
    calls.push(String(input));
    if (String(input).includes('backend-api')) {
      return responseWithBody(new TextEncoder().encode(apiJson), { 'content-type': 'application/json' });
    }
    return responseWithBody(new TextEncoder().encode(stubHtml), { 'content-type': 'text/html' });
  };

  const result = await fetchChatPage(sharedUrl, 1000, { sleep: async () => {} });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.contentType, 'application/json');
    assert.match(result.html, /linear_conversation/);
  }
  assert.equal(calls.length, 2);
  assert.equal(calls[0], sharedUrl);
  assert.match(calls[1], /backend-api\/share\/test-share/);
});


test('rejects unsafe and special-use IPv6 destinations', () => {
  for (const address of [
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '64:ff9b::7f00:1',
    'fc00::1',
    'fe80::1',
    '2001::1',
    '2001:db8::1',
    '2002::1',
    '3fff::1'
  ]) {
    assert.equal(
      isPrivateOrReservedAddress(address),
      true,
      address
    );
  }

  assert.equal(
    isPrivateOrReservedAddress('2606:4700::6812:202f'),
    false
  );
});

test('connection-level DNS blocks private addresses before connecting', async () => {
  const { Agent } = await import('undici');
  let resolutions = 0;

  const dispatcher = new Agent({
    connect: {
      lookup: createPublicLookup(async () => {
        resolutions++;
        return [{ address: '127.0.0.1' }];
      })
    }
  });

  try {
    const init = {
      dispatcher,
      signal: AbortSignal.timeout(3000)
    };

    await assert.rejects(
      originalFetch(sharedUrl, init),
      (error: unknown) =>
        error instanceof Error &&
        String(error.cause).includes(
          'Unsafe upstream DNS destination'
        )
    );

    assert.ok(resolutions > 0);
  } finally {
    await dispatcher.destroy();
  }
});

test('backend fallback never automatically follows redirects', async () => {
  const stub = '<html><head><meta property="og:title" content="Check out this chat"></head><body>Check out this chat</body></html>';
  const calls: string[] = [];

  globalThis.fetch = async (input, init) => {
    calls.push(String(input));

    assert.equal(init?.redirect, 'manual');

    if (String(input).includes('backend-api')) {
      return new Response(null, {
        status: 302,
        headers: {
          location: 'https://example.invalid/blocked'
        }
      });
    }

    return responseWithBody(new TextEncoder().encode(stub));
  };

  await fetchChatPage(sharedUrl, 1000, {
    sleep: async () => {}
  });

  assert.equal(calls.length, 2);
  assert.ok(calls[1].includes('backend-api'));
});
