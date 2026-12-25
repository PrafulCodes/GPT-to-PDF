<p align="center">
  <img src="./apps/web/public/assets/Readme_banner.png" alt="GPT to PDF" width="100%">
</p>

<h1 align="center">Turn ChatGPT conversations into polished PDFs.</h1>

<p align="center">
  Save and share public ChatGPT conversations as beautifully formatted, downloadable PDFs.
</p>

<p align="center">
  <strong>Infrastructure sponsored by</strong>
  <a href="https://quicktane.com"><strong>QuickTane</strong></a>
  <br>
  <sub>Special thanks to QuickTane for supporting GPTtoPDF with cloud hosting and helping us keep PDF exports accessible to everyone.</sub>
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/Open%20Source-Yes-2ea44f?style=for-the-badge" alt="Open source"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-PAL-5267df?style=for-the-badge" alt="PAL License"></a>
  <img src="https://img.shields.io/badge/Next.js-15-black?style=for-the-badge&logo=next.js" alt="Next.js 15">
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178c6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript">
  <a href="https://www.gpttopdf.site"><img src="https://img.shields.io/badge/Live%20Demo-Visit-6366f1?style=for-the-badge" alt="Live demo"></a>
</p>

GPT to PDF is an open-source Next.js web app and API that fetches public ChatGPT shared conversations, parses their content, and renders polished PDF exports. No account or browser extension is required.

##  Features

- Convert public ChatGPT shared links into downloadable PDFs.
- Create polished PDFs with considered typography and responsive layouts.
- Render Markdown, tables, code blocks, syntax highlighting, and mathematical notation.
- Work on mobile and desktop, with no login or browser extension required.
- Generate PDFs server-side using sandboxed headless Chromium in a container.
- Find the project through an SEO-optimized landing page.

##  Tech Stack

| Area | Technologies |
| --- | --- |
| Frontend | Next.js 15 (App Router), TypeScript, Tailwind CSS, shadcn/ui |
| API and PDF generation | Node.js 22, Next.js API routes, Puppeteer and Chromium |
| Conversation parsing and formatting | Cheerio, remark, rehype, KaTeX and MathJax |
| Statistics and rate limiting | Neon PostgreSQL and Prisma |
| Deployment target | Docker/OCI container on QuickTane |

##  Architecture

The Next.js application and Chromium run in one container. The server reuses the browser process and creates an isolated browser context for each export. PostgreSQL stores the shared rate limits, daily request budgets, export totals and counter checkpoints.

```mermaid
graph TD
    A["User Browser"] --> B["Next.js API"]
    B --> C["URL Validation and Rate Limiting"]
    C --> D["ChatGPT Public Conversation"]
    D --> E["Conversation Parser"]
    E --> F["Markdown and Math Renderer"]
    F --> G["Puppeteer and Chromium"]
    G --> H["PDF Download"]
    H --> A
    B --> I["Neon PostgreSQL"]
    I --> B
```

The server checks share URLs, DNS results and redirects before fetching content. It limits response size, concurrent work and rendering time. Chromium blocks external network requests during PDF rendering.

##  Installation

### Prerequisites

- Node.js `>=22.12.0`
- npm (the repository specifies npm `10.8.2`)
- A development PostgreSQL database for persistent statistics and rate limiting

### Run locally

1. Clone the repository and enter its directory:

   ```bash
   git clone https://github.com/PrafulCodes/GPT-to-PDF.git
   cd GPT-to-PDF
   ```

2. Install the locked dependencies and generate the Prisma client.

   ```bash
   npm ci
   npm --workspace=@repo/db run db:generate
   ```

3. Copy the environment template if you don't already have a root `.env` file.

   ```bash
   cp -n .env.example .env
   ```

   Set `DATABASE_URL` and `RATE_LIMIT_SECRET` before starting the server. Use a separate development database so test exports don't affect production totals. The SQL files in [packages/db/sql](./packages/db/sql) define the counters and rate limits. Review the historical seed values in `001_pdf_counters.sql` before using it for a new installation.

4. Start the web app with the root `.env` file.

   ```bash
   npm run dev:local
   ```

   Use `npm run dev` to run the Turborepo development tasks when your shell already supplies the environment variables.

5. Open [http://localhost:3000](http://localhost:3000).

### Environment variables

Use the root `.env` for local development. Configure production secrets in the hosting service and keep them out of Git and the container image.

- `DATABASE_URL` — Neon PostgreSQL connection string or a local PostgreSQL URL for development.
- `RATE_LIMIT_SECRET` — random production secret containing at least 32 characters.
- `TRUST_PROXY_HOPS` — keep `0` until the provider confirms forwarding-header sanitization and the number of trusted proxies.
- `NEXT_PUBLIC_SITE_URL` — intended canonical staging or production URL. Verify generated metadata before switching domains.
- `CHROME_PATH` — Chromium executable path set by the production Dockerfile.
- `PUPPETEER_EXECUTABLE_PATH` — optional browser-path fallback.
- `DEPLOYMENT_VERSION` — optional release identifier used in operational logs.
- `GPTPDF_DEBUG_CHAT_HTML` — local diagnostic capture, ignored in production.

See [`.env.example`](./.env.example) for defaults and optional daily budgets for PDF generation, statistics and telemetry.

##  Project Structure

```text
apps/web/             # Public Next.js application
  app/                # Pages, layouts, metadata, and API routes
  components/         # Reusable UI components
  lib/                # PDF, parsing, rate-limiting, and request helpers
  public/             # Static assets
  scripts/            # Renderer, database and rate-limit verification
  styles/             # Global and page styles
packages/analytics/   # Analytics parsing and test utilities
packages/db/          # Database and Prisma integration
  sql/                # PostgreSQL counters, checkpoints and rate limits
packages/shared/      # Shared TypeScript utilities
scripts/              # Repository utility scripts
docs/                 # Project documentation and content assets
Dockerfile            # Multi-stage build for the standalone Next.js server
```

This is an npm workspace managed with Turborepo. The public application lives in `apps/web/`; the `packages/` directories contain code shared by the application and database tooling.

##  API Endpoints

### `POST /api/generate-pdf`

Accepts a JSON body containing a public share URL and returns a PDF download (`application/pdf`). Replace `SHARE_ID` with a real public conversation ID.

```bash
curl --fail --show-error -X POST http://localhost:3000/api/generate-pdf \
  -H "Content-Type: application/json" \
  -d '{"url":"https://chatgpt.com/share/SHARE_ID"}' --output convo.pdf
```

### `POST /api/conversation`

Retrieves the conversation as structured JSON for client-side processing experiments. This route does not generate a PDF or increment the export counter.

### `GET /api/stats`

Returns the successful PDF count and total generated size in decimal megabytes for the footer. If persistent statistics are unavailable, the endpoint returns HTTP 503.

### `POST /api/telemetry`

Accepts usage events for analytics.

### `GET /api/health`

Provides a health check for the application container, which listens on port `3000` by default.

##  How It Works

1. Paste a public ChatGPT shared URL into the web app.
2. The server checks request limits and fetches the public conversation.
3. The parser extracts messages from embedded JSON or page markup and preserves their order.
4. The server converts the messages into printable HTML with formatted Markdown, code, tables and equations.
5. Puppeteer renders the HTML in an isolated Chromium context and generates a PDF.
6. The server updates the export counters and returns the PDF for download.

### Mathematical content

The PDF pipeline renders `$...$`, `$$...$$`, `\(...\)`, and `\[...\]` with KaTeX and uses MathJax for selected environments and fallback rendering. Common equation, alignment, gather, cases, and matrix environments are supported. If a shared conversation already contains browser-rendered KaTeX or MathJax, the original TeX annotation is recovered before Markdown conversion so expressions are not discarded.

KaTeX WOFF2 fonts are embedded in the generated document because Puppeteer's `setContent` pages do not have a filesystem base URL for relative font assets. The renderer waits for fonts to load before printing.

Inline expressions can begin with a number, such as `$1\text{ kg}$`. A single dollar sign cannot pull subsequent lines of Markdown into an inline equation.

ChatGPT `:::writing{...}` wrappers are removed only when they occupy a complete standalone line. Literal LaTeX inside Markdown code spans and fenced code blocks is left unchanged.

##  Screenshots

### Landing page

![GPT to PDF landing page](./apps/web/public/assets/hero_img.png)

### PDF generation in progress

![GPT to PDF PDF-generation progress screen](./apps/web/public/assets/rendering.png)

##  Known Limitations

- Only public ChatGPT shared links are supported. Private chats behind authentication are not accessible.
- Very long or complex conversations may exceed the document size, math complexity or rendering time limits.
- HTML parsing relies on OpenAI's client markup; changes to that markup may require parser updates.
- Minor PDF rendering differences may occur between browsers and devices.

##  Roadmap

- Add PDF themes and templates.
- Explore additional export formats, including HTML, Markdown, and DOCX.
- Improve layout and typographic options.
- Expand analytics and usage insights.

##  Contributing

Contributions are welcome! GPT to PDF is open source, and community contributions help make it better. Before opening an issue or pull request, please read:

- [Contributors](./contributors.md) — contribution standards and pull request checklist.
- [Contributor development guide](./contributorsguide.md) — setup, testing, branches, commits, and pull requests.

##  License

This project is distributed under the **Praful Attribution License (PAL)**. See [`LICENSE`](./LICENSE) for the complete terms.

##  Author

Created by **Praful Mohite**.

- GitHub: [PrafulCodes](https://github.com/PrafulCodes)
- Website: [gpttopdf.site](https://www.gpttopdf.site)

##  Implementation Notes

- Uses Puppeteer with sandboxed Chromium inside the production container.
- The parser uses heuristics because OpenAI markup can change; error handling is included.
- The root `postinstall` script runs [`scripts/patch-domutils.mjs`](./scripts/patch-domutils.mjs) to restore the `isTag` export required by the current selector libraries. Review this temporary compatibility patch before upgrading `domutils`.
