# GPTtoPDF Phase 0 Baseline

**Status:** local offline baseline verified; Phase 0 acceptance is partial
**Date:** 2026-12-09
**Scope:** establish reproducible local measurements and record evidence gaps. No production optimization, architecture migration, production traffic, deployment, or Phase 1 work was performed.

## Executive summary

The original runtime blockers were resolved without changing system packages. The pinned user-local Node.js 22.12.0 and npm 10.8.2 can be reused in later sessions; the non-interactive shell must prepend their `bin` directories to `PATH` (see [Reproducibility](#reproduction)).

The offline harness in [benchmark-baseline.py](../../apps/web/scripts/benchmark-baseline.py) exercised 30 fully synthetic fixtures sequentially at concurrency one. The prior run recorded successful cold and warm generation for all 30 fixtures and page-count/text-marker checks; rasterization was attempted for each cold PDF. This is marker/raster validation, not complete PDF fidelity validation. A new controlled three-repetition run captured compact per-phase values for `mixed-formatting`; a monitored one-fixture concurrency-two run completed two jobs.

The previous run correctly deferred concurrency two when available memory was below its 1.5 GiB safety floor. During this final verification, one small concurrency-two smoke check was allowed because memory headroom was adequate and continuously monitored; it is not a capacity or throughput study.

Visual review found an inefficient pagination case: the 20-turn fixture places only the tail of a code block on an almost-empty ninth page. No content loss was established, so this is recorded as a layout/pagination defect rather than missing PDF content. Poppler text extraction orders mixed Arabic/Hebrew differently from the source; the visual review described it as legible, but this does not establish a rendered reading-order defect or assistive-technology behavior. Both fixtures remain regression inputs. This is a local synthetic baseline, not a production-cost or real-share benchmark.

**Correction:** the earlier draft's 2.293 CPU-seconds-per-worker figure was formed by adding Node CPU measured after module initialization to sampled child CPU beginning at process launch. Those intervals do not match, so the sum is withdrawn and is not retained as a workload or per-PDF result. No compatible whole-workload CPU total is currently available.

## Environment and blocker resolution

| Item | Result |
| --- | --- |
| Initial Node.js/npm | Not installed or available on PATH; no initialized version manager was present. The shell is non-interactive. |
| Node.js/npm installed | Checksum-verified Node.js 22.12.0 and npm 10.8.2 in `~/.local/share/gptpdf-phase0`; no system package changes. |
| Dependency restore | `npm ci` used the existing lockfile and installed 363 packages. |
| Browser | Puppeteer 25.0.4 / Puppeteer Core 25.0.4; Chrome for Testing 148.0.7778.167 at the Puppeteer cache path. Local PDF generation verified compatibility; the `@sparticuz/chromium-min` deployment path was not exercised. |
| Host | Linux x86_64, 8 logical CPUs, 7.0 GiB RAM. The controlled concurrency-two run began with 2.49 GiB system-available memory and stayed at or above 2.239 GiB. |
| Cgroup | Current cgroup `memory.max=max`; no numeric cgroup memory ceiling was exposed. `memory.current` was observed, but available cgroup bytes cannot be derived without a numeric maximum. |
| Environment files | No local `.env*` file was present under the web workspace. No secret values were read or printed. |
| External services | The offline harness mocked the upstream fetch and did not connect to Redis or PostgreSQL. |

The exact user-local paths are `~/.local/share/gptpdf-phase0/node-v22.12.0-linux-x64/bin` and `~/.local/share/gptpdf-phase0/npm-10.8.2/bin`. Prepend them in each non-interactive command/session that needs the pinned toolchain:

```sh
export PATH="$HOME/.local/share/gptpdf-phase0/node-v22.12.0-linux-x64/bin:$HOME/.local/share/gptpdf-phase0/npm-10.8.2/bin:$PATH"
node --version  # v22.12.0
npm --version   # 10.8.2
```

In a new interactive shell, the same export may be added to the user's shell profile if desired. The currently default system tools are newer and do not select the pinned versions. Chromium was reused from Puppeteer's installation; no separate browser or package manager was installed.

## Application and repository health

| Check | Result |
| --- | --- |
| `npm --workspace=web test` | Pass: 61/61 web tests. |
| `npm --workspace=@repo/db run db:generate` | Pass: generated Prisma Client 5.22.0 locally. |
| `tsx --test apps/web/app/api/stats/route.test.ts packages/db/index.test.ts` | Pass: 4/4 additional stats/database tests. |
| Web TypeScript check | Pass after Prisma generation; the benchmark worker also passed `tsc --noEmit --incremental false`. |
| `npm run build -- --concurrency=1` | Pass: all four Turbo packages and the Next.js production build. |
| Lint | Existing blocker: the Next.js lint command stopped at its interactive prompt to configure ESLint because no ESLint configuration exists. No configuration was created. |
| Local development startup | Pass: homepage returned HTTP 200. |
| Built-server checks | `/robots.txt` returned HTTP 200; `/` returned the app's canonical-host HTTP 308 redirect. |
| PDF smoke test | Pass: existing PDF pipeline generated a valid one-page A4 PDF (64,597 bytes); `pdfinfo`, `pdftotext`, and rasterization succeeded. |
| Local service warning | Tests logged the existing development `REDIS_UNAVAILABLE` condition because service environment variables were absent; tests passed and no Redis was contacted. |

No local Redis/PostgreSQL-backed request was made. These checks do not establish production route behavior, provider usage, or the Vercel Chromium path's performance.

## Benchmark corpus and method

The deterministic, sanitized corpus is [fixtures.json](../../apps/web/benchmarks/fixtures.json). Its 30 fixtures cover plain text, paragraphs, headings, lists, quotes, links, emphasis, six code forms, tables, inline/display/multiple math, emoji, CJK, RTL, many short turns, and repeated long text. It contains no real conversation data.

The opt-in worker is [benchmark-worker.ts](../../apps/web/scripts/benchmark-worker.ts). Each sample starts a fresh Node worker with no browser singleton, performs a cold generation that launches a new browser, then performs a warm generation in the same worker/browser. The harness runs workers and fixtures serially. The bounded two-job mode was exercised once for `plain-text-short`; it is a smoke measurement, not a concurrency-capacity study.

The harness:

- Samples the Linux process tree every 250 ms using `/proc`; worker-process Node CPU uses `process.cpuUsage()`, Chromium-named process CPU uses `/proc/<pid>/stat` ticks, and memory is summed process-tree PSS from `smaps_rollup`.
- Chromium CPU is a lower bound: short-lived descendants may exit between samples. The browser-process-name filter selects descendants whose process name contains `chrome` or `chromium`; it does not validate executable paths. PSS is sampled and may miss brief peaks.
- Node CPU is measured for each phase. Chromium CPU is measured only across whole generation/cleanup phase markers, not separated into launch, page render, or print operations. The two CPU observations have close but independently captured phase boundaries; no combined CPU total is published. Whole-worker Node CPU and descendant CPU use incompatible intervals and are not added.
- External Python sampling and PDF inspection run outside the Node worker and are excluded from Node CPU. Node phase CPU includes the in-process benchmark wrapper/markers; whole-worker Node CPU also includes fixture setup, mocked fetch, synthetic failures, and explicit cleanup, so it is not pure production-function CPU.
- Captures mock-fetch duration/bytes, parsing and normalization, Node CPU, HTML generation, browser acquisition, page `setContent`, PDF printing, output size, browser cleanup, and synthetic invalid/cancel/deadline cases.
- Uses the existing fetch and PDF pipeline with `globalThis.fetch` replaced by a synthetic response that rejects unexpected URLs, so the upstream is not contacted. `networkRequests=0` is worker metadata, not independent request tracing; Chromium network activity is not intercepted. The fixture render path loads no external scripts, fonts, or images; example hyperlinks are not navigated. The measured fetch duration is mock/harness overhead, not upstream latency.
- Validates the cold PDF with `pdfinfo`, `pdftotext -layout`, expected marker counts/order, and `pdftoppm`. A sample passes only if rasterization succeeds and raster page count matches `pdfinfo`; a missing rasterizer is a validation failure. Whitespace is normalized for text markers; math extraction is not compared byte-for-byte.

The first expanded run exposed false negatives in the marker checker around line wrapping and bidi extraction order. The marker validation was tightened to check expected occurrence counts and normalized whitespace, then all 30 cases were rerun. No PDF-generation failure occurred in the final corpus run.

### Reproduction

Run from the repository root with the pinned user-local Node/npm directories prepended to PATH as above. The full corpus command is:

```sh
npm --workspace=web run benchmark:baseline -- --runs 1 --concurrency 1
```

To reproduce the compact controlled run without retaining PDFs or images:

```sh
python3 apps/web/scripts/benchmark-baseline.py --fixture mixed-formatting --runs 3 --concurrency 1 > /tmp/gptpdf-phase0-controlled.json
```

For a bounded concurrency-two smoke check, first require at least 1.5 GiB effective available memory, then monitor `MemAvailable` for the whole run and stop if it falls below 1.5 GiB. The runner itself checks the threshold before each worker but does not continuously enforce it:

```sh
python3 apps/web/scripts/benchmark-baseline.py --fixture plain-text-short --runs 1 --concurrency 2 > /tmp/gptpdf-phase0-concurrency2.json
```

The corpus command is the prior 30-fixture measurement. The compact controlled fixture run and one concurrency-two smoke run were executed during this final verification. Temporary PDFs, raster images, and raw runner JSON are not retained; only the selected measurements in [phase-0-numerical-baseline.json](phase-0-numerical-baseline.json) are kept.

## Measured resource and stage results

The existing 30-fixture aggregate is heterogeneous: one sample per fixture, 30 cold generations and 30 warm generations. Its medians are descriptive for that corpus only. Its nearest-rank P95 is not a same-input distribution and must not be interpreted as a production P95 or latency SLO.

| Measure | Cold process/browser | Warm browser |
| --- | ---: | ---: |
| PDF generation wall time, median (P95) | 857 ms (1,068 ms) | 397 ms (538 ms) |
| Node CPU per PDF phase, median | 308 ms | 56 ms |
| Sampled Chromium CPU across complete `generatePdf()` phase, mean lower bound | >= 1,348 ms | >= 329 ms |
| Chromium launch, median | 385 ms | 0 ms |
| HTML generation, median | 24 ms | 8 ms |
| `page.setContent` render, median | 222 ms | 219 ms |
| PDF print, median | 103 ms | 86 ms |
| PDF output size, median | 110,299 bytes | 110,256 bytes |

The earlier draft's whole-worker CPU average, median, and P95 are withdrawn because Node CPU and sampled descendant CPU covered different start/end intervals. Chromium CPU can exceed elapsed time because it sums process CPU across multiple browser processes/cores; it is not wall time.

The prior run reported peak sampled process-tree PSS of 621 MiB in the 30-case run and 645 MiB across its repeated representative runs. The new controlled run's maximum phase-sampled PSS was 603,819,008 bytes (576 MiB); its largest sampled process tree had 13 processes, including up to 11 Chromium-named processes. PSS is proportional-set-size memory summed across sampled descendants, not cgroup memory use or a guaranteed true peak.

### Controlled per-phase run

The machine-readable records retain three fresh-worker repetitions of `mixed-formatting` (890 input HTML bytes) and one `plain-text-short` worker that included a bounded two-job phase. Each cold and warm figure below is a median across three repetitions for the first fixture; the individual records are in the JSON artifact.

| Phase / result | Cold process + browser | Warm existing browser | Two simultaneous jobs |
| --- | ---: | ---: | ---: |
| Elapsed time | 847.90 ms (range 845.09–1,416.80) | 410.82 ms (398.11–433.83) | 498.69 ms |
| Node.js CPU | 323.039 ms median | 78.041 ms median | 100.566 ms for both jobs |
| Chromium CPU | >= 1,220 ms sampled lower bound median | >= 340 ms sampled lower bound median | >= 650 ms sampled lower bound |
| Sampled phase peak process-tree PSS | 599,827,456 bytes | 603,819,008 bytes | 588,406,784 bytes |
| PDF bytes | 136,721 median | 136,669 median | 106,017 per output (2/2 succeeded) |

These are not additive CPU totals: the browser measurements are lower bounds and not sampled over precisely the same boundaries as Node `process.cpuUsage()`. Whole-workload CPU is therefore unavailable. The 2-job observation used the 416-byte `plain-text-short` input, one repetition, and is only a smoke test. System available memory started at 2,676,346,880 bytes and the external monitor observed a minimum of 2,404,610,048 bytes (2.239 GiB); the cgroup had no numeric memory limit.

### Measured resource drivers (ranked)

1. **Chromium work during PDF generation** is the largest observed CPU component: sampled lower-bound medians of 1,220 ms cold and 340 ms warm for the controlled fixture. These cover the entire `generatePdf()` phase; browser launch, DOM setup/readiness, PDF printing, and page close cannot be split into separate Chromium CPU values.
2. **Node.js PDF-generation phase** measured 323.039 ms cold and 78.041 ms warm CPU median. It includes the production HTML transformation/coordination and a small in-process benchmark wrapper; it is not pure renderer CPU.
3. **Browser startup and page work dominate elapsed sub-stages:** cold browser acquisition/launch was 372 ms median; `page.setContent` was 232 ms cold/217 ms warm; PDF printing was 96 ms cold/88 ms warm. These are elapsed times, not additional CPU totals.
4. **Parsing and cleanup are smaller Node-side work:** parsing/normalization used 18.869 ms Node CPU median; explicit browser cleanup used 20.826 ms Node CPU median. Synthetic invalid/cancel/deadline paths used roughly 0.1–1.3 ms Node CPU in this run.
5. **Memory:** the highest sampled generation-phase process-tree PSS was 603,819,008 bytes (576 MiB). This is a sampled peak estimate, not a guaranteed process or cgroup maximum.

### Stage and failure measurements

For the three controlled `mixed-formatting` repetitions, medians were:

- Parse/normalization: 20.638 ms elapsed and 18.869 ms Node CPU.
- HTML generation: 47 ms cold, 17 ms warm elapsed. This includes Markdown and math processing; no math-only CPU timer exists.
- Browser acquisition/launch: 372 ms elapsed cold, 0 ms warm. This is elapsed time, not browser CPU.
- `page.setContent`: 232 ms cold, 217 ms warm elapsed. Subsequent font/math readiness checks are outside this timer.
- PDF printing (`page.pdf`): 96 ms cold, 88 ms warm elapsed. Chromium CPU for printing alone is not separately observable.
- Browser cleanup: 69.961 ms elapsed and 20.826 ms Node CPU. A zero sampled browser CPU delta during cleanup is not evidence that closing consumed no browser CPU; short-lived processes can be missed.
- Synthetic invalid URL: 0.106 ms elapsed, 0.107 ms Node CPU, `INVALID_URL`.
- Caller-cancelled mocked fetch: 25.371 ms elapsed, 1.292 ms Node CPU, `UPSTREAM_TIMEOUT`; the mock observed the abort signal.
- Already-expired PDF deadline: 0.835 ms elapsed, 0.839 ms Node CPU; rejected before browser work.

The earlier 30-run-per-case failure medians remain descriptive historical evidence (25.61 ms for mocked cancellation, 0.13 ms invalid URL, 0.91 ms expired deadline). These are Node-side synthetic failure paths, not real HTTP disconnect or Chromium timeout measurements. Parser CPU is reported separately from PDF-generation CPU; mathematical processing is folded into HTML generation. Cleanup timing covers the worker's explicit shared-browser close, not full route timeout recovery.

## PDF fidelity results

Automated cold-output checks passed for **30/30 PDFs**: nonzero page count, every configured marker occurrence present in order, and rasterization of every page. The 109 configured distinct markers required 296 total occurrences, including repeated long-conversation markers. The corpus produced 28 one-page PDFs, one three-page PDF, and one nine-page PDF. Extracted text is selectable by Poppler; this is marker-based validation, not a byte-for-byte proof of all text.

Visual review covered mixed Markdown/code/math/table, the long conversation's first and final pages, multilingual CJK/RTL, a wide table, display math, long code, and the many-turn page break. Equations and table content rendered visibly; CJK glyphs were present; the long code line wrapped without horizontal clipping.

Observed limitations:

- **Long conversation pagination:** the ninth page contains only the tail of a code block near the top, with most of that page blank. This is an existing pagination/layout inefficiency. Marker presence does not indicate missing content; no rendering fix was made.
- **Bidi extraction order:** Poppler `pdftotext` enumerates Hebrew before Arabic although the synthetic source places Arabic first. This establishes an extraction-order difference only. Visual review found the text legible; rendered logical order, copy/paste behavior, and assistive technology output remain unverified.
- **Math text extraction:** Poppler flattens superscripts (for example, `x^2 + y^2` is extracted as `x2 + y 2`). The reviewed raster displayed the equation correctly; text extraction is not a mathematical correctness oracle.
- The automated checks are marker/page-count checks plus successful rasterization; they are not complete PDF fidelity validation. Raster/visual checks do not establish mobile-device layout, link activation, screen-reader semantics, or image handling. No real-share or image-containing fixture was approved or used.

## Limits and production evidence still required

- The previous 30-fixture execution correctly deferred concurrency two for low memory. This final verification ran only one short-fixture, two-job smoke check under continuous system-memory monitoring; it is not a capacity limit or throughput result.
- `/proc` sampling can miss exited processes and short memory peaks. Chromium CPU is a lower bound. No numeric cgroup memory cap was exposed. Node module import/startup CPU and sampled descendants use different intervals, so the whole-worker CPU sum is omitted.
- The worker mocks upstream `fetch` and does not execute the API route. It excludes live network latency/retries, response transfer, request cancellation through the full route, post-response analytics/stats, and provider-billed CPU. Chromium requests are not independently counted.
- The UI sends an `AbortController` signal on its API request; the route passes its request signal into upstream fetching. `generatePdf()` receives a deadline but no request-abort signal, so cancellation during Chromium rendering and client-disconnect cleanup are unmeasured and not shown to propagate to Chromium.
- Resource cleanup after real browser-stage timeout is unmeasured. The normal worker closes its browser; the harness timeout kills the worker's process group. After both verification runs, no Puppeteer Chromium process or temporary Chrome profile remained (the visible Chrome crashpad process belongs to VS Code).
- Frontend JavaScript transfer and browser network usage were not measured. No local Redis/PostgreSQL was configured or accessed, so Redis operations and database query counts remain unavailable. Live upstream behavior, unique-versus-repeated production conversation mix, and automated traffic classification were not measured.
- No authorized Vercel usage export/dashboard was available. Production function invocations, active CPU, memory allocation, cold starts, transfer, failures, provider costs, and database/Redis usage require approved production metrics. No production load test was performed.
- Lint is blocked by a pre-existing missing ESLint configuration: the existing `next lint` command prompts for setup. No lint framework/configuration or production dependency was added.
- No real-device measurements or real public-share corpus were used.

## Changed files and commands

Created during Phase 0:

- `apps/web/benchmarks/fixtures.json` — 30 sanitized synthetic regression fixtures.
- `apps/web/scripts/benchmark-baseline.py` — opt-in offline runner and process sampler.
- `apps/web/scripts/benchmark-worker.ts` — worker calling the existing parser and PDF renderer.
- `docs/benchmarks/phase-0-numerical-baseline.json` — compact selected numerical results, not a source backup.

Modified:

- `apps/web/package.json` — added only the `benchmark:baseline` script; no dependency or lockfile change.
- `apps/web/scripts/benchmark-baseline.py` — removed the invalid whole-worker CPU sum and require successful rasterization for a PDF validation pass.
- `docs/benchmarks/PHASE_0_BASELINE.md` — final methodology, measurements, limitations, and acceptance.

Deleted: no tracked files. The task-generated untracked Python bytecode cache was removed. No production application code, infrastructure, dependency, lockfile, backup, or generated PDF/image was added or changed.

Commands executed during setup and validation included:

```sh
npm ci
npm --workspace=@repo/db run db:generate
npm --workspace=web test
tsx --test apps/web/app/api/stats/route.test.ts packages/db/index.test.ts
tsc --noEmit --incremental false
npm run build -- --concurrency=1
npm run lint
npm --workspace=web run dev
npm --workspace=web run benchmark:baseline -- --runs 1 --concurrency 1
python3 apps/web/scripts/benchmark-baseline.py --fixture mixed-formatting --runs 3 --concurrency 1
python3 apps/web/scripts/benchmark-baseline.py --fixture plain-text-short --runs 1 --concurrency 2
```

The concurrency-two command must only be run with effective memory headroom of at least 1.5 GiB and continuous monitoring; the runner's built-in check is only before each worker. The lint command remains blocked by the missing ESLint configuration and interactive Next.js prompt. No commit, push, deployment, production load, production-service modification, or destructive cleanup was performed.

## Acceptance criteria

| Criterion | Status | Evidence / remaining limit |
| --- | --- | --- |
| User-local runtime, lockfile dependency restore, local startup, tests, typecheck, and build | PASS | Previously verified; no system package changes. User-local PATH is documented above. |
| Offline harness uses production parse/render functions and synthetic fixtures | PASS | Worker calls `parseChatHtmlDetailed()` and `generatePdf()`; upstream fetch is mocked. |
| Cold process/browser versus warm browser distinction | PASS | Fresh worker launches cold browser; warm call reuses it. |
| CPU attribution, stage-specific CPU, and whole-workload accounting | PARTIAL | Node phase CPU and sampled Chromium phase lower bounds are retained; no standalone Chrome stage CPU or compatible whole-workload sum. |
| Sampled memory and process cleanup | PARTIAL | PSS and normal cleanup are sampled; short-lived peak/process and real timeout cleanup remain unverified. No benchmark Chromium/profile remained after runs. |
| Controlled concurrency two | PASS | One short-fixture, two-job smoke run completed with monitored headroom; no broad capacity conclusion. |
| PDF correctness/fidelity | PARTIAL | Marker/order/raster checks and visual inspection exist; ninth-page pagination inefficiency and bidi extraction limitation remain. |
| Full request cancellation, Chromium timeout recovery, and post-response work | DEFERRED | No end-to-end route/client-disconnect or browser-stage timeout measurement. |
| Frontend JS/network, live upstream, Redis/PostgreSQL counts, traffic mix/classification | DEFERRED | Not measured locally or in production. |
| Vercel usage/cost and production savings | DEFERRED | Requires authorized production metrics; no cost-saving claim is made. |
| Lint | DEFERRED | Pre-existing missing ESLint configuration and interactive Next.js prompt; no new lint framework added. |
| Repository hygiene / no production behavior or infrastructure changes | PASS | No unrelated application changes, credentials, dependency/lockfile changes, production writes, commit, or deployment. |

### Phase 1 readiness

1. **Evidence that blocks only affected work:** if Phase 1 changes request cancellation, Chromium timeout/recovery, concurrency limits, or cleanup guarantees, first add a focused local route/browser lifecycle test. No such behavior was measured end-to-end.
2. **Evidence that does not block low-risk Phase 1 work, but blocks later architecture/financial decisions:** production traffic distribution, Vercel billed/runtime metrics, real upstream behavior, Redis/PostgreSQL operation counts, real conversation uniqueness/repetition, and automated traffic classification. Do not claim production savings without this evidence.
3. **Safe future measurements:** local mocked cancellation/timeout tests, browser request interception, frontend bundle/network measurement, and isolated disposable Redis/PostgreSQL query counting can be added in later phases without production writes or load.

**Recommendation:** the reproducible local baseline and preserved fixtures are sufficient to begin low-risk, reversible Phase 1 work with targeted regression checks. They do not support production cost claims or irreversible architecture/concurrency decisions. Phase 1 implementation was not started here.

**Phase 0 outcome:** local offline baseline and a small bounded concurrency smoke result are retained; broader production, cancellation, and fidelity evidence remains explicitly deferred.
