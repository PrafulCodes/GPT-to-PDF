# GPTtoPDF 2.0 — Phase 3 Retrieval API Report

**Status:** implemented and locally verified; production deployment remains gated  
**Date:** 2026-12-09

## A. Executive summary

Phase 3 adds `POST /api/conversation`, a browser-independent conversation retrieval API that returns CanonicalDocument v1 JSON.

The route does not initialize Puppeteer, Chromium or the PDF renderer. It uses the existing bounded fetcher and ChatGPT source adapter, validates the canonical result and serializes one bounded JSON response.

The PDF route now uses the same authoritative retrieval and extraction service directly. It no longer fetches and parses upstream HTML independently of the retrieval route.

## B. API contract

### Route

`POST /api/conversation`

### Request

```json
{
  "shareUrl": "https://chatgpt.com/share/VALID_SHARE_ID"
}
```

The body is limited to 100 KiB. Unknown fields are rejected. The authoritative field is `shareUrl`; no share identifier or arbitrary URL input is accepted.

### Success

```json
{
  "ok": true,
  "document": {
    "schemaVersion": 1,
    "title": "Conversation title",
    "messages": [
      {
        "role": "assistant",
        "blocks": [
          {
            "type": "markdown",
            "markdown": "Conversation content"
          }
        ]
      }
    ],
    "warnings": []
  }
}
```

Canonical JSON is limited to 16 MiB.

### Failure

```json
{
  "ok": false,
  "error": {
    "code": "INVALID_SHARE_URL",
    "message": "The supplied conversation link is invalid."
  }
}
```

Status and error mapping:

| HTTP status | Code | Meaning |
| --- | --- | --- |
| 400 | `INVALID_REQUEST` | Malformed JSON or unsupported request fields |
| 400 | `INVALID_SHARE_URL` | Scheme, host, port, credentials, path or share ID is invalid |
| 400 | `REDIRECT_ERROR` | Redirect loop or unsafe/unsupported redirect |
| 403 | `UPSTREAM_ACCESS_DENIED` | Shared conversation is restricted or upstream rejects access |
| 410 | `CONVERSATION_UNAVAILABLE` | Shared conversation is missing or expired |
| 413 | `REQUEST_TOO_LARGE` | Request body exceeds 100 KiB |
| 413 | `RESPONSE_TOO_LARGE` | Upstream HTML or canonical response exceeds limits |
| 422 | `INVALID_UPSTREAM_CONTENT` | Upstream content is malformed or unsupported |
| 422 | `INVALID_CANONICAL_DOCUMENT` | Extracted document fails canonical validation |
| 429 | `RATE_LIMITED` or `UPSTREAM_RATE_LIMITED` | Local/upstream provider limit |
| 499 | `REQUEST_CANCELLED` | Request/AbortSignal cancellation |
| 502 | `UPSTREAM_UNAVAILABLE` | Network/provider unavailable |
| 503 | `SERVER_BUSY` | Independent retrieval concurrency capacity is exhausted |
| 504 | `UPSTREAM_TIMEOUT` | Overall 12-second retrieval deadline expired |
| 500 | `INTERNAL_PROCESSING_ERROR` | Unexpected server processing failure |

Response headers include:

- `Content-Type: application/json`
- `Cache-Control: no-store`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: no-referrer`
- `X-Canonical-Schema-Version: 1`
- Canonical/upstream byte count headers

No raw upstream HTML or stack trace is returned.

## C. Shared processing architecture

Authoritative modules:

- [validate-url.ts](/home/praful/GPT-to-PDF/apps/web/lib/validate-url.ts): exact HTTPS ChatGPT host, port and share-path validation.
- [fetch-chat.ts](/home/praful/GPT-to-PDF/apps/web/lib/fetch-chat.ts): bounded fetch, redirects, retries, response cap and cancellation.
- [chatgpt-source-adapter.ts](/home/praful/GPT-to-PDF/apps/web/lib/chatgpt-source-adapter.ts): source extraction and canonical construction.
- [parse-chat.ts](/home/praful/GPT-to-PDF/apps/web/lib/parse-chat.ts): ChatGPT DOM/hydration/JSON source extraction.
- [canonical-document.ts](/home/praful/GPT-to-PDF/apps/web/lib/canonical-document.ts): canonical schema and runtime validation.
- [conversation-retrieval.ts](/home/praful/GPT-to-PDF/apps/web/lib/conversation-retrieval.ts): one retrieval orchestration service used by both routes.

Processing flow:

```text
untrusted shareUrl
  -> request/body/rate-limit validation
  -> independent retrieval slot
  -> bounded upstream fetch
  -> redirect and destination checks
  -> existing source extraction
  -> canonical Markdown construction
  -> runtime canonical validation
  -> one bounded JSON serialization
```

The PDF route calls `retrieveCanonicalConversation()` directly and continues into the existing renderer. It does not make an internal HTTP request to `/api/conversation`.

## D. Security review

### Preliminary Phase 2 gate

- Executable HTML, script/style/iframe/svg removal and event-handler markup are excluded from canonical Markdown.
- Unsafe, encoded and protocol-relative link targets are not retained as safe Markdown links.
- Literal HTML in code blocks remains literal and is not executed.
- The canonical validator rejects unknown properties, unsupported schemas, invalid roles/blocks, excessive counts, invalid numeric metadata and oversized strings/warnings.
- `MediaReference.position` was removed as redundant; block position is represented by block array order.
- Representative PDF fidelity was reviewed alongside 30-fixture regression data. Existing pagination/bidi limitations remain unchanged.
- Portable canonical/Markdown modules contain no Puppeteer or server-only infrastructure imports.

### URL and SSRF controls

URL validation now uses exact host allowlisting for:

- `chatgpt.com`
- `chat.openai.com`
- `share.openai.com`
- `shareg.pt`

It rejects HTTP, credentials, ports other than 443, query/fragment components and paths that do not match a supported share shape. Share IDs require 8–128 URL-safe characters.

Redirect targets must use HTTPS and an exact allowed host. Redirects are limited to three. A resolver preflight rejects private, loopback, link-local and reserved IPv4/IPv6 addresses.

**Known DNS limitation:** The native serverless `fetch` transport is not pinned to the addresses returned by DNS preflight. DNS rebinding and resolver/connection divergence cannot be completely proven or prevented with this transport. Connection-level destination pinning or infrastructure controls are required for a stronger guarantee. Initial upstream destinations are exact allowlisted hosts, but full DNS rebinding protection is not claimed.

### Response and privacy

- Raw upstream HTML is retained only long enough for extraction.
- Canonical JSON and upstream HTML have separate limits.
- The canonical response is serialized once.
- Retrieval responses use `no-store`.
- No conversation text, full share URL or signed media URL is logged.
- The route adds no PDF counters and performs no database writes.
- Image bytes, Base64 payloads and signed media URLs are not retrieved or returned.

### Cancellation and resource ownership

The route propagates AbortSignal through body reading, shared fetch, retries, redirects and extraction checkpoints. It uses an independent retrieval slot and releases it exactly once through a guarded release.

Retrieval concurrency fallback is independently bounded at 10. The PDF route retains its existing separate browser/concurrency capacity.

The existing PDF route reuse does not introduce Chromium into retrieval-only processing.

## E. Performance comparison

Retrieval benchmark: `mixed-formatting`, mocked fetch, 3 runs.

| Metric | Retrieval only | Existing PDF generation | Measurement method |
| --- | ---: | ---: | --- |
| Median elapsed | 14.084 ms | 802.335 ms corpus median | `performance.now()` |
| Median Node CPU | 29.965 ms | 225.387 ms corpus median | `process.cpuUsage()` |
| Input bytes | 914 bytes | 890–large fixture corpus | synthetic fixture HTML |
| Canonical response bytes | 649 bytes | N/A | bounded JSON serialization |
| PDF output bytes | N/A | 110239 bytes median | Chromium output |
| Chromium subprocess count | 0 | 12–13 peak in corpus workers | process accounting/import isolation |
| Upstream network | mocked | mocked | no production traffic |

The retrieval benchmark was separate from the PDF corpus and does not establish production cost savings. PDF data is a local 30-fixture median, not a P95 or production cost metric.

No withdrawal: the benchmark does not combine retrieval CPU with PDF CPU or reuse the withdrawn 2.293 CPU-seconds-per-worker figure.

## F. Dependency isolation

Next build emitted `/api/conversation` as a separate dynamic route. Route and route-trace inspection found no Puppeteer, Chromium, Sparticuz, PDF generation or browser package references.

The source adapter contains `katex` and `MathJax` selector text for recovering original mathematical source annotations, but it does not import the rendering engines. No browser package appears in the route trace.

A real fresh retrieval-only process was not started; this evidence combines static route tracing and isolated route/tests. It is not claimed to prove runtime module cold-loading in every hosting environment.

## G. Regression results

- Web tests: **81/81 passed**.
- Analytics tests: **2/2 passed**.
- Web TypeScript verification: passed.
- Monorepo production build: passed, 4/4 tasks.
- Local HTTP malformed-input smoke: passed.
- Retrieval benchmark: 3/3 retrieval samples passed.
- Chromium-free retrieval check: passed at 0 Chromium subprocesses.
- Complete PDF corpus: **30/30 passed**.
- Cold PDF median elapsed: 802.335 ms.
- Warm PDF median elapsed: 390.462 ms.
- PDF median Node CPU: 225.387 ms cold / 52.115 ms warm.
- PDF median output: 110239 bytes cold / 110215.5 bytes warm.
- Lint: blocked by the pre-existing missing ESLint configuration.

The benchmark reading-order validator was corrected to search expected markers sequentially instead of using each marker’s first occurrence. This fixed a timestamp/`7` collision in `table-basic` without changing fixture expectations.

## H. Removed components

No production implementation was deleted.

Phase 3 removed no necessary compatibility fallbacks. The PDF route removed independent upstream-fetch and source-parse orchestration, replacing it with `retrieveCanonicalConversation()`.

This is a real consolidation:

- The PDF route no longer imports `fetchChatPage` or `parseChatGptSourceDetailed` directly.
- No duplicate HTML parsing exists for the PDF and retrieval routes.
- No internal HTTP call exists between routes.
- The PDF route does not serialize the canonical document.

No dependency was added.

## I. Changed files

Created:

- [conversation/route.ts](/home/praful/GPT-to-PDF/apps/web/app/api/conversation/route.ts)
- [conversation-retrieval.ts](/home/praful/GPT-to-PDF/apps/web/lib/conversation-retrieval.ts)
- [conversation-retrieval.test.ts](/home/praful/GPT-to-PDF/apps/web/lib/conversation-retrieval.test.ts)
- [validate-url.test.ts](/home/praful/GPT-to-PDF/apps/web/lib/validate-url.test.ts)
- [benchmark-retrieval.ts](/home/praful/GPT-to-PDF/apps/web/scripts/benchmark-retrieval.ts)
- [PHASE_3_RETRIEVAL_API.md](/home/praful/GPT-to-PDF/docs/benchmarks/PHASE_3_RETRIEVAL_API.md)

Modified:

- [generate-pdf/route.ts](/home/praful/GPT-to-PDF/apps/web/app/api/generate-pdf/route.ts): uses shared retrieval service.
- [fetch-chat.ts](/home/praful/GPT-to-PDF/apps/web/lib/fetch-chat.ts): exact share-ID matching and redirect destination validation.
- [validate-url.ts](/home/praful/GPT-to-PDF/apps/web/lib/validate-url.ts): exact hosts, paths, ports and credentials checks.
- [abuse-protection.ts](/home/praful/GPT-to-PDF/apps/web/lib/abuse-protection.ts): independent bounded retrieval concurrency.
- [abuse-protection.test.ts](/home/praful/GPT-to-PDF/apps/web/lib/abuse-protection.test.ts): retrieval capacity/double-release test.
- [canonical-document.ts](/home/praful/GPT-to-PDF/apps/web/lib/canonical-document.ts): strict properties, warning limits and removal of redundant media position.
- [canonical-document.test.ts](/home/praful/GPT-to-PDF/apps/web/lib/canonical-document.test.ts): malicious HTML/link and strict-validation tests.
- [chatgpt-source-adapter.ts](/home/praful/GPT-to-PDF/apps/web/lib/chatgpt-source-adapter.ts): safer link handling and canonical source conversion.
- [benchmark-baseline.py](/home/praful/GPT-to-PDF/apps/web/scripts/benchmark-baseline.py): sequential marker reading-order validation.
- [package.json](/home/praful/GPT-to-PDF/apps/web/package.json): retrieval benchmark script.

No historical Phase 0 data or fixture expectations were modified.

## J. Remaining blockers

### Security blockers

- DNS rebinding is not fully prevented by native `fetch` without connection-level destination pinning.
- Real public production upstream redirects and DNS behavior remain unverified.
- Browser portability/runtime Worker execution remains static evidence rather than a browser runtime test.

### Functional blockers

- Real upstream media structures remain unverified.
- Live upstream access, malformed upstream payloads and real mobile behavior are unavailable locally.
- Full production HTTP route testing requires approved deployment/environment access.

### Performance limitations

- Retrieval benchmark used mocked fetch and synthetic fixture HTML.
- No production P95, real upstream latency or provider CPU is available.
- Retrieval peak process memory was not sampled with the process-tree method; only Node RSS was recorded.

### Production deployment blockers

- The unresolved external `DailyStatistic` compatibility issue remains preserved.
- Approved Redis/PostgreSQL/Vercel metrics remain unavailable.
- DNS rebind enforcement requires an infrastructure or connection-level control before deployment approval.

## K. Phase 4 readiness

The retrieval route and canonical contract are sufficiently stable for future client-side processing investigation. Phase 4 must not begin without separate authorization.

Future client work should consume `/api/conversation` or an equivalent shared canonical contract and must remain independent of PDF/Puppeteer dependencies.

## Acceptance checklist

| Criterion | Status | Evidence |
| --- | --- | --- |
| Targeted Phase 2 security/fidelity checks pass | PASS | malicious Markdown/HTML tests, strict canonical validation and 30-fixture corpus |
| Lightweight retrieval endpoint exists | PASS | `POST /api/conversation` |
| Validated CanonicalDocument v1 JSON | PASS | route and validator tests |
| No raw upstream HTML returned | PASS | response contains only canonical JSON |
| Retrieval does not initialize Chromium | PASS | route trace/static isolation and 0-subprocess benchmark |
| Retrieval does not render mathematics | PASS | source adapter preserves math source; no rendering engines imported |
| PDF/retrieval routes share extraction | PASS | both call `retrieveCanonicalConversation()` |
| No internal HTTP route calls | PASS | direct module call only |
| Strict URL validation | PASS | exact host, HTTPS, port, credentials and path checks |
| Redirect destinations validated | PASS | exact host and private/reserved address preflight |
| SSRF limitations documented/tested | PARTIAL | private IP/host tests pass; connection pinning unavailable |
| Request/upstream/output bounds | PASS | 100 KiB, 8 MiB upstream, 16 MiB canonical and limits |
| Upstream access restrictions respected | PASS | existing status/classification handling |
| Abuse protection effective | PASS | shared 10/50/10 limiters plus independent 10-slot fallback |
| Retrieval capacity independent | PASS | separate Redis/key/fallback concurrent counter |
| Cancellation/timeout cleanup | PASS | route, fetch, slot and Chromium cancellation tests |
| No persistent storage | PASS | no storage added |
| Sensitive media/content logging | PASS | no full URL/conversation text logged |
| Retrieval does not increment PDF counters | PASS | route has no PDF counter call |
| No new database writes | PASS | route introduces no database writes |
| Existing PDF generation compatible | PASS | PDF route uses shared result; 30 fixtures pass |
| All 30 PDF fixtures pass | PASS | 30/30 |
| Controlled retrieval benchmark | PASS | 3 mocked retrieval samples |
| Relevant tests/build pass | PASS | 81/81 web, 2/2 analytics, typecheck, build |
| Superseded code removed | PASS | PDF route independent fetch/parse removed |
| No backup implementations | PASS | no duplicate pipelines/backups |
| Historical baselines unchanged | PASS | Phase 0 hashes remained unchanged |
| Final diff reviewed | PASS | source and untracked files reviewed |
| Remaining blockers documented | PASS | this report |
| No unauthorized production changes | PASS | no commit/push/deploy/production access |
