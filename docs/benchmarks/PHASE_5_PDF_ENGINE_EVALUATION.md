# GPTtoPDF 2.0 — Phase 5: Client-Side PDF Engine Investigation and Engineering Decision

**Status:** investigation complete; Outcome D recommended (existing server Chromium retained as primary renderer); rejected PDFMake prototype and dependency removed; production deployment remains unapproved  
**Date:** 2026-12-11  
**Authoritative Mandate:** [PHASE_5_MANDATE.md](/home/praful/GPT-to-PDF/docs/phases/PHASE_5_MANDATE.md)

---

## A. Executive summary

Phase 5 evaluated three PDF generation approaches against GPTtoPDF's requirements for semantic fidelity, mathematical typesetting, multilingual text, accessibility, security, resource consumption, and direct-download user experience:

1. **Candidate A — Browser-native printing (`nativePrint`):** Evaluated by running production HTML/KaTeX/MathJax generation (`buildHtml()`) with `@page` print CSS in Chromium and capturing output via Puppeteer `page.pdf()`, alongside probing `window.print()` event behavior.
2. **Candidate B — Established client PDF library (`clientPdfMake`, `pdfmake` 0.3.16):** Shortlisted against `jsPDF` and selected for controlled evaluation because of its declarative document definition, browser `Blob` output, automatic pagination, and table header support.
3. **Candidate C — Existing server-side Chromium renderer (`serverChromium`):** Production `generatePdf()` consuming the identical `CanonicalDocument` v1 inputs as the quality and compatibility reference.

Across **24 distinct synthetic fixtures (30 total runs including 3-run repetitions on `mixed-formatting`, `long-conversation`, and `mathjax-complex`)**, visual raster inspection of representative pages, 4x CPU throttling responsiveness tests, and security/budget probes:

- **`clientPdfMake` is disqualified** as a general-purpose renderer: it cannot typeset inline or display mathematics (`mathTypeset: false`, printing raw `[Math source: ...]` or literal `\begin{align}...\end{align}`), drops all CJK, Arabic, and Hebrew characters into missing-glyph tofu boxes (`▯`) under its 854,773-byte Roboto VFS font bundle (`unicode-cjk` 2/4 markers, `unicode-rtl` 1/3 markers, `multilingual-rtl` 7/14 markers, `mixed-formatting` 14/16 markers), renders code blocks in proportional Roboto, blocks the browser main thread for up to 453.90 ms under 4x CPU throttling on a 12.7 KiB conversation, exposes no built-in abort API (`hasAbortSupport: false`), and introduces 1,750,893 uncompressed bytes (784,195 bytes gzip) of bundle/font overhead.
- **`nativePrint` is rejected as an automatic PDF-download workflow**: while Chromium `page.pdf()` rendered the existing Node-generated `buildHtml()` markup faithfully (30/30 marker passes), `window.print()` in ordinary browser JavaScript provides no access to PDF bytes, cannot initiate or name an automatic file download, cannot confirm whether the user saved a PDF (`beforePrintEvents: 1, afterPrintEvents: 0` in headless inspection), forfeits GPTtoPDF's `@page`-margin footer template without manual browser print-dialog settings, and if moved purely client-side would require shipping a Markdown-to-HTML pipeline plus KaTeX (~1.40 MiB / 1.46 MB CSS and embedded fonts) and MathJax to the browser.
- **Final Recommendation — Outcome D:** Retain the existing server-side Chromium renderer (`generatePdf()`) as the primary production renderer. Preserve the Phase 4 isolated `/client-processing` Web Worker preparation foundation for future narrowly scoped client optimizations. Remove the rejected `pdfmake` dependency and Phase 5 evaluation prototype code.

---

## B. Candidate implementations and Stage A verification

### B1. Candidate prototype architectures

| Candidate | Architecture & Dependencies | Document Input | PDF Output Mechanism |
| --- | --- | --- | --- |
| **Native print (`nativePrint`)** | Production `buildHtml()` (`unified`/`remark-parse`/`remark-gfm`/`remark-rehype`/`rehype-stringify`/`cheerio`/`katex` 0.16.47/`mathjax-full` 3.2.1) + `@page { size: A4; margin: 14mm 10mm 20mm; }` CSS | `CanonicalDocument` v1 (sanitized via `prepareCanonicalDocument` in benchmark) | Browser `window.print()` dialog in real clients (no JS bytes); Puppeteer `page.pdf()` used only as a layout inspection harness |
| **Client PDFMake (`clientPdfMake`)** | `pdfmake` 0.3.16 (`pdfmake.min.js` + `vfs_fonts.js`) with a bounded Markdown-to-PDFMake block/inline mapper; math kept as readable `[Math source: ...]` text | `CanonicalDocument` v1 (sanitized via `prepareCanonicalDocument`) | `pdfMake.createPdf(definition).getBlob()` in browser JS (generates downloadable `Blob` bytes) |
| **Server Chromium (`serverChromium`)** | Production `generatePdf()` in [generate-pdf.ts](/home/praful/GPT-to-PDF/apps/web/lib/generate-pdf.ts) using `buildHtml()` + Puppeteer 25.0.4 (`Chrome/148.0.7778.167` locally; `@sparticuz/chromium-min` on Vercel) | `CanonicalDocument` v1 | `page.pdf()` with `footerTemplate`, returning PDF `Buffer` via `POST /api/generate-pdf` |

**Why `pdfmake` 0.3.16 was selected for Candidate B evaluation (over `jsPDF`):** Based on official capabilities, `pdfmake` provides declarative document layout, automatic page breaking, and table `headerRows` without manual X/Y coordinate cursor tracking required by low-level drawing libraries such as `jsPDF`. Evaluating a single declarative candidate directly tested whether a pure-JS client library could preserve GPTtoPDF's Markdown, tables, math, and Unicode requirements without building a second layout engine.

### B2. Targeted Phase 4 verification (Stage A)

1. **Processing ownership & duplication check:**
   - **Shared between server and client:** [canonical-document.ts](/home/praful/GPT-to-PDF/apps/web/lib/canonical-document.ts) (schema validation), [markdown-processing.ts](/home/praful/GPT-to-PDF/apps/web/lib/markdown-processing.ts) (`normalizeMarkdownSource`, `normalizeLatexDelimiters`).
   - **Client Worker only:** [client-document-processing.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-document-processing.ts) performs schema/budget gating (`CLIENT_PROCESSING_BUDGETS`), strips raw HTML outside code fences, rejects unsafe Markdown link schemes and Markdown image references (`UNSAFE_CONTENT`), rejects unsafe LaTeX commands (`\href`, `\url`, `\includegraphics`, `\input`, `\read`, `\write`, `\openin`, `\def`, `\catcode`), and counts blocks/expressions (`extractMathExpressions`). It performs **source discovery only — not KaTeX or MathJax rendering**, and **Markdown normalization only — not HTML/PDF layout**.
   - **Observed minor duplication:** `protectMarkdownCode` exists in [markdown-processing.ts](/home/praful/GPT-to-PDF/apps/web/lib/markdown-processing.ts), [generate-pdf.ts](/home/praful/GPT-to-PDF/apps/web/lib/generate-pdf.ts), and as `protectCodeFences` in [client-document-processing.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-document-processing.ts).
   - **Phase 5 bug fix applied in client processing tests:** Un-nested a mistakenly nested `test(...)` block inside [client-document-processing.test.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-document-processing.test.ts) and verified raw HTML stripping (`escapeRawHtmlOutsideCode` preserves Markdown blockquotes `>` outside HTML tags while stripping `<script>`, `<svg>`, etc.).
2. **Experimental frontend consolidation (Stage A2):**
   - Removed the duplicate `?experimental=client-processing` mode and `clientProcessorRef` state from [HeroInputCard.tsx](/home/praful/GPT-to-PDF/apps/web/components/HeroInputCard.tsx). The ordinary homepage PDF export workflow (`POST /api/generate-pdf`) is completely preserved and loads zero Worker/experimental modules.
   - Retained the isolated `/client-processing` route ([page.tsx](/home/praful/GPT-to-PDF/apps/web/app/client-processing/page.tsx)) and updated [client-processing-manager.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-processing-manager.ts), [client-processing-worker.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-processing-worker.ts), and [client-processing.worker.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-processing.worker.ts) with an explicit `{ type: 'ready' }` handshake, `busy` double-submit guard, warm Worker reuse, and timing instrumentation (`workerInitializationMs`, `postMessageDurationMs`, `endToEndMs`).
3. **Browser Worker measurements (Stage A3, built Next.js production server `next start` + headless Chromium):**
   - **Cold short fixture (`Browser Worker Fixture`, 552 transfer bytes):** `19.70 ms` end-to-end (`16.80 ms` cold Worker init, `0.10 ms` request clone, `2 ms` Worker preparation).
   - **Warm reused Worker (short fixture, 504 transfer bytes):** `0.60 ms` and `0.70 ms` end-to-end (`reused`, `0.00–0.10 ms` request clone, `0–1 ms` Worker preparation).
   - **Warm reused Worker (`long-conversation`, 20 messages, 60 code blocks, 15,930 transfer bytes):** `1.30 ms` end-to-end (`reused`, `0.00 ms` request clone, `1 ms` Worker preparation).
   - **Main-thread comparison (`?mode=main-thread`):** `1.50 ms` (short) and `0.60 ms` (`long-conversation`).
   - **Cancellation & post-cancel recovery:** Clicking `Cancel` during an 80 ms+ delayed retrieval aborted retrieval and terminated the Worker in `92.18 ms` total (`Conversation retrieval was cancelled.`). Submitting a subsequent job initialized a fresh Worker cleanly (`13.60 ms` end-to-end, `10.70 ms` cold init, zero page errors).
4. **Actual `/api/conversation` HTTP verification (Stage A4):**
   - Against the running local Next.js server (`next start`), `POST /api/conversation` with an unsupported domain (`https://example.com/share/invalid`) returned HTTP `400` (`INVALID_SHARE_URL`) without launching Chromium.
   - With a valid ChatGPT share URL shape (`https://chatgpt.com/share/valid_share-123`) in the offline sandbox, `POST /api/conversation` failed cleanly with HTTP `502` (`UPSTREAM_UNAVAILABLE`).
   - **Integration limitation:** `validate-url.ts` and `fetch-chat.ts` strictly allowlist `chatgpt.com` / `chat.openai.com` / `share.openai.com` / `shareg.pt` over HTTPS and block loopback destinations (`127.0.0.1`), so end-to-end live upstream retrieval over HTTP cannot run against a local loopback mock without modifying production URL/SSRF guards. Full handler behavior with mocked `globalThis.fetch` remains verified by [conversation-retrieval.test.ts](/home/praful/GPT-to-PDF/apps/web/lib/conversation-retrieval.test.ts).

---

## C. Mathematical rendering

The production math pipeline ([math-renderer.ts](/home/praful/GPT-to-PDF/apps/web/lib/math-renderer.ts)) uses **KaTeX (`0.16.47`)** for standard inline/display math and automatically routes `\begin{align*}`, `\begin{gather*}`, `\begin{equation*}`, and KaTeX-unsupported constructs to **MathJax (`mathjax-full` `3.2.1` SVG output)**.

- **Server Chromium (`serverChromium`) & Native Print (`nativePrint` with Node-generated `buildHtml()`):**
  - Visually inspected rasterized pages for `mixed-formatting` and `mathjax-complex`: inline fraction $\frac{a_1}{b_2}$, nested radical $\sqrt{x+\sqrt{y}}$, definite integral $\int_0^1 x\,dx = \frac{1}{2}$, summation $\sum_{n=1}^3 n = 6$, aligned multi-line equations (`align*` with binomial coefficients), $2\times 2$ matrix (`pmatrix`), and piecewise `cases` all rendered cleanly and legibly. Browser-side native mathematical rendering without Node `buildHtml()` was not implemented or validated.
  - Note: Poppler `pdftotext` flattens 2D mathematical layout (e.g. extracting $\frac{a_1}{b_2}$ as `ab21`), which is an expected PDF text-extraction characteristic confirmed by visual PNG inspection.
- **Client PDFMake (`clientPdfMake`):**
  - Does not typeset math (`mathTypeset: false`). Inline/display expressions were emitted as grey `[Math source: ...]` strings, and standalone `\begin{align*}...\end{align*}` in `mathjax-complex` was not matched by the inline delimiter regex and printed verbatim as raw `\begin{align} f(x) &= ... \end{align}` text.
  - Making `clientPdfMake` render math visually would require running KaTeX or MathJax in the browser and building a custom SVG-to-PDFMake vector/font-embedding translator (since PDFMake has no native HTML/MathML layout and MathJax's inline-styled SVGs/CSS do not map 1:1 to PDFMake primitives without a second rendering adapter).
- **Client-only Native Print feasibility:**
  - Moving HTML + math rendering from `buildHtml()` into the browser for pure client-side `window.print()` would require shipping `unified`/`remark`/`rehype` + `katex` JS + `1,462,822 bytes` of KaTeX CSS/base64 WOFF2/WOFF/TTF fonts + `mathjax-full` (`TeX` + `AllPackages` + `SVG`) to the client, duplicating or replacing the server pipeline while still failing automatic PDF download UX.

---

## D. Fidelity comparison (24 distinct fixtures, 30 runs)

Measurements below are taken from [phase-5-engine-comparison.json](/home/praful/GPT-to-PDF/docs/benchmarks/phase-5-engine-comparison.json) (run 1 per fixture; repeated runs reported in Section E), supplemented by manual visual inspection of rasterized PNGs for 8 representative fixtures (`mixed-formatting`, `mathjax-complex`, `table-wide`, `table-multiline`, `code-long-line`, `unicode-cjk`, `unicode-rtl`, `long-conversation`).

| Fixture ID | Chars | Native Print (Pages / Bytes / Markers) | Client PDFMake (Pages / Bytes / Markers) | Server Chromium (Pages / Bytes / Markers) | Observed Fidelity Notes |
| --- | ---: | --- | --- | --- | --- |
| `plain-text-short` | 95 | 1 / 25,041 / 2/2 | 1 / 14,951 / 2/2 | 1 / 106,055 / 2/2 | All engines preserve plain text |
| `mixed-formatting` | 389 | 1 / 55,181 / 16/16 | 1 / 21,566 / **14/16 (FAIL)** | 1 / 137,031 / 16/16 | PDFMake misses `x2 + y 2 = 1` & `∑` (raw TeX source); proportional code font; no message cards |
| `markdown-headings` | 72 | 1 / 24,322 / 4/4 | 1 / 15,033 / 4/4 | 1 / 105,248 / 4/4 | Headings preserved across all 3 |
| `markdown-nested-lists` | 79 | 1 / 23,652 / 4/4 | 1 / 14,572 / 4/4 | 1 / 104,654 / 4/4 | Nested indentation preserved |
| `markdown-blockquote` | 52 | 1 / 21,883 / 2/2 | 1 / 14,935 / 2/2 | 1 / 103,848 / 2/2 | PDFMake uses italic background text without left border bar |
| `markdown-links` | 80 | 1 / 21,988 / 2/2 | 1 / 14,027 / 2/2 | 1 / 102,928 / 2/2 | Link labels preserved |
| `markdown-emphasis` | 57 | 1 / 28,599 / 3/3 | 1 / 19,792 / 3/3 | 1 / 109,376 / 3/3 | Bold, italic, strikethrough preserved |
| `code-javascript` | 82 | 1 / 30,693 / 2/2 | 1 / 16,515 / 2/2 | 1 / 111,334 / 2/2 | PDFMake lacks monospace font in default Roboto VFS |
| `code-python` | 77 | 1 / 29,361 / 2/2 | 1 / 15,691 / 2/2 | 1 / 110,438 / 2/2 | Indentation preserved |
| `code-long-line` | 143 | 1 / 30,118 / 2/2 | 1 / 16,999 / 2/2 | 1 / 111,088 / 2/2 | PDFMake wraps using proportional Roboto with slight background seam |
| `code-multiple-blocks` | 74 | 1 / 31,289 / 3/3 | 1 / 16,001 / 3/3 | 1 / 112,162 / 3/3 | Block separation preserved |
| `table-basic` | 45 | 1 / 23,370 / 4/4 | 1 / 13,599 / 4/4 | 1 / 104,295 / 4/4 | Header and row preserved |
| `table-wide` | 113 | 1 / 25,404 / 6/6 | 1 / 14,523 / 6/6 | 1 / 106,174 / 6/6 | All 4 columns legible without clipping |
| `table-multiline` | 142 | 1 / 25,468 / 6/6 | 1 / 15,807 / 6/6 | 1 / 106,253 / 6/6 | Multi-line cells wrap cleanly |
| `math-inline` | 32 | 1 / 29,915 / 1/1 | 1 / 14,546 / 1/1* | 1 / 110,673 / 1/1 | \*PDFMake marker checks prose only; `mathTypeset: false` |
| `math-display` | 56 | 1 / 36,058 / 1/1 | 1 / 16,185 / 1/1* | 1 / 116,947 / 1/1 | \*PDFMake prints raw TeX source; `mathTypeset: false` |
| `math-geometry` | 31 | 1 / 30,313 / 1/1 | 1 / 15,405 / 1/1* | 1 / 111,418 / 1/1 | \*PDFMake prints raw TeX source; `mathTypeset: false` |
| `unicode-cjk` | 39 | 1 / 25,692 / 4/4 | 1 / 13,313 / **2/4 (FAIL)** | 1 / 106,727 / 4/4 | **Visual fail:** PDFMake renders `▯` tofu boxes; CJK text absent in `pdftotext` |
| `unicode-rtl` | 47 | 1 / 30,830 / 3/3 | 1 / 14,125 / **1/3 (FAIL)** | 1 / 111,626 / 3/3 | **Visual fail:** PDFMake renders `▯` tofu boxes; Arabic/Hebrew absent in `pdftotext` |
| `multilingual-rtl` | 118 | 1 / 50,288 / 14/14 | 1 / 17,135 / **7/14 (FAIL)** | 1 / 131,263 / 14/14 | PDFMake loses all 7 Japanese, Chinese, Korean, and Arabic markers |
| `long-conversation` | 12,740 | 9 / 161,638 / 150/150 | 6 / 61,278 / 150/150 | 9 / 256,473 / 150/150 | Server/Native preserve card layout & historical 9-page split; PDFMake omits cards/footer |
| `many-short-turns` | 630 | 3 / 82,245 / 30/30 | 2 / 15,868 / 30/30 | 3 / 166,633 / 30/30 | Turn boundaries preserved |
| `paragraph-pagination` | 894 | 1 / 25,016 / 16/16 | 1 / 16,257 / 16/16 | 1 / 105,714 / 16/16 | Wrapping and order preserved |
| `mathjax-complex` | 344 | 1 / 65,989 / 1/1 | 1 / 26,416 / 1/1* | 1 / 140,348 / 1/1 | \*PDFMake prints raw TeX & literal `\begin{align}`; Server/Native typeset all expressions |

**Overall run summary (30 total runs):**
- `nativePrint`: 30/30 PDF captures, 30/30 marker passes (using Puppeteer `page.pdf()` over server `buildHtml()`, not real user `window.print()`).
- `clientPdfMake`: 30/30 PDF Blobs generated, **24/30 marker passes (6 failures)**; additionally, **all math-containing runs failed visual mathematical typesetting (`mathTypeset: false`)**.
- `serverChromium`: 30/30 PDFs generated, 30/30 marker passes, full math typesetting and CJK/RTL glyph coverage.

---

## E. Resource, performance, and bundle measurements

Environment from [phase-5-engine-comparison.json](/home/praful/GPT-to-PDF/docs/benchmarks/phase-5-engine-comparison.json): Linux x64, Chrome `148.0.7778.167`, Node `v22.12.0` (comparison run) / `v22.23.1` (follow-up throttling/Worker checks), 7,547,478,016 bytes total RAM (`2,241,425,408` bytes free at comparison start).

### E1. Engine resource comparison matrix

| Metric | Native Print (`nativePrint`) | Client PDFMake (`clientPdfMake`) | Server Chromium (`serverChromium`) |
| --- | --- | --- | --- |
| **Initialization** | `0 ms` browser script init (`buildHtml()` ran in Node); `298.78 ms` N/A | `298.78 ms` cold local `<script>` load (`pdfmake.min.js` + `vfs_fonts.js`) | `0–1 ms` warm shared browser in comparison; Phase 0 cold launch median `372–385 ms` |
| **Preparation elapsed** | `1.05–61.74 ms` (`buildHtml()` in Node; median `10.30 ms` `mixed-formatting`, `44.01 ms` `long-conversation`, `28.70 ms` `mathjax-complex`) | Included in Worker/canonical prep (`0.60–1.50 ms` main thread; `0.60–19.70 ms` Worker end-to-end) | Included in `htmlGenerationMs` (`1–27 ms` across 24 fixtures; `8–13 ms` `mixed-formatting`, `47–63 ms` `long-conversation`) |
| **Mathematical rendering** | Folded into Node `buildHtml()` (KaTeX + MathJax); **not executed in browser** | **Not rendered** (`mathTypeset: false`; raw TeX only) | Folded into `htmlGenerationMs` (KaTeX + MathJax SVG) |
| **Layout** | Browser print layout (`page.pdf()` `23.13–187.39 ms`) | Synchronous inside `createPdf().getBlob()` | Chromium `pageRenderMs` (`203–221 ms`) + `pdfGenerateMs` (`78–150 ms`) |
| **PDF generation (controlled 3-run medians)** | `mixed-formatting`: `30.57 ms` `page.pdf()` (`winPrint` call `1.74 ms`, no bytes); `long-conversation`: `58.47 ms`; `mathjax-complex`: `36.02 ms` | `mixed-formatting`: `49.20 ms`; `long-conversation`: `113.90 ms`; `mathjax-complex`: `34.10 ms` | `mixed-formatting`: `390.97 ms` (`59.57 ms` Node CPU); `long-conversation`: `488.46 ms` (`212.57 ms` Node CPU run 1); `mathjax-complex`: `410.30 ms` |
| **Main-thread blocking** | Synchronous `window.print()` blocks dialog/UI in real browsers; `page.pdf()` is out-of-band in Puppeteer | Unthrottled `longtask`: `87 ms` (`mixed-formatting`), `126 ms` (`long-conversation`). **4x CPU throttled:** `170 ms` (`mixed-formatting`), `160 ms` (`mathjax-complex`), **`454 ms`** (`long-conversation`) | `0 ms` browser main-thread blocking (offloaded to server) |
| **Memory** | Not separately measured in browser | Quantized `performance.memory` `17,100,000` B (`17.10 MB` / `16.31 MiB`) before/after (insufficient resolution for peak heap; total device RAM unavailable) | Phase 0 reference sampled peak process-tree PSS: up to `603.8 MiB` (`576 MiB` in controlled run) / `645 MiB` in representative runs; not re-sampled here |
| **PDF size (run 1 range)** | `21,883–161,638` bytes (excludes footer favicon/branding) | `13,313–61,278` bytes (missing CJK/RTL/math/cards/footer) | `102,928–256,473` bytes (includes KaTeX fonts, footer favicon, full styling) |
| **Additional transferred bytes** | `0 B` script in Node harness; `1,463,589 B` (`1.40 MiB` / `1.46 MB`) inline HTML (`1,462,822 B` inline KaTeX CSS/fonts) if served to client | **`1,750,893 B`** (`1.67 MiB` / `1.75 MB`) uncompressed (`896,120 B` JS + `854,773 B` Roboto VFS), **`784,195 B`** (`765.8 KiB` / `784.2 kB`) gzip (before any CJK/RTL/math assets) | `0 B` additional client PDF engine JS/fonts (`/` First Load JS `118 kB`; `/client-processing` First Load JS `104 kB`; Worker chunk `9,652 B`) |
| **Cancellation** | `window.print()` cannot be cancelled programmatically by JS after opening | **`hasAbortSupport: false`** on `createPdf().getBlob()`; requires a dedicated Web Worker (`Blob` worker smoke-tested at `6,542 B` output) to terminate | Propagates `AbortSignal` across fetch, `buildHtml()`, `page.setContent()`, and `page.pdf()`, closing the request-owned page |

*Note:* `performance.now()` measures elapsed wall time, not browser CPU time. Node `process.cpuUsage()` covers the Node parent process only, not Chromium subprocess CPU.

---

## F. Compatibility, accessibility, and user experience

- **Tested runtime:** Desktop Linux Chromium (`Chrome/148.0.7778.167`).
- **Local Firefox availability:** `Mozilla Firefox 158.0.1` is present at `/usr/bin/firefox`, but was not automated for print/PDF capture (no Playwright/geckodriver installed; sandbox emitted `CanCreateUserNamespace() clone() failure: ENOSYS`).
- **Untested platforms (explicitly NOT claimed passing):** Safari (macOS/iOS), Android Chrome, iOS WebKit, and real low-end mobile devices.
- **Reproducible mobile validation procedure (when real devices are available):**
  1. Deploy or tunnel a non-production staging build over HTTPS to an entry-level Android device (~2–4 GB RAM) and an iOS Safari device.
  2. Open `/client-processing` and test short, `long-conversation`, and `mathjax-complex` inputs while recording Safari Web Inspector / Chrome DevTools `Performance` traces and `afterprint` / Save-as-PDF UX.
  3. Verify `window.print()` footer suppression, memory stability across 5 consecutive jobs, and actual file download persistence on mobile storage.
- **Download UX & accessibility:**
  - `serverChromium` delivers a standard browser file download (`Content-Disposition: attachment`, deterministic filename via `createPdfFileName`), selectable text, clickable links, and consistent page numbers/branding across OSes.
  - `nativePrint` (`window.print()`) opens a system print dialog rather than saving a file; users on mobile or desktop must manually choose "Save as PDF", manually configure margins/headers/footers, and receive no filename control or completion confirmation from site JS.
  - `clientPdfMake` produces a downloadable `Blob`, but destroys accessibility/readability for math users (raw TeX) and CJK/Arabic/Hebrew users (unreadable tofu glyphs).

---

## G. Security and resource-budget verification

All candidate paths were probed using deterministic synthetic hostile inputs and budget boundary tests:

1. **Client preparation gate (`prepareCanonicalDocument`):**
   - Rejected combined hostile payload (`<script>`, `<svg onload>`, `![remote image](http://127.0.0.1:17777/probe.png)`, `javascript:` link, `$$\href{...}$$`) with `UNSAFE_CONTENT`.
   - Individual probes: `encoded-js-link` (`[click](java&#x09;script:alert(1))`) -> `UNSAFE_CONTENT`; `data-link` -> `UNSAFE_CONTENT`; `img-onerror` (`<img src=x onerror=...>`) -> stripped to empty string `""`; `svg-onload` -> stripped to `""`; `math-includegraphics` -> `RESOURCE_LIMIT_EXCEEDED`; `math-url` -> `RESOURCE_LIMIT_EXCEEDED`.
   - Resource budgets verified: `>1000` messages -> `RESOURCE_LIMIT_EXCEEDED`; `>500` math expressions -> `RESOURCE_LIMIT_EXCEEDED`.
2. **Candidate runtime probes (with HTTP(S) network interception blocking external fetches):**
   - `clientPdfMake`: `0` external requests on hostile input (Markdown images mapped to alt text; non-`http(s)`/`mailto` links stripped to label).
   - **Important existing server diagnostic finding:** Passing unsanitized hostile `CanonicalDocument` *directly* to server `buildHtml()` (bypassing `prepareCanonicalDocument`) produced `executedScript: false`, `svgCount: 0`, **`imageCount: 1`** (attempting `http://127.0.0.1:17777/probe.png`, blocked by harness interception), and **`dangerousLinks: 1`** (`javascript:window.__phase5Executed=true` anchor emitted by `remark-rehype` when raw `CanonicalDocument` was constructed manually rather than via `chatgpt-source-adapter`). Production `parseChatGptSourceDetailed` sanitizes links/images during extraction, and any future direct `CanonicalDocument` entrypoint should apply link/image sanitization before `buildHtml()`.

---

## H. Engineering decision matrix

Weights follow [PHASE_5_MANDATE.md](/home/praful/GPT-to-PDF/docs/phases/PHASE_5_MANDATE.md) Section 19. Because Safari/iOS/Android/real low-end device measurements are unavailable, Compatibility scores carry **moderate-to-low confidence** and penalize `nativePrint` and `clientPdfMake` where documented platform gaps exist.

| Criterion (Weight) | Native Print (`nativePrint`) | Client PDFMake (`clientPdfMake`) | Server Chromium (`serverChromium`) |
| --- | --- | --- | --- |
| **Content & math fidelity (30%)** | **4/5** (if server-rendered HTML; 30/30 markers, full math/CJK/RTL, but loses custom footer & depends on user print settings) | **1/5 (DISQUALIFIED)** (`mathTypeset: false`, 6/30 marker failures, CJK/RTL tofu boxes, literal `\begin{align}`, no monospace code) | **5/5** (30/30 markers, KaTeX+MathJax, CJK/RTL glyphs, code/tables, branded footer) |
| **Client resource consumption (20%)** | **3/5** (browser print spooling; if client-rendered, adds KaTeX/MathJax/remark work; real mobile RAM unmeasured) | **2/5** (main-thread block `126 ms` unthrottled / `454 ms` at 4x throttling; no `abort()`; peak RSS unmeasured) | **5/5** (`0 ms` client rendering CPU/RAM) |
| **UX & download behavior (15%)** | **1/5** (no programmatic PDF bytes, no auto-download, no filename, cannot confirm save) | **4/5** (direct `Blob` download, but no cancellation mid-job without Worker wrapper) | **5/5** (direct automatic PDF download, deterministic filename, server `AbortSignal`) |
| **Compatibility & accessibility (15%)** | **2/5** (varies by OS/mobile print dialog; browser headers/footers interfere; mobile untested) | **1/5** (CJK/RTL illegible tofu; raw LaTeX unreadable for non-TeX users; mobile untested) | **4/5** (consistent server-rendered A4 PDF across all client browsers; Poppler bidi extraction quirk preserved) |
| **Maintainability (10%)** | **2/5** (requires either maintaining a client Markdown/KaTeX/MathJax HTML renderer or server-assisted print route) | **1/5** (requires building & maintaining a second full Markdown + math SVG/font layout engine + huge font bundles) | **4/5** (single existing production renderer; Phase 4 Worker kept isolated) |
| **Bundle & network overhead (10%)** | **3/5** (`0 B` in server-HTML test, or `~1.40 MiB` / `1.46 MB` CSS/fonts + JS if KaTeX/MathJax/remark moved to browser) | **1/5** (`1.67 MiB` / `1.75 MB` raw, `765.8 KiB` / `784.2 kB` gzip just for Roboto; CJK+Arabic+Math fonts would add many MiB) | **5/5** (`0 B` client PDF library/font download) |
| **Weighted Total (out of 5.00)** | **2.75 / 5.00** | **1.65 / 5.00 (DISQUALIFIED)** | **4.75 / 5.00** |

### Mandatory disqualification check
- **`clientPdfMake`:** **DISQUALIFIED** under three mandatory conditions: (1) silently loses/corrupts CJK, Arabic, and Hebrew text into tofu boxes, (2) produces materially non-typeset mathematical output (`mathTypeset: false`), and (3) requires maintaining a second complex Markdown/math/font layout engine.
- **`nativePrint`:** Rejected as a general-purpose download replacement because it cannot produce programmatic PDF bytes or automatic downloads, and cannot preserve branded footer/margin output without user print-dialog configuration.

---

## I. Selected outcome and rejected alternatives

### Selected: **Outcome D — Retain existing server Chromium renderer as the primary renderer**
- **Decision:** Keep `generatePdf()` on the server as GPTtoPDF's primary and only production PDF renderer. Continue preserving and studying narrowly scoped client optimizations (such as Phase 4's `9,652`-byte `/client-processing` canonical validation/normalization Worker) without forcing client-side PDF generation prematurely.
- **Rejected — Client PDFMake (`pdfmake` 0.3.16):** Disqualified by mathematical non-rendering, missing CJK/RTL glyphs, main-thread blocking under 4x CPU throttling (`453.90 ms`), missing abort API, and `1.67 MiB` (`1.75 MB`) uncompressed / `765.8 KiB` (`784.2 kB`) gzip baseline asset size. Removed completely from `package.json`, `package-lock.json`, and `apps/web/scripts/`.
- **Rejected — Browser-native printing (`window.print()`):** Rejected as a primary or fallback download workflow because website JS receives no PDF bytes (distinct from Puppeteer `page.pdf()` inspection or confirmed user Save-as-PDF completion), cannot automate downloads or filenames, cannot verify completion, and cannot replicate server `buildHtml()` client-side without shipping KaTeX/MathJax/remark assets (~`1.40 MiB` / `1.46 MB` CSS/fonts + JS).

---

## J. Repository changes and dependency accounting

### Exact created files
- [PHASE_5_MANDATE.md](/home/praful/GPT-to-PDF/docs/phases/PHASE_5_MANDATE.md) — permanent Phase 5 engineering mandate.
- [phase-5-engine-comparison.json](/home/praful/GPT-to-PDF/docs/benchmarks/phase-5-engine-comparison.json) — compact 24-fixture (30-run) numerical comparison artifact.
- [PHASE_5_PDF_ENGINE_EVALUATION.md](/home/praful/GPT-to-PDF/docs/benchmarks/PHASE_5_PDF_ENGINE_EVALUATION.md) — this Phase 5 engineering report.

### Exact modified files
- [HeroInputCard.tsx](/home/praful/GPT-to-PDF/apps/web/components/HeroInputCard.tsx) — removed duplicate `?experimental=client-processing` mode; default homepage PDF workflow preserved.
- [page.tsx](/home/praful/GPT-to-PDF/apps/web/app/client-processing/page.tsx) — added `busy` state, warm Worker reuse, and Worker timing diagnostics.
- [client-processing-manager.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-processing-manager.ts) — added `workerReady` handshake, `postMessageDurationMs`/`endToEndMs`/`workerInitializationMs` telemetry, and clean `terminate()` handling.
- [client-processing-worker.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-processing-worker.ts) — added `ClientProcessingReady` message type.
- [client-processing.worker.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-processing.worker.ts) — emits `{ type: 'ready' }` on initialization.
- [client-document-processing.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-document-processing.ts) — preserves Markdown blockquotes (`>`) while stripping raw HTML tags outside code fences, and rejects Markdown image references outside code fences as `UNSAFE_CONTENT`.
- [client-document-processing.test.ts](/home/praful/GPT-to-PDF/apps/web/lib/client-document-processing.test.ts) — un-nested image rejection test, added raw HTML stripping test and code-fence preservation assertions.
- [package-lock.json](/home/praful/GPT-to-PDF/package-lock.json) — updated by `npm uninstall pdfmake --workspace=web --offline` (also pruned non-installed optional `@next/swc-*` platform entries under offline `npm` behavior; `linux-x64-gnu` and `linux-x64-musl` remain installed in `node_modules/@next/`).
- [tsconfig.tsbuildinfo](/home/praful/GPT-to-PDF/apps/web/tsconfig.tsbuildinfo) — TypeScript incremental build metadata updated by `tsc`.

### Exact deleted files
- `apps/web/scripts/phase5-engine-evaluation.ts` — removed rejected PDFMake & native-print evaluation harness after retaining its compact numerical results in [phase-5-engine-comparison.json](/home/praful/GPT-to-PDF/docs/benchmarks/phase-5-engine-comparison.json). Note: this file was created and deleted before being committed to Git, so it is **not recoverable from Git history**; reproduction relies on the retained JSON schema/methodology and installing `pdfmake@0.3.16`.
- Temporary `/tmp/gptpdf-phase5-inspect/` PDFs and rasterized PNGs deleted.

### Dependencies
- **Added during investigation:** `pdfmake@^0.3.16` (16 transitive packages).
- **Removed during cleanup:** `pdfmake` (`npm uninstall pdfmake --workspace=web --offline`, 16 packages removed; 0 net added dependencies remain).
- Note on [package.json](/home/praful/GPT-to-PDF/apps/web/package.json): `pdfmake` and `"benchmark:phase5"` were added during investigation and removed during cleanup, leaving `apps/web/package.json` clean relative to `HEAD`.

---

## K. Regression and verification results

| Check | Command | Outcome | Notes |
| --- | --- | --- | --- |
| **Client processing unit tests** | `./node_modules/.bin/tsx --test apps/web/lib/client-document-processing.test.ts` | **PASS (6/6)** | Executed after final test edit |
| **Analytics unit tests** | `./node_modules/.bin/tsx --test packages/analytics/index.test.ts` | **PASS (2/2)** | Executed after cleanup |
| **Full web unit suite** | `npm --workspace=web test` | **88/90 passed (2 failed in `lib/fetch-chat.test.ts`)** | `follows safe redirects` and `does not start a retry after the overall deadline` (`timeoutMs=1`) failed solely because `validateResolvedDestination` executes `dns.lookup('chatgpt.com')` in the offline sandbox |
| **Web TypeScript check** | `./node_modules/.bin/tsc --noEmit -p apps/web/tsconfig.json` | **PASS** | 0 errors after cleanup |
| **Monorepo production build** | `npm run build -- --concurrency=1` | **PASS (4/4 tasks)** | `/` First Load JS: `118 kB`; `/client-processing`: `104 kB`; Worker chunk: `9,652 B` |
| **Browser Worker runtime & `/api/conversation` HTTP** | Local `next start` + Puppeteer verification | **PASS** | Cold (`19.70 ms`), warm (`0.60–1.30 ms`), cancel/recover (`92.18 ms`), HTTP `400` (`INVALID_SHARE_URL`) & `502` (`UPSTREAM_UNAVAILABLE`) |
| **Focused server Chromium PDF check** | `generatePdf()` on `mixed-formatting` & `long-conversation` | **PASS (2/2)** | `mixed-formatting`: 1 page, `136,937 B`; `long-conversation`: 9 pages, `256,568 B`. Full 30-fixture rerun unnecessary because [generate-pdf.ts](/home/praful/GPT-to-PDF/apps/web/lib/generate-pdf.ts) and [math-renderer.ts](/home/praful/GPT-to-PDF/apps/web/lib/math-renderer.ts) were untouched |
| **ESLint** | `npm run lint` | **DEFERRED** | Pre-existing missing ESLint configuration prompts interactively |
| **Git diff hygiene** | `git diff --check` | **PASS** | No whitespace/conflict markers |

---

## L. Remaining blockers (production deployment remains unapproved)

1. **Preserved pre-existing production blockers:**
   - Complete DNS-rebinding protection (connection-level IP pinning in `fetch-chat.ts`).
   - Retrieval concurrency capacity verification under real load.
   - External `DailyStatistic` consumer compatibility verification.
   - Real HTTP client-disconnect propagation into Chromium in production serverless runtime.
   - Production PostgreSQL, Redis, and Vercel runtime/cost measurements.
   - Real low-end Android/iOS/Safari device measurements.
   - Real upstream image accessibility / proxy policy.
   - Missing ESLint configuration (`next lint` interactive prompt).
2. **Phase 5 findings:**
   - Calling `buildHtml()` directly on an unsanitized `CanonicalDocument` permits `remark-rehype` to emit `<img>` requests and `javascript:` links unless upstream extraction/preparation filters them first.
   - No client-side PDF engine currently meets GPTtoPDF's math + CJK/RTL + direct-download requirements without prohibitive bundle/complexity tradeoffs.

---

## M. Phase 5 acceptance checklist

| Criterion | Status | Evidence / Note |
| --- | --- | --- |
| Targeted Phase 4 verification completed | **PASS** | Ownership verified; cold/warm/large/cancel Worker timings & HTTP `/api/conversation` smoke tested |
| Duplicate experimental frontend integrations reviewed | **PASS** | Removed `?experimental=client-processing` from `HeroInputCard.tsx`; kept `/client-processing` |
| Browser-native printing prototype investigated | **PASS** | Inspected `buildHtml()` + `@page` via `page.pdf()` and probed `window.print()` event/UX behavior |
| Exactly one established client PDF library selected | **PASS** | Evaluated and installed only `pdfmake` (`0.3.16`) |
| Existing Chromium renderer used as the reference | **PASS** | `generatePdf()` run on identical `CanonicalDocument` inputs |
| At least 20 representative positive-output fixtures evaluated | **PASS** | 24 distinct fixtures (30 total runs) recorded in `phase-5-engine-comparison.json` |
| Malformed and unsafe content tested | **PASS** | Script/SVG/img/encoded-URL/math-command/budget-overflow probes executed |
| Mathematical rendering evaluated | **PASS** | KaTeX + MathJax vs PDFMake raw TeX evaluated visually and via `mathTypeset` |
| Selectable text evaluated | **PASS** | Verified with `pdftotext -layout` across all 30 runs |
| Unicode, RTL and CJK evaluated | **PASS** | Verified PDFMake tofu-box failure vs Chromium glyph preservation |
| Pagination evaluated | **PASS** | Inspected 6–9 page `long-conversation` and `many-short-turns` outputs |
| Code and table fidelity evaluated | **PASS** | Inspected `table-wide`, `table-multiline`, `code-long-line`, `mixed-formatting` |
| Actual generated PDFs inspected | **PASS** | `pdfinfo`, `pdftotext`, and manual visual review of rasterized PNGs |
| Direct download behavior verified where supported | **PASS** | PDFMake `Blob` size verified; server `Buffer` verified; `window.print()` non-download documented |
| Native printing not misrepresented as confirmed file generation | **PASS** | Explicitly separated Puppeteer `page.pdf()` inspection from `window.print()` |
| Candidate-specific resource limits evaluated | **PASS** | `CLIENT_PROCESSING_BUDGETS` and PDFMake limits verified |
| Cancellation and cleanup evaluated | **PASS** | PDFMake `hasAbortSupport: false` vs Worker `terminate()` vs server `AbortSignal` |
| Browser runtime tests executed | **PASS** | Production-built `/client-processing` Worker tested in Chromium |
| Main-thread responsiveness evaluated | **PASS** | `longtask` + timer-delay measured unthrottled and under 4x CPU throttling |
| Bundle and asset overhead measured | **PASS** | PDFMake `1,750,893 B` raw / `784,195 B` gzip; KaTeX CSS/fonts `1,462,822 B`; Worker `9,652 B` |
| Available memory measurements documented accurately | **PASS** | Quantized `performance.memory` (`17.1 MB`) & Phase 0 PSS cited; total device RAM labeled unavailable |
| Low-end and real-device limitations documented | **PARTIAL** | 4x desktop CPU throttling measured; real mobile/Safari/Firefox automation deferred |
| Engineering decision matrix completed | **PASS** | Weighted 6-criterion matrix completed with explicit confidence/disqualification notes |
| Renderer recommendation supported by actual evidence | **PASS** | Outcome D backed by fixture, visual, bundle, and throttling data |
| Rejected experiments and dependencies removed | **PASS** | `pdfmake` uninstalled; temporary PDFs/PNGs and Phase 5 prototype script removed |
| Existing production PDF workflow preserved | **PASS** | `HeroInputCard.tsx`, `/api/generate-pdf`, and `generatePdf()` intact |
| Historical benchmark data preserved | **PASS** | Phase 0–4 baselines and `fixtures.json` untouched; `phase-5-engine-comparison.json` kept |
| Relevant application tests pass | **PARTIAL** | 6/6 client-processing & 2/2 analytics pass; 88/90 web tests pass (2 offline DNS failures in `fetch-chat.test.ts`) |
| TypeScript verification passes | **PASS** | `tsc --noEmit -p apps/web/tsconfig.json` passed |
| Production build passes | **PASS** | `npm run build -- --concurrency=1` passed 4/4 packages |
| Relevant PDF regression checks pass | **PASS** | Focused server PDF checks passed; full 30-fixture corpus rerun unnecessary (renderer unchanged) |
| No unnecessary backup implementations remain | **PASS** | Confirmed via `git status` and workspace search |
| Final Git diff reviewed | **PASS** | Reviewed via `git diff --stat` and `git diff --check` |
| No unauthorized production changes made | **PASS** | No hybrid routing, no deployment, no commits, no Phase 6 implementation |

---

## N. Phase 6 readiness

With Outcome D established—confirming that server-side Chromium remains essential for mathematical typesetting, CJK/RTL glyph coverage, and automatic PDF download fidelity—the repository is **ready to proceed to Phase 6** (server renderer portability and resource-isolation improvements), subject to keeping the pre-existing production deployment blockers documented in Section L clearly gated until resolved.
