# GPTtoPDF Phase 1 Resource-Efficiency Report

**Status:** local implementation and validation complete; production measurements deferred  
**Date:** 2026-12-09  
**Scope:** reduce avoidable database/Redis work, bound local fallback state, and propagate request cancellation through the existing pipeline. No Phase 2 work, deployment, production traffic, production data access, or schema migration was performed.

## Summary

The existing Phase 0 rendering baseline remains the comparison point. Phase 1 did not change PDF rendering output or rerun the expensive PDF benchmark corpus: the work targets analytics persistence, request lifecycle, cancellation, Redis reads, and browser-side request cleanup. The local tests and build pass, but there is no production evidence from which to claim latency, resource, or financial savings.

**Final verification update (2026-12-09):** the post-change controlled
benchmark passed 3/3 runs for `mixed-formatting`; the complete 30-fixture
corpus passed 30/30. The final web suite passed 68/68 tests and the analytics
suite passed 2/2 tests. Web TypeScript verification passed and the bounded
monorepo production build passed. A real local Chromium smoke test confirmed
that cancellation returns as `cancelled` and leaves the shared browser process
available. The lint command remains blocked by the missing ESLint configuration.

The most material code-level change is that a server-side export now writes one `ExportEvent` instead of fabricating visitor/session records and launching an unused daily aggregation. Pageview identity/session tracking remains in place. Invalid, oversized, malformed, and rate-limited requests retain their security logs but no longer schedule analytics database writes.

## A. Verified baseline and before/after evidence

### Rendering reference (unchanged from Phase 0)

The Phase 0 numbers below remain valid historical local measurements; they were not repeated because Phase 1 did not optimize the renderer.

| Measure | Phase 0 reference | Phase 1 result |
| --- | ---: | --- |
| Cold PDF elapsed median | 857 ms | Not rerun |
| Warm PDF elapsed median | 397 ms | Not rerun |
| Cold/warm Node CPU medians | 308 ms / 56 ms | Not rerun |
| Cold/warm Chromium CPU sampled lower-bound medians | >= 1,348 ms / >= 329 ms across the 30-fixture corpus | Not rerun |
| Sampled peak process-tree PSS | Up to 645 MiB in representative Phase 0 runs | Not rerun |
| Whole-workload CPU | Unavailable; incompatible intervals were not combined | Still unavailable |

These are synthetic local measurements, not production percentiles or cost data. See [Phase 0 baseline](./PHASE_0_BASELINE.md) and its retained machine-readable measurements in [phase-0-numerical-baseline.json](./phase-0-numerical-baseline.json). Both artifacts and the fixture corpus were left unchanged.

### Final controlled PDF comparison

The identical `mixed-formatting` fixture was run 3 times with concurrency 1
after Phase 1.

| Metric | Phase 0 (3-run median) | Phase 1 (3-run median) | Difference | Limitation |
| --- | ---: | ---: | ---: | --- |
| Cold elapsed | 847.897 ms | 868.519 ms | +20.622 ms (+2.4%) | Three isolated runs; node CPU and Chromium effects are not comparable cost metrics |
| Warm elapsed | 410.824 ms | 418.161 ms | +7.337 ms (+1.8%) | Three isolated runs; warm browser state and fixture noise remain |
| Node CPU, cold | 323.039 ms | 263.299 ms | -59.740 ms (-18.5%) | `process.cpuUsage()` wrapper interval; implementation did not optimize renderer |
| Node CPU, warm | 78.041 ms | 84.071 ms | +6.030 ms (+7.7%) | Small number of runs; no production distribution |
| Chromium CPU sampled lower bound, cold | 1220 ms | 1450 ms | +230 ms (+18.9%) | `/proc` 250 ms sample lower bound; short-lived subprocesses may be missed |
| Chromium CPU sampled lower bound, warm | 340 ms | 310 ms | -30 ms (-8.8%) | Same 250 ms lower bound; complete-phase accounting only |
| Sampled peak process-tree PSS | 603.819 MiB max | 604.092 MiB max | +0.273 MiB | PSS is sampled, not cgroup memory accounting |
| HTML generation | Not retained in JSON baseline | 56 ms median | N/A | The machine-readable Phase 0 records do not retain this stage value |
| Browser startup | Not retained in JSON baseline | 341 ms median | N/A | The machine-readable Phase 0 records do not retain this stage value |
| Page rendering | Not retained in JSON baseline | 225 ms | N/A | The machine-readable Phase 0 records do not retain this stage value |
| PDF printing | Not retained in JSON baseline | 105 ms | N/A | The machine-readable Phase 0 records do not retain this stage value |
| PDF output size | 136721 bytes median | 136515 bytes median | -206 bytes (-0.15%) | Cold sample medians differ due to Chromium serialization metadata |

The Phase 0 HTML/browser/page/print values above use its three
`mixed-formatting` records. The controlled post-change Node and Chromium medians
come from three fresh-process runs. These differences are not evidence of a
PDF performance improvement or regression: they are small local timing
variations around unchanged rendering semantics.

### Complete corpus

The complete offline corpus passed **30/30 fixtures** with concurrency 1:

- Cold median elapsed: **803.679 ms**.
- Warm median elapsed: **381.880 ms**.
- Cold median Node CPU: **285.847 ms**.
- Warm median Node CPU: **55.709 ms**.
- Cold Chromium sampled lower-bound median: **1260 ms**.
- Warm Chromium sampled lower-bound median: **400 ms**.
- Maximum sampled process-tree PSS: **568.413 MiB** cold / **586.625 MiB** warm
  across the corpus (post-change run-level maxima).
- All 30 cold PDFs passed marker, occurrence, reading-order and raster checks.
- The long-conversation fixture passed as a 9-page PDF. The automated result
  remains consistent with the known almost-empty ninth page: this is treated
  as pagination inefficiency, not a marker-fidelity failure.
- The RTL, Arabic and Hebrew fixtures passed automated marker and raster checks.
  They preserve the known `pdftotext` reading-order limitation and are not
  complete visual bidi validation.

### Database operations

Counts below are source-derived Prisma delegate calls, not observed SQL statements, database round trips, or production query counts. A mocked regression test verifies the new server-side export path.

| Workload | Before | After | Evidence and qualification |
| --- | --- | --- | --- |
| Server-side export with an existing session | 5 calls: visitor lookup, session lookup, visitor upsert, session update, export-event create | 1 call: export-event create | Mocked `trackExportEvent()` test records one event create and zero visitor/session/raw-query calls. |
| Server-side export with a new session | 6 calls: two lookups, visitor upsert, session create, visitor session-count update, export-event create | 1 call: export-event create | Same test. Reduction in delegate calls is 80–83%, not an elapsed-time or SQL-cost measurement. |
| Daily aggregate refresh | A background raw aggregate query plus an upsert when the aggregate contained events; one refresh at a time per warm process | No per-export aggregate refresh | No in-repository reader of `DailyStatistic` or caller of `updateDailyStatistics` was found. The schema model/table and historical records were retained; no migration or deletion was made. Check for out-of-repository consumers before deployment. |
| First pageview / new session | 5 calls: visitor lookup, session lookup, visitor upsert, session create, visitor session-count update | Unchanged | Mocked regression test asserts the same calls and order. |
| Early rejection (rate limit, malformed/oversized body, invalid share URL) | Scheduled an export event and its associated analytics work | 0 analytics DB calls; security/operational logging remains | Verified by route control flow; no isolated API-route integration test was available. |
| Valid generation failure or success | Export failure/success event persisted | One export-event create; success counter pipeline remains unchanged | Success response and event schema remain unchanged apart from unidentifiable visitor/session fields being null. |

The former `DailyStatistic` refresh had a per-process in-flight guard, so its aggregate-query cost was not one query per event under all timing conditions. The report does not assign a database-time or CPU saving to removing it.

`trackExportEvent()` previously attached fixed `anon-legacy-visitor` / `anon-legacy-session` values to server-side events. Those values did not identify the client. Such events now store null visitor/session IDs and null session/lifetime counters instead of misleading attribution. Browser pageview telemetry still carries its real pseudonymous IDs and continues to update visitor/session aggregates.

### Redis and client requests

| Path | Before | After | Qualification |
| --- | --- | --- | --- |
| Stats counter read | Two sequential `GET` commands | One `MGET` command | A fake-reader test verifies exactly one call and both parsed values. The per-IP stats limiter is unchanged. |
| Stats response reuse | `Cache-Control: no-store`; Footer forced `cache: 'no-store'` | Successful response is `private, max-age=15`; errors remain `no-store` | This bounds private browser-cache freshness to 15 seconds. No shared/public caching was introduced. |
| Successful PDF counter update | Two Redis counter commands in a pipeline | Unchanged | No Redis connection was configured or contacted. |
| Concurrency slot release | `DECR`, followed by `DEL` when the count reached zero | `DECR`; the zero-valued key expires under its existing 120-second TTL | Exceptional failure to establish the TTL attempts to roll back the increment; cleanup errors are surfaced to route logging. No production Redis test was run. |
| In-memory rate-limit fallback | Unbounded key map; burst and daily generate windows shared a fallback key | Separate fallback namespaces; maximum 10,000 active keys, expired entries pruned at capacity, and new keys fail closed while full | A 10,000-key local test verifies the capacity limit and preservation of existing active keys. Redis key names/policies remain unchanged. |

The Next.js production build reports a current homepage first-load JavaScript size of 118 kB (102 kB shared, 2.25 kB route-specific). No comparable pre-change bundle measurement or browser network trace exists, so no JavaScript/network reduction is claimed.

## B. Measured resource drivers

Ranked by evidence, not by an assumed production cost:

1. **Chromium generation remains the largest measured local CPU component.** The Phase 0 sampled lower bounds cover all of `generatePdf()` and are not separated into browser startup, rendering, printing, or cleanup. Phase 1 did not change those operations.
2. **Server-side export analytics had the largest avoidable logical-call count.** The local mock confirms a reduction from 5–6 Prisma delegate calls to one export-event call, plus removal of the unused in-repository daily aggregation path. Production SQL counts, duration, and database billing are unknown.
3. **Stats reads used two serial Redis reads.** They now use one `MGET`; private browser caching can avoid another request for 15 seconds. Actual Redis command billing, latency, and cache-hit rate are unknown.
4. **Fallback rate-limit memory was unbounded.** It is now capped by key count with fail-closed behavior at capacity. No production memory or Redis-failure frequency is available.
5. **Frontend request/timer cleanup and cancellation improve lifecycle hygiene.** Their impact on real mobile bandwidth, browser CPU, and network transfers was not measured.

No estimated percentages in this section are production CPU, elapsed-time, or cost savings.

## C. Known limitations and deferred measurements

- **No production Redis or PostgreSQL access.** No credentials were used, no production writes were made, and database/Redis operations were measured with source inspection and mocks only. Delegate-call counts are not exact SQL or provider billing counts.
- **Possible external daily-statistics consumers.** There is no in-repository reader for `DailyStatistic`; its table, schema, and existing records remain. Confirm external dashboards or jobs do not depend on the refresh before deployment.
- **Database cancellation is unavailable.** Prisma operations started by `/api/telemetry` cannot be cancelled by the request signal. The endpoint now keeps its existing maximum of two concurrent workers and waits for each telemetry call rather than treating a `Promise.race` timeout as cancellation. A slow or stuck database call can still prolong the background callback.
- **Request cancellation coverage is local and component-level.** Tests cover request-body reads, upstream body reads/retry backoff, active Chromium page work, and a page created after cancellation. A real Next.js client disconnect and Vercel execution lifecycle were not exercised. Shared-browser startup is intentionally not cancelled or closed for an individual request; only that request's page is closed.
- **Parsing is synchronous.** The route checks cancellation immediately before and after `parseChatHtmlDetailed()`, but cannot interrupt a parse already in progress. Markdown/math processing similarly checks between messages, not inside a synchronous conversion.
- **Upstream behavior is unmeasured.** Fetch tests use mocked responses. There was no live ChatGPT request, production load, unique-versus-repeated conversation analysis, or automated-traffic classification.
- **No browser/mobile resource profile.** The build output is not a network waterfall. No real device, browser transfer, frontend JavaScript CPU, or mobile data measurement was available.
- **Production usage and financial decisions remain deferred.** No Vercel usage export, function invocation/CPU/memory data, cold-start rate, provider billing, or approved database/Redis metrics were available. No cost-savings claim is supported.
- **Lint remains a pre-existing blocker.** The repository has no ESLint configuration. `next lint` prompts to configure ESLint and exits unsuccessfully in CI mode. No lint framework, configuration, or production dependency was added.
- **Existing PDF fidelity limitations remain unchanged.** The almost-empty ninth page and Poppler Arabic/Hebrew extraction-order difference are preserved in Phase 0. Automated marker/raster checks are not complete PDF fidelity validation; no rendering fix was made here.

## C1. Cancellation and cleanup verification

The request signal is tested or implemented at these boundaries:

1. **Request body:** abort-aware stream reader cancels the reader and returns a
   cancellation result.
2. **Upstream fetch:** fetch and response-body reads observe the shared signal;
   retry backoff is interruptible and no next attempt starts after abort.
3. **Parsing:** the route checks before and after synchronous parsing. Parsing
   itself cannot stop mid-call.
4. **HTML preparation:** message render workers check deadline/abort before and
   after synchronous HTML conversion; they do not interrupt an individual
   synchronous Markdown/KaTeX conversion.
5. **Browser acquisition:** the generation deadline race observes abort and
   does not start PDF page work after abort.
6. **Page creation/loading/printing:** page operations are raced against
   abort/deadline and the request-owned page is closed on abandoned work.
7. **Late page creation:** a page that resolves after cancellation is closed
   by the late-result cleanup path.
8. **Response preparation:** the route returns 499 once abort is observed.
9. **Cleanup:** request-owned page close failures are logged; shared-browser
   ownership is retained.

Deterministic tests cover active page render cancellation, late page creation,
upstream response cancellation, retry cancellation, request-body cancellation,
browser deadline failure and exactly-once slot release logic. A real local
Chromium smoke test aborted a generation after 100 ms; it returned
`cancelled` in 580 ms and verified the shared browser process remained alive.
It did not reproduce cancellation at every exact print call, and another
concurrent real request was not tested.

Promise.race does not cancel Chromium operations by itself. The implementation
uses explicit request-owned page close and late page cleanup; it does not close
the shared browser for one request.

## C2. DailyStatistic compatibility

Repository-wide reference review found no application caller of
`updateDailyStatistics()` or reader of `DailyStatistic` in the tracked source.
The aggregate model, Prisma schema and existing database records were not
deleted or migrated. Removing the refresh therefore stops the application
from updating aggregate values for external consumers that may exist outside
the repository.

Potentially affected external metrics include successful/failed export totals,
visitor/session counts, conversion rate, average/median/P95/P99 generation
durations and queue/parse/render averages. This is a **deployment blocker only
for external consumers that require refreshed values**. Reconciliation with
those consumers is required before deployment. The application does not retain
an unused scheduler or perform an unnecessary raw aggregate query after export.

## D. Reproducibility

Run from the repository root using the existing user-local Node.js/npm installation:

```sh
export PATH="$HOME/.local/share/gptpdf-phase0/node-v22.12.0-linux-x64/bin:$HOME/.local/share/gptpdf-phase0/npm-10.8.2/bin:$PATH"
node --version  # v22.12.0
npm --version   # 10.8.2

npm --workspace=web test
./node_modules/.bin/tsx --test packages/analytics/index.test.ts
./node_modules/.bin/tsc --noEmit -p apps/web/tsconfig.json
npm run build -- --concurrency=1

Controlled PDF regression:

```sh
python3 apps/web/scripts/benchmark-baseline.py \
  --fixture mixed-formatting \
  --runs 3 \
  --concurrency 1

npm --workspace=web run benchmark:baseline -- \
  --runs 1 \
  --concurrency 1
```

These commands use mocked upstream fetch and synthetic fixture HTML. They do
not contact production Redis/PostgreSQL or live upstream services.
```

The analytics package is built by the bounded monorepo build. To build it directly, use `npm --prefix packages/analytics run build`; `--workspace=analytics` is not a recognized npm workspace name in this repository. The lint check remains blocked until the repository owners choose and configure ESLint. The Phase 0 benchmark command is documented in [PHASE_0_BASELINE.md](./PHASE_0_BASELINE.md); it was not rerun for Phase 1 because the renderer was not optimized.

## E. Repository changes

### Phase 1 files changed

- [packages/analytics/index.ts](../../packages/analytics/index.ts): remove unused daily refresh, omit fabricated server-side identity writes, preserve pageview aggregate updates and export-event persistence.
- [apps/web/app/api/generate-pdf/route.ts](../../apps/web/app/api/generate-pdf/route.ts): validate URLs before acquiring a slot, avoid analytics writes for preflight rejects, pass request cancellation, and log release failures.
- [apps/web/lib/security.ts](../../apps/web/lib/security.ts): interrupt bounded request-body reads when the request aborts.
- [apps/web/lib/abuse-protection.ts](../../apps/web/lib/abuse-protection.ts): bound/fail closed the local fallback map, separate fallback windows without changing Redis keys, roll back failed slot initialization, and avoid a redundant normal-release `DEL`.
- [apps/web/lib/fetch-chat.ts](../../apps/web/lib/fetch-chat.ts): cancel response-body reads and retry backoff on abort.
- [apps/web/lib/generate-pdf.ts](../../apps/web/lib/generate-pdf.ts): check cancellation during message rendering and close only the request-owned page on abort/deadline, including late page creation.
- [apps/web/lib/pdf-stats.ts](../../apps/web/lib/pdf-stats.ts) and [apps/web/app/api/stats/route.ts](../../apps/web/app/api/stats/route.ts): combine counter reads with `MGET` and apply bounded private caching.
- [apps/web/app/api/telemetry/route.ts](../../apps/web/app/api/telemetry/route.ts): stop body processing on request abort and avoid treating a timeout race as cancellation of still-running database work.
- [apps/web/components/Footer.tsx](../../apps/web/components/Footer.tsx) and [apps/web/components/HeroInputCard.tsx](../../apps/web/components/HeroInputCard.tsx): abort unmounted client requests and clear the export-status reset timer.
- Focused tests: [abuse-protection.test.ts](../../apps/web/lib/abuse-protection.test.ts), [fetch-chat.test.ts](../../apps/web/lib/fetch-chat.test.ts), [generate-pdf.test.ts](../../apps/web/lib/generate-pdf.test.ts), [pdf-stats.test.ts](../../apps/web/lib/pdf-stats.test.ts), [security.test.ts](../../apps/web/lib/security.test.ts), and [packages/analytics/index.test.ts](../../packages/analytics/index.test.ts).
- This report: [PHASE_1_OPTIMIZATION.md](./PHASE_1_OPTIMIZATION.md).

### Retained Phase 0 files

The Phase 0 baseline report, numerical JSON, 30-fixture corpus, baseline runner, worker, and `benchmark:baseline` package script remain unchanged. The package script is the only pre-existing Phase 0 change in `apps/web/package.json`; Phase 1 introduced no package-manifest, lockfile, Prisma schema, migration, production-infrastructure, or application-rendering changes. No files were deleted, no generated PDFs or logs were retained, and no commit/push/deploy was performed.

## F. Acceptance criteria

| Criterion | Status | Evidence |
| --- | --- | --- |
| Preserve Phase 0 fixtures, report, and numerical results | PASS | Hashes checked after Phase 1 edits; files unchanged. |
| Avoid synthetic visitor/session writes while retaining valid export events | PASS | Mocked test verifies one `ExportEvent.create`, no visitor/session calls, null attribution fields. |
| Preserve pageview aggregate tracking | PASS | Mocked test verifies the original five delegate calls for a first pageview. |
| Avoid database analytics for rejected/preflight requests | PARTIAL | Route control flow retains security logs and skips event scheduling; no route-level integration test. |
| Validate URLs before acquiring concurrency slots and release acquired slots | PARTIAL | Ordering and `finally` cleanup verified by review; no live Redis lifecycle test. |
| Bound fallback limiter memory without weakening Redis limits | PASS | 10,000-key test; Redis key names unchanged; overflow fails closed. |
| Propagate cancellation through body, fetch retry/read, and Chromium page operations | PASS | Focused tests cover active and late-created page cleanup; actual HTTP disconnect integration is deferred. |
| Reduce stats Redis commands and keep cache private/bounded | PASS | Fake Redis test verifies one `MGET`; response uses a 15-second private cache. Production command counts are unavailable. |
| Keep PDF rendering behavior and successful response schema unchanged | PASS | No rendering transformation or successful-response contract changes; full production build passes. |
| Measure frontend transfer, production Redis/PostgreSQL usage, or cost impact | DEFERRED | No browser network trace, production service access, or Vercel usage export. |
| Lint | DEFERRED | Pre-existing absent ESLint configuration; no new tooling added. |
| Avoid production load, schema migration, deployment, and Phase 2 work | PASS | No production service or infrastructure was accessed or changed. |

Validation completed: web tests **68/68 pass**, analytics operation tests **2/2 pass**, web TypeScript check passes, and bounded monorepo production build passes. The build emitted an existing stale Browserslist-data warning; it did not fail.

## H. Remaining blockers and acceptance risk

| Category | Items |
| --- | --- |
| 1. Block Phase 1 acceptance | None confirmed. Real PDF corpus and final tests passed. External DailyStatistic consumers remain the only unresolved deployment compatibility issue, not an implementation defect. |
| 2. Block Phase 2 development | None. Phase 2 work was not begun. |
| 3. Block production deployment | External verification that no dashboard/job depends on refreshed `DailyStatistic` aggregates. Actual request cancellation in a real Next.js/Vercel environment was not exercised. |
| 4. Block infrastructure cost estimates | Approved production PostgreSQL/Redis/Vercel usage data, SQL statements and network round trips. |
| 5. Safely deferred | Mobile device transfer/CPU measurements, live upstream behavior, traffic classification, unique-versus-repeated conversation metrics, exact Vercel billing and P95 production latency. |

**Final recommendation:** Phase 1 is sufficiently verified to begin
low-risk Phase 2 investigation or implementation only after the team
separately resolves the external `DailyStatistic` compatibility question and
does not treat the lack of production metrics as an optimization claim.
Phase 2 itself must remain on hold until separately authorized.

## G. Phase 1 readiness

1. **Evidence that blocks low-risk Phase 1 work:** none identified. Local tests, mocked operation counts, and the production build support continuing with reversible, local resource-efficiency changes.
2. **Evidence that blocks later deployment or architectural/financial decisions:** verify whether any out-of-repository dashboard/job consumes refreshed `DailyStatistic` values; obtain approved production Redis/PostgreSQL and Vercel usage metrics before claiming cost savings or making scale/concurrency decisions.
3. **Safe measurements for future phases:** instrument approved staging traffic for actual SQL/Redis command counts and latency; use a browser/mobile trace for transfer and cancellation; test request disconnects in an isolated deployment; compare production usage only with authorized Vercel exports. Do not write benchmark data to production stores or perform live load tests.

**Recommendation:** the local baseline is sufficient to continue low-risk Phase 1 work. It is not evidence for production cost savings, production P95 latency, architecture changes, or an increased concurrency limit.
