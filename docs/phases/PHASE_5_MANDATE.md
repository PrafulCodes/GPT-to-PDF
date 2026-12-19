# GPTtoPDF 2.0 — Phase 5: Client-Side PDF Engine Investigation and Engineering Decision

## 1. Project context
Project: GPTtoPDF
Repository: PrafulCodes/GPT-to-PDF
Website: [https://gpttopdf.site](https://gpttopdf.site)

Our objective is to build a client-first, server-assisted, resource-efficient and provider-independent PDF conversion platform.

### Completed phases

- Phase 0: Reproducible performance baseline and 30-fixture regression corpus.
- Phase 1: Computational waste elimination, request lifecycle improvements and cancellation.
- Phase 2: CanonicalDocument v1 and independent ChatGPT source adapter.
- Phase 3: Lightweight `/api/conversation` retrieval endpoint without Chromium initialization.
- Phase 4: Experimental browser document preparation, bounded client retrieval and actual Web Worker execution.
Latest Phase 4 results:

- Web tests: 88/88 passed.
- Analytics tests: 2/2 passed.
- Worker runtime smoke tests: 3/3 passed.
- Main-thread comparison smoke tests: 3/3 passed.
- Controlled PDF regression: 3/3 passed.
- TypeScript verification: passed.
- Production build: passed.
- Worker bundle: 9517 bytes.
- Reported homepage first load: 118 kB.
- Experimental route first load: 104 kB.
Phase 4 has been conditionally accepted as an experimental foundation.

Actual client-side PDF generation has not yet been implemented or validated.

Production deployment remains unapproved.

## 2. Required documentation
Read:

- `docs/benchmarks/PHASE_0_BASELINE.md`
- `docs/benchmarks/phase-0-numerical-baseline.json`
- `docs/benchmarks/PHASE_1_OPTIMIZATION.md`
- `docs/benchmarks/PHASE_2_CANONICAL_DOCUMENT.md`
- `docs/benchmarks/PHASE_3_RETRIEVAL_API.md`
- `docs/benchmarks/PHASE_4_CLIENT_PROCESSING.md`
- `docs/phases/PHASE_4_MANDATE.md`
- `apps/web/benchmarks/fixtures.json`
Read the Engineering Master Plan if available.

This mandate is self-contained. Do not stop because previous conversation attachments are unavailable.

Save this mandate permanently as:

`docs/phases/PHASE_5_MANDATE.md`

Preserve existing Phase 0–4 implementation work and historical measurements.

## 3. Primary objective
Investigate, prototype, benchmark and compare three PDF generation approaches:

1. Browser-native printing.
2. One carefully selected established client-side PDF generation library.
3. The existing server-side Chromium renderer.
Determine whether either client-side approach can satisfy GPTtoPDF's requirements for fidelity, performance, accessibility, security and maintainability.

Select a preferred approach only when supported by evidence.

It is acceptable to conclude that neither client-side approach is sufficiently mature or reliable.

Do not force a client-first architectural decision when the evidence does not support it.

## 4. Scope restrictions
Phase 5 is an engineering investigation and decision phase.

Do not:

- Replace the default production PDF generation workflow.
- Implement production hybrid routing.
- Automatically enable client-side PDF generation for existing users.
- Implement automatic production fallback.
- Migrate hosting.
- Introduce another backend framework.
- Introduce new infrastructure.
- Implement image downloading, image proxying or compression.
- Implement persistent document or PDF caching.
- Implement additional export formats.
- Build a custom PDF engine.
- Implement a custom browser layout engine.
- Introduce WebAssembly without separate justification.
- Install numerous competing PDF libraries.
- Modify historical benchmark measurements.
- Weaken security or fidelity requirements.
- Create backup files or duplicate source directories.
- Commit, push or deploy.
Temporary experimental implementations are allowed only where necessary for this investigation.

Remove rejected experimental implementations and their unused dependencies after documenting the results.

Keep the existing Chromium renderer because it remains an active product feature and potential fallback.

## 5. Development environment
Reuse the existing Fedora environment and installed dependencies.

Use:

```
export PATH="$HOME/.local/share/gptpdf-phase0/npm-10.8.2/bin:$HOME/.local/share/gptpdf-phase0/node-v22.12.0-linux-x64/bin:$PATH"

node --version
npm --version
```
Expected environment:

- Node.js 22.12.0.
- npm 10.8.2.
- AMD Ryzen 5 7520U.
- Four CPU cores and eight threads.
- Approximately 8 GB installed RAM.
- Existing Puppeteer browser installation.
- Existing PDF inspection utilities.
Do not reinstall the toolchain or download unnecessary browser binaries.

Use bounded execution and respect existing memory safety thresholds.

## 6. Stage A — Targeted Phase 4 verification
Before evaluating PDF engines, inspect the actual client-processing implementation.

Relevant files reportedly include:

- `client-document-processing.ts`
- `client-conversation-retrieval.ts`
- `client-processing-worker.ts`
- `client-processing.worker.ts`
- `client-processing-manager.ts`
- `client-processing/page.tsx`
- `HeroInputCard.tsx`
- `markdown-processing.ts`
- `math-renderer.ts`
- `generate-pdf.ts`
Verify actual repository-relative paths.

### A1. Processing ownership
Determine which existing operations are genuinely shared between the server and client.

Do not confuse mathematical expression discovery with mathematical rendering.

Do not confuse Markdown normalization with complete Markdown-to-renderable-document conversion.

Identify any duplicated processing logic introduced during Phase 4.

Reuse existing portable functions wherever appropriate.

### A2. Experimental frontend consolidation
Review the experimental homepage preparation mode and dedicated `/client-processing` route.

If they duplicate functionality, retain one isolated experiment and remove the redundant integration after validating references.

Preserve the ordinary homepage PDF export workflow.

Ensure experimental code does not become part of the normal initial page-processing workload.

The experimental route must not become a publicly enabled production feature without approval.

### A3. Missing browser measurements
Collect focused measurements of:

- Cold Worker initialization.
- Warm Worker reuse where applicable.
- Structured-clone or transfer overhead.
- Processing elapsed time.
- Main-thread responsiveness.
- Cancellation latency.
- Repeated-job cleanup.
Use representative short and larger documents.

Do not repeat the entire Phase 4 investigation.

### A4. Actual retrieval integration
Where practical, verify one successful local HTTP retrieval through the actual `/api/conversation` route using isolated synthetic upstream content.

Intercepting the final API response in Puppeteer does not test the server retrieval route.

Do not add a production-accessible mock endpoint.

Document any remaining integration limitation.

### Preliminary gate
Resolve critical client-processing safety or correctness issues before continuing.

Do not let unavailable production metrics or unavailable mobile hardware prevent an isolated local PDF engine investigation.

## 7. Stage B — Define PDF quality requirements
Before selecting a client-side PDF library, establish a quality reference using the current Chromium renderer.

The required output should preserve:

- Complete conversation content.
- Correct message ordering.
- User and assistant role distinction.
- Headings.
- Paragraphs.
- Nested formatting.
- Lists.
- Blockquotes.
- Inline code.
- Fenced code blocks.
- Code language presentation.
- Tables.
- Hyperlinks.
- Inline mathematics.
- Display mathematics.
- Complex mathematical environments.
- Unicode.
- RTL text.
- CJK text.
- Long conversations.
- Existing supported page options.
- Appropriate page breaks.
- Readable typography.
- Selectable text.
PDF size alone is not a quality metric.

A smaller PDF that omits content or converts readable text into low-resolution screenshots is not an improvement.

Do not require byte-for-byte equality between different PDF engines.

Compare meaningful semantic and visual fidelity.

## 8. Stage C — Select the evaluation corpus
Reuse the historical 30-fixture corpus.

Select at least 20 representative positive-output cases for the engine comparison, including:

- Short plain-text conversation.
- Mixed-formatting conversation.
- Nested lists.
- Long code blocks.
- Basic tables.
- Long or wide tables.
- Inline mathematics.
- Display mathematics.
- Existing MathJax-required expressions where represented.
- Math-heavy conversations.
- Long conversations.
- Unicode.
- Arabic and Hebrew.
- CJK text.
- Valid links.
Add a small number of targeted fixtures only when existing fixtures do not cover important requirements.

Include separate negative tests for malicious inputs and resource exhaustion.

Preserve the original Phase 0 fixture file and expectations.

Use equivalent canonical input for all three candidate engines.

Do not repeatedly retrieve the same upstream conversation for each rendering experiment.

## 9. Stage D — Candidate A: Browser-native printing
Investigate whether browser-native printing can satisfy GPTtoPDF's document requirements.

Use:

- Existing CanonicalDocument v1.
- Existing prepared-document representation where useful.
- Existing portable Markdown processing.
- Existing mathematical rendering capabilities where browser-compatible.
- Existing print-related CSS and fonts where reusable.
Do not independently recreate the existing complete PDF template if a shared presentation component is appropriate.

Evaluate:

- Browser print layout.
- `@media print` behavior.
- `@page` behavior.
- Page dimensions and margins.
- Page breaks.
- Repeated table headers.
- Long code blocks.
- Mathematical layout.
- Font readiness.
- Unicode.
- RTL and CJK text.
- Selectable text.
- Links.
- Browser-added headers and footers.
- Print preview behavior.
- User interaction requirements.
Use a safe isolated document or equivalent rendering context.

Ensure that untrusted Markdown cannot execute scripts or request arbitrary network resources.

### Native printing contract
Browser-native printing must be treated as a distinct export outcome.

Calling `window.print()` does not provide ordinary JavaScript with the generated PDF bytes.

It also does not prove that the user selected Save as PDF or completed the operation.

Do not implement misleading download-success messages.

Do not increment confirmed PDF-generation counters merely because a print dialog opened or closed.

Puppeteer's `page.pdf()` may be used as a controlled inspection tool for print-layout experiments, but it must not be presented as a production browser API available to ordinary website JavaScript.

Separately verify actual interactive printing behavior where practical.

Document any limitations affecting automatic filenames, downloads, mobile support or user experience.

## 10. Stage E — Candidate B: Established client PDF library
Select one established browser-compatible PDF library for a controlled implementation experiment.

Before installation, review a small shortlist of current candidates using their official documentation and maintained repositories.

Possible candidates include PDFMake, jsPDF or another appropriate existing library.

Do not assume any particular candidate supports all required content.

Evaluate candidates according to:

- Browser compatibility.
- Worker compatibility where relevant.
- Direct PDF byte generation.
- Text layout.
- Pagination.
- Tables.
- Selectable text.
- Font embedding and subsetting.
- Unicode support.
- RTL support.
- CJK support.
- Mathematical rendering integration.
- Bundle size.
- Additional font downloads.
- Memory behavior.
- Maintenance status.
- License.
- Existing security considerations.
Choose one candidate with a written justification.

Install only the selected library and its genuinely necessary dependencies.

Do not install all shortlisted libraries.

### E1. Implementation requirements
The experiment should:

- Consume canonical or prepared document data.
- Generate an actual valid PDF byte representation.
- Support a local Blob-based download.
- Preserve document ordering.
- Avoid persistent document storage.
- Enforce resource budgets.
- Support cancellation where practical.
Use established library capabilities instead of implementing a custom document layout system.

If supporting Markdown, tables, typography, math and pagination would require building a second complete layout engine, treat that as evidence against the candidate.

### E2. Avoid screenshot-based shortcuts
Do not use full-document screenshots as the default rendering mechanism.

Do not rasterize every page merely to achieve visual similarity.

Assess text selectability, accessibility, resolution, memory and output size.

Localized raster or vector representation of mathematical expressions may be considered only if justified and if its limitations are clearly documented.

Do not silently substitute incomplete or incorrect mathematical output.

## 11. Stage F — Candidate C: Existing Chromium renderer
Use the existing server renderer as the quality and compatibility reference.

Do not replace or redesign it.

Measure equivalent workloads using the existing benchmark infrastructure.

Preserve:

- Existing mathematical rendering.
- Existing font configuration.
- Existing PDF styles.
- Existing cancellation.
- Existing resource cleanup.
- Existing request behavior.
Where possible, compare candidate engines using the same canonical inputs and comparable document settings.

Existing server performance provides the reference, not an automatic requirement that client devices achieve identical timings.

## 12. Stage G — Mathematical rendering investigation
This is a critical decision gate.

The current Phase 4 implementation performs mathematical source normalization and discovery, but actual KaTeX and MathJax layout remains server-side.

Determine how much of the existing mathematical rendering stack can be reused in the browser.

Investigate:

- Browser-compatible KaTeX rendering.
- Worker-compatible operations.
- DOM-dependent rendering stages.
- Necessary CSS and fonts.
- Lazy-loaded mathematical dependencies.
- Required MathJax fallback.
- Existing complex mathematical expressions.
- Malformed expressions.
- Expression expansion limits.
- Macro safety.
- Output compatibility with the selected PDF candidate.
Do not remove MathJax merely because simpler expressions work with KaTeX.

Preserve original mathematical source expressions.

Verify mathematical fidelity visually.

Do not use successful parsing alone as proof that mathematical layout is correct.

Test existing expressions involving fractions, integrals, summations, matrices, aligned equations, cases, roots and nested expressions.

Do not enable unsafe trust options or external resource access through mathematical commands.

If a candidate cannot preserve important mathematical content, classify it accordingly.

## 13. Stage H — Font and document layout efficiency
Evaluate:

- Required font assets.
- Font download size.
- Font initialization.
- Font embedding.
- Font reuse.
- Font subsetting where supported.
- Unicode coverage.
- RTL shaping.
- CJK glyph coverage.
- Pagination.
- Large tables.
- Long code lines.
- Page clipping.
- Overflow.
- Unnecessary blank pages.
Avoid loading large font collections for every homepage visitor.

Load candidate-specific rendering assets only when the experiment needs them.

Do not introduce duplicate font bundles without justification.

Record licensing and redistribution requirements for any new fonts.

## 14. Stage I — Security and privacy
Treat canonical documents as untrusted, regardless of their origin.

Test:

- Executable HTML.
- Embedded scripts.
- Event handlers.
- Unsafe link schemes.
- Encoded unsafe URLs.
- Malicious SVG.
- Untrusted image references.
- Mathematical commands requesting resources.
- Extremely complex Markdown.
- Oversized canonical responses.
- Excessive output generation.
Verify actual browser execution and network behavior.

Use deterministic synthetic inputs.

Do not perform attack tests against external or production infrastructure.

Ensure candidate rendering cannot make unauthorized external requests.

Avoid logging raw conversations, signed URLs or sensitive source identifiers.

Do not persist conversation data in IndexedDB, localStorage or other permanent browser storage.

Prevent experimental features from creating uncontrolled resource consumption.

Preserve all existing production-only security blockers, including DNS-rebinding protection.

## 15. Stage J — Resource budgets and cancellation
Review existing Phase 4 limits:

Resource | Reported current limit

Canonical response | 16 MiB

Messages | 1000

Blocks per message | 50

Total text | 5 MiB

Mathematical expressions | 500

Individual expression | 64 KiB

Prepared output | 8 MiB

Preparation deadline | 10 seconds

Active Worker jobs | 1
Verify these against the implementation.

Do not assume these limits are suitable for every device.

A 16 MiB JSON response can require substantially more memory after decoding, parsing, structured cloning and rendering.

Establish separate candidate-specific budgets for:

- Input document size.
- Prepared content size.
- Mathematical rendering.
- PDF layout.
- Output PDF bytes.
- Rendering duration.
- Active job count.
- Memory where reliably measurable.
Do not silently truncate documents.

When limits are exceeded, report a structured resource-budget failure.

Preserve cancellation across supported stages.

Terminate request-owned Workers where necessary.

Document operations that cannot be interrupted immediately.

Do not permit an abandoned rendering job to continue indefinitely.

Do not implement automatic production fallback during this phase.

## 16. Stage K — Controlled performance comparison
Compare the three candidate engines using equivalent canonical input.

Measure where reliably possible:

- Cold initialization.
- Warm initialization or reuse.
- Document preparation elapsed time.
- Markdown conversion.
- Mathematical rendering.
- Layout.
- PDF generation.
- PDF output size.
- Main-thread long tasks.
- Worker transfer overhead.
- Peak JavaScript heap.
- Sampled process memory.
- Cancellation latency.
- Required JavaScript bundle size.
- Required CSS bytes.
- Required font bytes.
- First-use transferred bytes.
- Subsequent-use transferred bytes.
Use repeated runs for representative fixtures.

Record runtime versions, sample counts and system conditions.

Distinguish the initial cold execution from subsequent warm executions.

Do not present `performance.now()` as a browser CPU measurement.

Do not present JavaScript heap as total device memory.

Do not use the withdrawn Phase 0 whole-worker CPU figure.

Do not combine incompatible CPU measurements.

Do not infer production infrastructure expenditure from local browser benchmarks.

For browser-native printing, report interactive printing limitations separately from programmatically captured test PDFs.

## 17. Stage L — Low-end device feasibility
Use controlled browser CPU throttling and resource-constrained test cases where practical.

Test:

- Short documents.
- Long conversations.
- Math-heavy conversations.
- Large tables.
- Code-heavy conversations.
- Repeated rendering.
- Rapid cancellation.
- Slow-network first use.
Measure responsiveness and processing completion.

Where the existing local environment supports actual Firefox testing, test it separately.

Do not claim Safari, Android or iOS compatibility from desktop Chromium results.

If real mobile devices are unavailable, record that limitation and provide a reproducible mobile-device validation procedure.

Do not classify untested mobile compatibility as passing.

The final production routing decision must remain conditional until sufficient real-device evidence exists.

## 18. Stage M — PDF fidelity validation
For each generated candidate PDF, evaluate:

- Successful generation.
- Valid PDF format.
- Expected page count where applicable.
- Complete text.
- Expected marker occurrences.
- Logical ordering where reliably observable.
- Mathematical correctness.
- Code formatting.
- Table formatting.
- Links.
- Selectable text.
- Unicode.
- RTL.
- CJK.
- Clipping.
- Overflow.
- Unnecessary blank pages.
- Visual legibility.
Reuse existing PDF inspection utilities:

- `pdfinfo`
- `pdftotext`
- `pdftoppm`
Inspect representative rasterized pages manually.

Do not treat successful rasterization as complete fidelity validation.

Use existing Chromium output as the reference.

Preserve known historical pagination and bidi extraction limitations without disguising new regressions as existing defects.

Record any intentional visual difference and its justification.

Retain compact comparison results rather than hundreds of generated PDFs.

## 19. Stage N — Engineering decision matrix
Produce a decision matrix for the three candidate engines.

Use the following suggested weighting:

Criterion | Weight

Content and mathematical fidelity | 30%

Client resource consumption | 20%

User experience and download behavior | 15%

Compatibility and accessibility | 15%

Maintainability | 10%

Bundle and network overhead | 10%
Explain each score using actual evidence.

Do not assign numerical scores to unavailable measurements as though they were verified.

Mark unmeasured criteria explicitly and describe their effect on decision confidence.

These are proposed engineering priorities, not measured product requirements. Document any justified adjustment.

### Mandatory disqualification conditions
A candidate must not be accepted as the general-purpose production renderer if it:

- Silently loses conversation content.
- Produces materially incorrect mathematical output.
- Introduces executable-content vulnerabilities.
- Requires an unbounded processing workload.
- Cannot handle failures predictably.
- Requires maintaining a second complex document layout engine without adequate justification.
An engine that does not support direct programmatic PDF downloads may still be suitable as an explicitly different printing workflow, but must not be represented as equivalent to the existing download experience.

## 20. Stage O — Select the appropriate outcome
Based on the evidence, recommend one of the following:

### Outcome A
Use browser-native printing as an optional client workflow.

Preserve server rendering for automatic PDF downloads or unsupported workloads.

### Outcome B
Use the selected client PDF library as the preferred experimental renderer.

Preserve server rendering for unsupported workloads and future fallback.

### Outcome C
Use different client approaches for different supported use cases, only if the maintenance complexity is justified.

### Outcome D
Retain the server renderer as the primary renderer because client-side alternatives do not currently satisfy essential requirements.

Continue investigating narrowly scoped client optimizations.

Do not select an engine purely because it reduces server computation.

The decision must consider user-device CPU, memory, energy, accessibility, rendering quality and maintenance complexity.

Phase 5 may produce a provisional renderer recommendation rather than final production approval.

## 21. Stage P — Cleanup rejected experiments
After completing the evaluation:

- Remove rejected experimental implementations.
- Remove unused experimental dependencies.
- Remove unused imports and exports.
- Remove obsolete experimental routes and components.
- Remove duplicate document-processing functions.
- Remove unnecessary temporary PDFs.
- Remove unnecessary raster images.
- Remove unnecessary temporary benchmark logs.
Preserve:

- Historical numerical baselines.
- Compact comparative measurements.
- Useful regression fixtures.
- Reproducible evaluation scripts where maintainable.
- The selected experimental implementation, if justified.
- The existing server-side renderer.
- Required compatibility and safety controls.
Use Git history for source versioning.

Do not retain rejected PDF engines as permanent backup implementations.

Do not delete unrelated files or dependencies.

## 22. Stage Q — Final application health
Execute applicable checks:

```
npm --workspace=web test

./node_modules/.bin/tsx --test packages/analytics/index.test.ts

./node_modules/.bin/tsc --noEmit -p apps/web/tsconfig.json

npm run build -- --concurrency=1

git diff --check
```
Verify commands against the actual project manifests.

Run browser runtime tests and candidate PDF validation.

If shared processing or the existing server renderer changed, execute the complete historical 30-fixture PDF regression corpus.

Otherwise, run focused server regression checks and explain why repeating the full corpus is unnecessary.

Preserve the existing default homepage export workflow.

Report the existing ESLint configuration blocker if it remains unresolved.

Do not introduce an unrelated lint migration.

## 23. Required final report
Create:

`docs/benchmarks/PHASE_5_PDF_ENGINE_EVALUATION.md`

Maintain one authoritative Phase 5 report.

Include:

### A. Executive summary
Explain the investigation, candidate engines and final recommendation.

### B. Candidate implementations
Describe the actual prototype architecture and dependencies for each candidate.

### C. Mathematical rendering
Document KaTeX and MathJax compatibility, visual results and remaining limitations.

### D. Fidelity comparison
Provide fixture-by-fixture results for the evaluated engines.

Include failed cases and observed visual defects.

### E. Resource measurements
Provide:

Metric | Native print | Client PDF library | Server Chromium

Initialization |  |  | 

Preparation elapsed |  |  | 

Mathematical rendering |  |  | 

Layout |  |  | 

PDF generation |  |  | 

Main-thread blocking |  |  | 

Memory |  |  | 

PDF size |  |  | 

Additional transferred bytes |  |  | 

Cancellation |  |  | 
Clearly label unavailable and incomparable measurements.

### F. Compatibility
Report actual tested browsers, device limitations, accessibility and download behavior.

### G. Engineering decision matrix
Include weighted criteria, evidence, confidence and mandatory disqualification findings.

### H. Selected outcome
Explain why the recommended candidate is preferred or why client rendering should remain deferred.

### I. Repository changes
List exact repository-relative paths for all created, modified and deleted files.

List installed and removed dependencies.

### J. Regression results
Report exact test counts, build results, TypeScript results, browser results and PDF fidelity checks.

### K. Remaining blockers
Preserve:

- DNS-rebinding protection.
- Retrieval concurrency capacity verification.
- External DailyStatistic consumers.
- Production infrastructure measurements.
- Real HTTP disconnection behavior.
- Real-device performance.
- Upstream image accessibility.
- Existing lint configuration.
Add any newly discovered renderer-specific blockers.

### L. Phase 6 readiness
Determine whether the existing server renderer can proceed to portability and resource-isolation improvements.

Do not implement Phase 6.

## 24. Acceptance criteria
Classify every item as PASS, FAIL, PARTIAL, DEFERRED or NOT APPLICABLE.

- Targeted Phase 4 verification completed.
- Duplicate experimental frontend integrations reviewed.
- Browser-native printing prototype investigated.
- Exactly one established client PDF library selected for evaluation.
- Existing Chromium renderer used as the reference.
- At least 20 representative positive-output fixtures evaluated.
- Malformed and unsafe content tested.
- Mathematical rendering evaluated.
- Selectable text evaluated.
- Unicode, RTL and CJK evaluated.
- Pagination evaluated.
- Code and table fidelity evaluated.
- Actual generated PDFs inspected.
- Direct download behavior verified where supported.
- Native printing is not misrepresented as confirmed file generation.
- Candidate-specific resource limits evaluated.
- Cancellation and cleanup evaluated.
- Browser runtime tests executed.
- Main-thread responsiveness evaluated.
- Bundle and asset overhead measured.
- Available memory measurements documented accurately.
- Low-end and real-device limitations documented.
- Engineering decision matrix completed.
- Renderer recommendation supported by actual evidence.
- Rejected experiments and dependencies removed.
- Existing production PDF workflow preserved.
- Historical benchmark data preserved.
- Relevant application tests pass.
- TypeScript verification passes.
- Production build passes.
- Relevant PDF regression checks pass.
- No unnecessary backup implementations remain.
- Final Git diff reviewed.
- No unauthorized production changes made.
Do not mark a candidate successful merely because it generated a PDF.

Phase 5 can be considered a successful investigation even if no client renderer meets the required standards.

## 25. Required final response
Provide directly in the final response:

1. Candidate engines evaluated.
2. Selected client library and selection justification.
3. Actual prototype architectures.
4. Mathematical rendering results.
5. Fixture-by-fixture fidelity summary.
6. Controlled performance measurements.
7. Bundle and asset sizes.
8. Browser runtime results.
9. Cancellation and resource-budget results.
10. Engineering decision matrix.
11. Preferred renderer recommendation.
12. Rejected alternatives and reasons.
13. Exact created files.
14. Exact modified files.
15. Exact deleted files.
16. Added and removed dependencies.
17. Complete test outcomes.
18. Remaining blockers.
19. Phase 5 acceptance status.
20. Phase 6 readiness.
Do not provide only a link to the local report.

Provide enough evidence for an independent engineering review.

## 26. Final execution instructions
Inspect the existing implementation.

Complete the targeted Phase 4 verification.

Evaluate native browser printing.

Select one established client PDF library.

Build the smallest useful experimental implementations.

Compare them against the existing Chromium renderer.

Measure actual resource consumption and output quality.

Select an approach only when the evidence supports it.

Remove rejected experimental implementations.

Preserve existing functionality.

Do not begin Phase 6.

Do not commit, push or deploy.

Our engineering philosophy remains:

**Client-first. Server-assisted. Resource-bounded. Provider-independent. Privacy-conscious. Evidence-driven.**

The objective is not simply to generate PDFs on the client. The objective is to generate reliable, high-quality PDFs with an appropriate distribution of computational work, without creating unnecessary complexity or transferring unacceptable resource consumption to our users.