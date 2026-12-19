# GPTtoPDF 2.0 — Phase 6: Server Renderer Portability, Security and Resource Isolation

## 1. Project context

Project: GPTtoPDF
Repository: PrafulCodes/GPT-to-PDF
Website: https://gpttopdf.site

Phases 0–5 have been implemented or investigated and conditionally accepted for continued local development.

Phase 5 evaluated 24 distinct fixtures across 30 comparative runs using:

- Browser-native printing.
- PDFMake 0.3.16.
- Existing server-side Chromium.

The approved engineering decision is Outcome D:

**Retain server-side Chromium as the primary production PDF renderer.**

PDFMake and browser-native printing have been rejected as replacements for the existing automatic PDF download workflow.

Do not reopen the PDF engine selection investigation without new evidence and separate approval.

Production deployment remains unapproved.

## 2. Authoritative documentation

Read the existing files:

- `docs/benchmarks/PHASE_0_BASELINE.md`
- `docs/benchmarks/phase-0-numerical-baseline.json`
- `docs/benchmarks/PHASE_1_OPTIMIZATION.md`
- `docs/benchmarks/PHASE_2_CANONICAL_DOCUMENT.md`
- `docs/benchmarks/PHASE_3_RETRIEVAL_API.md`
- `docs/benchmarks/PHASE_4_CLIENT_PROCESSING.md`
- `docs/benchmarks/PHASE_5_PDF_ENGINE_EVALUATION.md`
- `docs/benchmarks/phase-5-engine-comparison.json`
- `docs/phases/PHASE_5_MANDATE.md`

Read the Engineering Master Plan if available.

This mandate is self-contained. Do not recover outdated instructions from previous conversation attachments.

Save this mandate as:

`docs/phases/PHASE_6_MANDATE.md`

## 3. Primary objectives

Improve the existing Chromium renderer so that it becomes:

1. Computationally efficient.
2. Resource-bounded.
3. Secure against untrusted document content.
4. Predictable under concurrent workloads.
5. Reliably cancellable.
6. Portable across conventional Linux and container environments.
7. Independent of unnecessary hosting-provider-specific assumptions.

Preserve the existing PDF generation functionality and fidelity.

Do not introduce another rendering engine.

## 4. Mandatory restrictions

Do not:

- Replace Chromium or Puppeteer.
- Reinstall rejected PDFMake dependencies.
- Introduce another PDF engine.
- Implement browser-native printing as a production workflow.
- Implement client PDF generation.
- Implement image downloading, proxying or compression.
- Implement persistent conversation or PDF caching.
- Introduce additional export formats.
- Introduce a distributed job queue.
- Introduce a new backend framework.
- Purchase infrastructure.
- Migrate production hosting.
- Redesign the website.
- Increase production concurrency without evidence.
- Disable browser security mechanisms merely to make tests pass.
- Modify historical benchmark measurements.
- Change historical fixture expectations to hide regressions.
- Perform production load testing.
- Commit, push or deploy.

Avoid unnecessary backups, duplicate implementations, `.bak` files, `.old` files and copied source trees.

Use Git history for version control.

Preserve unrelated worktree changes.

## 5. Development environment

Reuse the existing development toolchain:

```bash
export PATH="$HOME/.local/share/gptpdf-phase0/npm-10.8.2/bin:$HOME/.local/share/gptpdf-phase0/node-v22.12.0-linux-x64/bin:$PATH"

node --version
npm --version
```

Expected controlled benchmark environment:

- Fedora Linux.
- AMD Ryzen 5 7520U.
- Four CPU cores and eight threads.
- Approximately 8 GB installed RAM.
- Node.js 22.12.0.
- npm 10.8.2.
- Existing Chrome for Testing installation.
- Existing npm workspace dependencies.
- Python 3.
- Existing PDF inspection utilities.

Phase 5 follow-up checks reportedly used another Node version. Use the pinned environment for comparable historical measurements and explicitly record any unavoidable version difference.

Inspect effective system and cgroup memory headroom before expensive workloads.

Do not lower existing benchmark safety thresholds.

## 6. Stage A — Mandatory Phase 5 corrective gate

Complete these targeted corrections before introducing new renderer architecture.

### A1. Deterministic DNS tests

The Phase 5 report records two failing tests in `fetch-chat.test.ts`:

- `follows safe redirects`
- `does not start a retry after the overall deadline`

Inspect the actual failures.

Determine whether they are caused by real DNS access, timeout accounting, test design or an implementation defect.

Use deterministic test doubles or an injectable DNS resolver at the appropriate internal boundary.

Test public, private, reserved and failed DNS-resolution outcomes without contacting external infrastructure.

Do not remove DNS validation or weaken production security merely to make tests pass.

Do not introduce production-accessible mocking switches.

Restore a reliable full offline test suite.

### A2. Lockfile integrity

The offline PDFMake uninstall reportedly removed optional platform-specific Next.js SWC lockfile entries.

Inspect:

- Current `package-lock.json`.
- Package manifests.
- Pre-Phase 5 Git state where available.
- Optional dependency entries.
- Supported platform metadata.

Restore unintentionally removed entries using a verified reference or the appropriate package-manager workflow.

Do not broadly upgrade dependencies.

Do not blindly restore the entire lockfile if it contains legitimate unrelated changes.

Confirm PDFMake and its exclusively introduced dependencies remain removed.

### A3. Build metadata

Inspect incidental modifications to `apps/web/tsconfig.tsbuildinfo`.

Remove only build-generated changes attributable to the current development work.

Preserve unrelated tracked changes.

### A4. Phase 5 reporting corrections

Correct the weighted scores in the existing Phase 5 report:

- Native printing: 2.75/5.
- PDFMake: 1.65/5.
- Server Chromium: 4.75/5.

Preserve the underlying criterion ratings and measurements.

Use consistent decimal MB and binary MiB units.

Correct any statement implying that browser-side native mathematical rendering was validated when the HTML was actually prepared in Node.js.

Distinguish PDF byte generation from confirmed file-download completion.

Verify whether the deleted `phase5-engine-evaluation.ts` is actually recoverable through Git history.

If it is not recoverable, document that limitation. Do not invent reproducibility evidence or rebuild the entire rejected experiment unnecessarily.

Retain the existing numerical comparison artifact.

### A5. Preliminary acceptance

Do not proceed with new rendering changes while an unexplained application regression remains.

Record genuinely unavailable environmental evidence separately from failed deterministic tests.

## 7. Stage B — Renderer security boundary

Phase 5 discovered that manually constructed unsanitized canonical documents passed directly to `buildHtml()` could emit unauthorized image requests and unsafe JavaScript hyperlinks.

Treat this as a renderer-boundary security issue.

Inspect:

- `generate-pdf.ts`
- `math-renderer.ts`
- `markdown-processing.ts`
- `canonical-document.ts`
- `chatgpt-source-adapter.ts`
- Existing sanitization utilities.
- Chromium launch configuration.
- Browser page initialization.
- PDF HTML templates.

Verify actual paths.

Do not rely exclusively on the source adapter for security.

Implement appropriate renderer-side content controls covering:

- Raw executable HTML.
- Scripts.
- Event handlers.
- Unsafe URL schemes.
- Encoded unsafe links.
- Untrusted image references.
- Embedded SVG.
- Malicious mathematical commands.
- Unauthorized network-resource references.

Preserve legitimate HTML examples inside code blocks.

Preserve trusted internally generated KaTeX and MathJax markup.

Do not use simplistic global regular-expression stripping that destroys valid code or mathematical content.

Prefer existing parser-level policies, structured transformations and necessary output validation.

Keep canonical document validation distinct from renderable-content security.

A structurally valid document is not automatically safe to render.

## 8. Stage C — Chromium network isolation

The text-only rendering path should not require arbitrary external browser network access.

Inventory every required resource used during PDF generation:

- Fonts.
- Stylesheets.
- Mathematical rendering assets.
- Branding images.
- Footer assets.
- Embedded SVG.
- Other required document resources.

Determine which resources are already embedded or locally available.

Establish a restrictive browser network policy.

Block unauthorized HTTP(S), WebSocket and other network requests where applicable.

Prevent access to local filesystem resources, private network destinations and unrelated browser targets.

Preserve intentionally permitted embedded resources.

Avoid blocking legitimate clickable PDF hyperlinks merely because the renderer itself must not navigate to those destinations.

Test actual browser behavior with safe synthetic hostile inputs.

Do not merely inspect generated HTML strings.

Verify that unauthorized resources are not retrieved, including when malicious Markdown reaches the renderer directly.

Ensure interception and policy enforcement are installed before untrusted document content is loaded.

Do not assume request interception alone constitutes complete operating-system network isolation.

Where practical, establish container-level egress restrictions for rendering processes.

Keep upstream conversation retrieval separate from the restricted browser network surface.

Do not implement an image proxy during this phase.

## 9. Stage D — Existing renderer lifecycle inventory

Trace the complete current production rendering path:

```text
Validated canonical document
    -> Markdown processing
    -> Mathematical rendering
    -> HTML preparation
    -> Browser acquisition
    -> Page/context creation
    -> Page content loading
    -> Font readiness
    -> PDF printing
    -> Resource cleanup
    -> Response delivery
```

For every stage, identify:

- Current implementation.
- Input and output representations.
- Resource ownership.
- CPU and memory characteristics.
- Cancellation behavior.
- Timeout behavior.
- Failure modes.
- Shared versus request-owned state.

Inspect the actual browser promise and prewarming implementation.

Establish whether browser initialization is duplicated under concurrent requests.

Determine whether failed browser initialization can leave stale shared state.

Determine whether disconnected or crashed browsers are safely replaced.

Identify request-owned resources that can remain alive after cancellation.

Do not redesign the complete renderer merely to introduce cleaner naming.

## 10. Stage E — Controlled warm-browser lifecycle

Implement or improve one authoritative browser lifecycle manager using existing Puppeteer capabilities.

Prefer:

- Lazy browser initialization.
- Single-flight shared initialization.
- Safe reuse of a healthy warm browser.
- Request-owned isolated browser contexts and pages.
- Bounded simultaneous rendering.
- Reliable cleanup.
- Controlled recovery after browser failure.

Verify that contexts provide the expected separation of:

- Cookies.
- Local storage.
- Session storage.
- Page state.
- Document content.
- Request-specific resource policies.

Do not share mutable request-specific document state across jobs.

Compare disposable context overhead against the existing page-only lifecycle.

Use the simplest isolation model that meets actual security requirements.

Do not create a browser process for every PDF unless measurements demonstrate that reuse is unsafe or impractical.

Do not introduce an unbounded browser pool.

Do not introduce permanent background keepalive mechanisms for serverless environments.

Browser reuse may only be assumed within the lifetime of an actual warm process.

## 11. Stage F — Browser launch configuration

Inspect the existing local and deployment-specific browser launch paths.

Identify all launch arguments and their purposes.

Pay particular attention to:

- Browser sandboxing.
- Process isolation.
- Filesystem permissions.
- Temporary directories.
- Shared memory.
- Network access.
- Browser executable selection.
- Platform-specific flags.

Remove unnecessary or obsolete launch flags only after verification.

Do not indiscriminately apply lists of Chromium performance flags found online.

Do not disable web security, site isolation or sandboxing to obtain a benchmark improvement.

Where an environment cannot support the normal Chromium sandbox, explicitly document the limitation and determine whether adequate independent process isolation exists.

Do not silently accept insecure container execution as production-ready.

Preserve the current deployment compatibility path until a verified replacement is approved.

## 12. Stage G — Portable browser and font configuration

Separate browser executable discovery and provider-specific configuration from the core rendering logic.

Support an explicit, validated browser executable configuration where appropriate.

Avoid hardcoding provider-specific filesystem paths into document rendering.

Pin a verified compatible Chromium and Puppeteer combination for reproducible conventional Linux or container execution.

Inspect the existing Sparticuz Chromium runtime mechanism.

Determine whether any cold-start path downloads browser binaries at runtime.

Prepare a portable deployment path in which Chromium and required fonts are available before the rendering process starts.

Do not download executable browser binaries during ordinary PDF requests in the portable path.

Preserve the existing Vercel compatibility adapter where genuinely required.

Do not maintain duplicate complete renderers.

Document:

- Browser version.
- Puppeteer version.
- Font versions and coverage.
- Required system libraries.
- Executable discovery rules.
- Startup validation.
- Platform constraints.
- Licensing considerations.

Reuse existing fonts and assets where possible.

Do not introduce unnecessary large font bundles.

## 13. Stage H — Portable container packaging

Prepare a minimal reproducible OCI-compatible development or deployment configuration for the existing renderer/application where justified.

Reuse the existing application architecture.

Do not extract a separate network microservice merely to introduce container packaging.

The portable container should:

- Use a pinned, compatible runtime.
- Include the required Chromium executable.
- Include required fonts and system libraries.
- Run with appropriately restricted privileges.
- Use bounded temporary storage.
- Support controlled startup and shutdown.
- Avoid unnecessary build-time artifacts in the runtime image.
- Avoid embedding secrets.

Prefer a multi-stage build where useful.

Inspect existing Dockerfile or container configurations before creating new ones.

Do not duplicate an existing valid configuration.

Use the existing local Podman environment if available and suitable.

Do not install another container engine unnecessarily.

Before pulling substantial container images, confirm available storage and memory.

If container execution is unavailable, document the exact blocker and distinguish configuration validation from an actual successful container smoke test.

Do not deploy the container to a cloud provider.

## 14. Stage I — Resource budgets

Establish explicit limits for the rendering path.

Inspect current limits before changing them.

Evaluate:

- Canonical document size.
- Total message and block count.
- Mathematical expression complexity.
- Generated HTML bytes.
- Rendering elapsed time.
- PDF output bytes.
- Concurrent rendering jobs.
- Pending acquisition requests.
- Browser process memory.
- Request-owned temporary resources.

The existing API deadline must remain bounded across retrieval, rendering and response preparation.

Do not reset the overall deadline at each processing stage.

Apply cheap rejection checks before expensive allocations where practical.

Do not silently truncate documents.

A resource-limit rejection must produce a predictable structured error.

Do not introduce arbitrary low limits that unexpectedly reject previously supported conversations.

Record compatibility implications for every new limit.

Treat browser and process memory monitoring as observational unless a real enforced operating-system or container limit exists.

## 15. Stage J — Concurrency and backpressure

Distinguish retrieval capacity from rendering capacity.

The current retrieval concurrency of 10 remains unvalidated for production.

Do not increase it.

Investigate renderer concurrency experimentally using the existing benchmark environment.

Start at concurrency one.

Test concurrency two only when sufficient effective memory is available.

Test concurrency three only if justified by earlier measurements and safe memory headroom.

Do not lower memory safeguards to complete a concurrency experiment.

Measure:

- Throughput.
- Per-job latency.
- Aggregate CPU.
- Process-tree memory.
- Queue or acquisition waiting.
- Failure rate.
- Cancellation behavior.
- Cleanup completion.

Prefer bounded immediate rejection or an explicitly bounded short waiting mechanism.

Preserve existing public busy-response behavior unless an intentional change is approved.

Do not introduce Redis-backed distributed job queues during this phase.

Preserve existing distributed abuse controls.

Document the limitations of process-local resource accounting.

A warm-browser concurrency smoke test is not proof of production capacity.

## 16. Stage K — Cancellation and failure recovery

Verify and improve cancellation throughout rendering.

Test cancellation:

- Before browser initialization.
- During shared browser initialization.
- Before context acquisition.
- During context or page creation.
- During HTML preparation.
- During page loading.
- During font readiness.
- During PDF printing.
- During response preparation.

Handle late-created resources safely.

Ensure:

- Request-owned pages and contexts are closed.
- Shared browser state is not destroyed unnecessarily.
- Another active request continues unaffected.
- Slots are released exactly once.
- Slots are not released while abandoned expensive work remains active.
- Pending timers and listeners are cleared.
- Cancelled operations do not begin additional expensive stages.

Test browser crashes, disconnects and initialization failures.

Verify that a subsequent legitimate request can recover.

Do not assume Promise.race cancels underlying Chromium work.

Do not claim synchronous Markdown or mathematics processing is immediately interruptible.

Use bounded cleanup and clearly document any unavoidable escalation behavior.

Do not create infinite retry loops.

## 17. Stage L — HTML and mathematical rendering efficiency

Inspect the current rendering preparation pipeline.

Investigate confirmed unnecessary work involving:

- Repeated Markdown parsing.
- Repeated code-fence protection.
- Repeated LaTeX normalization.
- Repeated HTML parsing.
- Duplicate font embedding.
- Repeated CSS generation.
- Repeated mathematical engine initialization.
- Unnecessary string copying.
- Large temporary document representations.

Phase 5 identified related code-fence protection helpers in several modules.

Determine whether their semantics are actually identical before consolidating them.

Do not combine security-sensitive or context-specific implementations merely because they look similar.

Reuse immutable resources safely where appropriate.

Avoid unnecessary mathematical initialization for documents without mathematical content.

Preserve existing KaTeX behavior and required MathJax fallbacks.

Do not replace correctly typeset equations with plain source.

Do not degrade typography, pagination or Unicode coverage to obtain smaller output.

Do not implement persistent document or PDF caching.

## 18. Stage M — PDF output efficiency

Inspect current PDF byte handling.

Determine whether unnecessary copies exist between:

- Puppeteer output.
- Node Buffer.
- Uint8Array.
- HTTP response.
- Browser download Blob.

Investigate existing Puppeteer streaming capabilities where compatible.

Do not claim streaming reduces Chromium's internal rendering memory without evidence.

If streaming is introduced, verify:

- Correct resource ownership until delivery finishes.
- Output size enforcement.
- Client cancellation.
- Partial response failure behavior.
- Existing filenames and download headers.
- No premature browser page closure.

Do not sacrifice predictable error handling or PDF validity merely to reduce a buffer allocation.

Implement only demonstrated improvements.

## 19. Stage N — Resource benchmarking

Reuse the existing historical benchmark infrastructure.

Measure equivalent workloads across the relevant pre-change and post-change renderer paths.

Include:

- Short text.
- Mixed formatting.
- MathJax-heavy content.
- Long conversations.
- Tables.
- RTL and CJK.
- Cancellation and failure cases.

Measure:

- Browser initialization elapsed time.
- Warm-browser acquisition time.
- Context and page creation cost.
- Extraction CPU and elapsed time where relevant.
- HTML preparation CPU and elapsed time.
- Page loading time.
- Font readiness time.
- PDF printing time.
- Cleanup time.
- Node CPU.
- Chromium CPU.
- Peak process-tree PSS.
- PDF bytes.
- Throughput under safe concurrent workloads.

Use compatible measurement boundaries.

The earlier Phase 0 value of 2.293 CPU seconds per worker was withdrawn and must not be reused.

Sampled Chromium CPU is a lower bound when short-lived subprocesses may be missed.

Do not add independently measured CPU values with incompatible execution intervals.

Where safe and available, use an isolated cgroup or equivalent complete process accounting for workload CPU and memory.

Do not require elevated privileges solely to produce an unnecessary metric.

Record the runtime versions, sample counts, fixture sizes, system memory headroom and benchmark limitations.

Do not claim production billing savings from local measurements.

## 20. Stage O — Security, lifecycle and portability tests

Add focused tests for:

- Unsafe canonical Markdown.
- Unsafe hyperlinks.
- Unauthorized image requests.
- Browser network restrictions.
- Correct preservation of code examples.
- Safe mathematical rendering.
- Single-flight browser initialization.
- Browser initialization failure.
- Isolated contexts.
- Concurrent request separation.
- Cancellation during resource creation.
- Late resource cleanup.
- Rendering timeout.
- Browser crash recovery.
- Exactly-once resource release.
- Resource-limit rejection.
- Bounded pending requests.
- Browser executable configuration.
- Missing browser executable behavior.
- Container startup where available.
- Portable font and Unicode rendering.

Use isolated synthetic input.

Do not conduct production security testing or load testing.

Do not weaken assertions simply to obtain passing results.

## 21. Stage P — Mandatory PDF regression verification

Because Phase 6 changes the existing renderer, execute the complete historical 30-fixture corpus.

Use the pinned environment and concurrency one.

Controlled comparison:

```bash
python3 apps/web/scripts/benchmark-baseline.py \
  --fixture mixed-formatting \
  --runs 3 \
  --concurrency 1
```

Full corpus:

```bash
npm --workspace=web run benchmark:baseline -- \
  --runs 1 \
  --concurrency 1
```

Adapt arguments only if required by the actual current runner.

Preserve historical fixture expectations.

Verify:

- Cold and warm PDF generation.
- Text completeness.
- Message ordering.
- Marker occurrences.
- Mathematical formatting.
- Code formatting.
- Tables.
- Selectable text.
- Unicode.
- RTL and CJK.
- Page counts.
- Rasterization.
- No new clipping or overflow.
- Existing filenames and response behavior.

Inspect representative PDFs visually.

Do not treat marker checks alone as complete fidelity verification.

Preserve the known historical pagination inefficiency and bidi extraction limitations unless a specific Phase 6 change requires correcting a regression.

## 22. Stage Q — Cleanup

Inspect all created, modified, deleted and untracked files.

Remove genuinely obsolete:

- Browser initialization wrappers.
- Redundant launch configuration.
- Duplicate processing functions.
- Unused imports and exports.
- Unused dependencies.
- Superseded configuration.
- Temporary benchmark files.
- Temporary PDFs and raster images.

Verify all references before deletion.

Keep one authoritative server rendering implementation.

Keep necessary environment-specific browser configuration where justified.

Preserve historical measurements and numerical comparison results.

Do not remove unrelated caches, dependencies, credentials or user files.

Do not retain obsolete implementations as backups.

## 23. Stage R — Final application validation

Execute the applicable existing commands:

```bash
npm --workspace=web test

./node_modules/.bin/tsx --test packages/analytics/index.test.ts

./node_modules/.bin/tsc --noEmit -p apps/web/tsconfig.json

npm run build -- --concurrency=1

git diff --check
```

Verify commands against current manifests.

Additionally execute:

- Deterministic DNS tests.
- Renderer security tests.
- Browser lifecycle tests.
- Cancellation tests.
- Controlled performance benchmarks.
- Complete historical PDF regression corpus.
- Portable execution smoke test.
- Container smoke test where available.
- Local application HTTP verification.

Verify that local test traffic cannot accidentally redirect to or contact the production website.

The existing ESLint configuration blocker may remain deferred.

Do not introduce an unrelated lint migration.

## 24. Required report

Create:

`docs/benchmarks/PHASE_6_SERVER_RENDERER.md`

Maintain one authoritative Phase 6 report.

Include:

### A. Executive summary

Explain the implemented renderer improvements and verified benefits.

### B. Phase 5 corrective gate

Report DNS-test corrections, lockfile integrity, report corrections and reproducibility limitations.

### C. Renderer architecture

Explain browser lifecycle, context ownership, request flow, resource boundaries and provider-specific configuration.

### D. Security verification

Report canonical input security, browser network policy, sandbox behavior and actual hostile-input test outcomes.

### E. Portability

Document runtime versions, browser configuration, fonts, container packaging and actual execution results.

### F. Resource budgets

List exact limits, enforcement points, rationale and failure behavior.

### G. Concurrency evaluation

Provide measured results for each safely tested concurrency level.

Explain the recommended experimental limit.

Do not modify production concurrency solely because a local smoke test passed.

### H. Performance comparison

| Metric | Before | After | Difference | Measurement limitations |
|---|---|---|---|---|

Include CPU, memory, browser initialization, page rendering, printing, cleanup and output size.

### I. Cancellation and recovery

Report actual cancellation, resource cleanup and browser recovery results.

### J. Regression results

Report all tests, build outcomes, complete PDF corpus results and visual inspection findings.

### K. Repository changes

List exact repository-relative paths of every created, modified and deleted file.

Identify removed components and added or removed dependencies.

### L. Remaining blockers

Separate functional, security, performance, portability and production deployment blockers.

Preserve unresolved earlier issues, including:

- Complete upstream connection-level SSRF protection.
- Retrieval concurrency capacity verification.
- External DailyStatistic consumer compatibility.
- Real production HTTP disconnect behavior.
- Production infrastructure measurements.
- Real-device performance.
- Real upstream image accessibility.
- Existing lint configuration.

### M. Phase 7 readiness

Determine whether the rendering architecture is sufficiently stable for the later image-access feasibility investigation.

Do not implement Phase 7.

## 25. Acceptance criteria

Classify each criterion as PASS, FAIL, PARTIAL, DEFERRED or NOT APPLICABLE with evidence.

- [ ] Phase 5 corrective gate completed.
- [ ] Offline application tests are deterministic.
- [ ] Lockfile integrity is preserved.
- [ ] Renderer-side security is enforced.
- [ ] Unauthorized browser network requests are blocked.
- [ ] Required rendering assets remain available.
- [ ] Browser initialization is bounded and safely shared.
- [ ] Rendering jobs have verified resource isolation.
- [ ] Browser failure recovery is reliable.
- [ ] Cancellation does not abandon expensive work.
- [ ] Request-owned resources are cleaned up.
- [ ] Concurrency slots are released exactly once.
- [ ] Rendering capacity and backpressure are bounded.
- [ ] Resource limits are explicit.
- [ ] Portable browser configuration exists.
- [ ] Compatible browser and font versions are documented.
- [ ] Portable execution is tested.
- [ ] Container execution is verified or its limitation documented.
- [ ] Portable rendering does not download browser binaries during requests.
- [ ] Existing deployment compatibility remains intact.
- [ ] Confirmed redundant work has been removed.
- [ ] Controlled resource measurements are recorded.
- [ ] All 30 historical PDF regression fixtures pass.
- [ ] No new known fidelity regression exists.
- [ ] Relevant application tests pass.
- [ ] TypeScript verification passes.
- [ ] Production build passes.
- [ ] Historical measurements remain unchanged.
- [ ] No unnecessary backup implementations remain.
- [ ] Final Git diff is reviewed.
- [ ] Remaining blockers are explicitly documented.
- [ ] No unauthorized production changes occur.

Do not mark Phase 6 complete if critical renderer security, resource ownership or fidelity issues remain.

## 26. Final execution instructions

Begin with the Phase 5 corrective gate.

Secure the renderer trust boundary.

Inspect and improve browser lifecycle management.

Establish bounded rendering and reliable resource isolation.

Prepare portable execution.

Measure actual performance and resource consumption.

Preserve existing PDF fidelity and user experience.

Remove unnecessary complexity after validation.

Complete the final report and acceptance matrix.

Provide the actual measurements, test counts, architecture changes, exact changed files and remaining blockers directly in your final response.

Do not begin Phase 7.

Do not commit, push or deploy.

Our revised engineering philosophy is:

**Fidelity-first. Resource-bounded. Server-rendered where necessary. Client-assisted where beneficial. Provider-independent. Privacy-conscious. Evidence-driven.**

The objective is to make the existing renderer secure, efficient, predictable and portable without maintaining unnecessary parallel rendering engines.
