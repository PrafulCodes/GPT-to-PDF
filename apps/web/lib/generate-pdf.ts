import puppeteer from 'puppeteer';
import type { Browser, BrowserContext, Page } from 'puppeteer';
import { load } from 'cheerio';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import fs from 'fs';
import path from 'path';
import { creatorName, creatorUrl, siteHost, siteUrl } from './branding';
import { renderMathSource } from './math-renderer';
import { logSecurityEvent } from './security';
import {
  validateCanonicalDocument,
  type CanonicalDocument,
  type CanonicalMessage
} from './canonical-document';
import {
  normalizeMarkdownSource,
  normalizeLatexDelimiters
} from './markdown-processing';

export type PdfTiming = {
  htmlGenerationMs: number;
  chromiumLaunchMs: number;
  pageRenderMs: number;
  pdfGenerateMs: number;
};

export type PdfFailureStage = 'cancelled' | 'deadline' | 'resource_limit' | 'html_generation' | 'chromium_launch' | 'page_render' | 'pdf_generation';

export type PdfDeadline = {
  at: number;
  remainingMs: () => number;
};

const MESSAGE_RENDER_CONCURRENCY = 2;

export const PDF_RENDER_LIMITS = {
  documentCharacters: 500_000,
  messages: 500,
  blocks: 2000,
  blockCharacters: 128_000,
  mathExpressionCharacters: 8192,
  mathExpressionsPerBlock: 256,
  mathExpressionsPerDocument: 2048,
  htmlBytes: 12 * 1024 * 1024,
  pdfBytes: 16 * 1024 * 1024
} as const;

class PdfResourceLimitError extends Error {
  name = 'PdfResourceLimitError';
}

function assertDocumentBudget(document: CanonicalDocument) {
  let characters = 0;
  let blocks = 0;

  if (document.messages.length > PDF_RENDER_LIMITS.messages) {
    throw new PdfResourceLimitError('Too many conversation messages');
  }

  for (const message of document.messages) {
    blocks += message.blocks.length;

    for (const block of message.blocks) {
      if (block.type !== 'markdown') continue;

      if (block.markdown.length > PDF_RENDER_LIMITS.blockCharacters) {
        throw new PdfResourceLimitError('Markdown block too large');
      }

      characters += block.markdown.length;
    }

    if (
      characters > PDF_RENDER_LIMITS.documentCharacters ||
      blocks > PDF_RENDER_LIMITS.blocks
    ) {
      throw new PdfResourceLimitError('Document complexity exceeds budget');
    }
  }
}

const defaultTiming = (): PdfTiming => ({
  htmlGenerationMs: 0,
  chromiumLaunchMs: 0,
  pageRenderMs: 0,
  pdfGenerateMs: 0
});

let sharedBrowserPromise: Promise<Browser> | null = null;
let cachedLaunchOptions: { options: any; configuredPath: string } | null = null;

function escapeHtml(input: string): string {
  if (!input) return '';
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stylizeAcademicHtml(html: string): string {
  if (!html) return '';

  const $ = load(`<div id="root">${html}</div>`, undefined, false);
  const root = $('#root');

  // Do not allow conversation content to trigger external media loads.
  root.find('img').each((_, element) => {
    const node = $(element);
    const alt = node.attr('alt') || 'Image unavailable';
    node.replaceWith($('<span></span>').text(alt));
  });

  root.find(
    'script, iframe, object, embed, link, meta, base, ' +
    'foreignObject, foreignobject, form, audio, video, source'
  ).remove();

  root.find('*').each((_, element) => {
    const node = $(element);

    for (const name of Object.keys(node.attr() || {})) {
      const lower = name.toLowerCase();

      if (
        lower.startsWith('on') ||
        ['src', 'srcset', 'ping', 'formaction'].includes(lower)
      ) {
        node.removeAttr(name);
      }
    }

    for (const attribute of ['href', 'xlink:href']) {
      const value = node.attr(attribute);

      if (!value) continue;

      if (value.startsWith('#')) continue;

      if (node.is('a')) {
        try {
          const target = new URL(value);

          if (
            ['https:', 'http:', 'mailto:'].includes(target.protocol)
          ) {
            continue;
          }
        } catch {}
      }

      node.removeAttr(attribute);
    }
  });








  root.find('p').each((_, element) => {
    const node = $(element);
    const text = node.text().replace(/\s+/g, ' ').trim();

    if (node.children().length) return;
    const stepMatch = text.match(/^Step\s+(\d+)\s*[:.-]?\s*(.*)$/i);
    if (stepMatch) {
      const stepNumber = stepMatch[1];
      const stepTitle = stepMatch[2] || '';
      const wrapper = $('<div class="step-card"></div>');
      wrapper.append(`<div class="step-kicker">STEP ${escapeHtml(stepNumber)}</div>`);
      if (stepTitle) {
        wrapper.append(`<div class="step-title">${escapeHtml(stepTitle)}</div>`);
      }
      node.replaceWith(wrapper);
      return;
    }

    const labelMatch = text.match(/^(Notice|Explanation|Result|Therefore|Simplify|Solve|Answer)\s*[:.-]?\s*(.*)$/i);
    if (labelMatch && labelMatch[2]) {
      const label = labelMatch[1];
      const body = labelMatch[2];
      node.replaceWith(`<div class="callout"><div class="callout-label">${escapeHtml(label)}</div><div class="callout-body">${escapeHtml(body)}</div></div>`);
    }
  });

  root.find('.katex-display').each((_, element) => {
    const node = $(element);
    const parent = node.parent();

    if (!parent.hasClass('math-block')) {
      parent.addClass('math-block');
    }

    if (!parent.hasClass('math-block--display')) {
      parent.addClass('math-block--display');
    }
  });

  root.find('.math-block--display').each((_, element) => {
    const node = $(element);
    if (node.find('.katex-display').length > 0 && !node.hasClass('math-block--result')) {
      const text = node.text().replace(/\s+/g, ' ').trim();
      if (/^(result|therefore|answer|conclusion|final)/i.test(text)) {
        node.addClass('math-block--result');
      }
    }
  });

  return root.html()?.trim() || '';
}

function stripChatWritingWrappers(source: string): string {
  let insideWritingWrapper = false;
  const lines: string[] = [];

  for (const line of source.split('\n')) {
    if (!insideWritingWrapper && /^\s*:::writing(?:\s*\{[^}\r\n]*\})?\s*$/.test(line)) {
      insideWritingWrapper = true;
      continue;
    }
    if (insideWritingWrapper && /^\s*:::\s*$/.test(line)) {
      insideWritingWrapper = false;
      continue;
    }
    lines.push(line);
  }

  return lines.join('\n');
}

function protectMarkdownCode(source: string): { source: string; restore: (value: string) => string } {
  const protectedValues: string[] = [];
  const token = (index: number) => `CHATGPT_PDF_CODE_${index}_TOKEN`;
  const protectedSource = source.replace(/(`{3,}|~{3,})[\s\S]*?\1|`[^`\n]+`/g, (value) => {
    const index = protectedValues.push(value) - 1;
    return token(index);
  });

  return {
    source: protectedSource,
    restore: (value) => value.replace(/CHATGPT_PDF_CODE_(\d+)_TOKEN/g, (_match, index: string) => protectedValues[Number(index)] || '')
  };
}

/**
 * Converts LaTeX delimiter styles that remark-parse would destroy via
 * CommonMark backslash-escape processing into remark-math's expected
 * $$ / $ syntax BEFORE the markdown processor sees the string.
 *
 * Must run AFTER HTML→Markdown extraction and BEFORE remarkParse.
 *
 * Handles:
 *   \[...\]   →  $$...$$   (display / block math)
 *   \(...\)   →  $...$     (inline math)
 *
 * Leaves existing $$...$$ and $...$ untouched.
 * Uses non-greedy matching with dotAll so multiline equations are captured.
 */
function findDelimitedMath(source: string, start: number, delimiter: string) {
  const end = source.indexOf(delimiter, start);
  if (end < 0) return null;
  const content = source.slice(start, end);
  if (!content.trim()) return null;
  return { end: end + delimiter.length, content };
}

function renderMathTokens(source: string, guard?: () => void) {
  const tokens: Array<{ token: string; html: string }> = [];
  let output = '';
  let index = 0;

  const addToken = (content: string, displayMode: boolean) => {
    guard?.();

    if (
      content.length > PDF_RENDER_LIMITS.mathExpressionCharacters ||
      tokens.length >= PDF_RENDER_LIMITS.mathExpressionsPerBlock
    ) {
      throw new PdfResourceLimitError('Mathematical complexity exceeds budget');
    }

    const token = `GPTPDFMATH${tokens.length}TOKEN`;
    const rendered = renderMathSource(content.trim(), displayMode);
    tokens.push({
      token,
      html: displayMode
        ? `<div class="math-block math-block--display math-engine-${rendered.engine}">${rendered.html}</div>`
        : `<span class="math-expression math-engine-${rendered.engine}">${rendered.html}</span>`
    });
    output += displayMode ? `\n\n${token}\n\n` : token;
  };

  while (index < source.length) {
    if (source.startsWith('$$', index) && source[index - 1] !== '\\') {
      const match = findDelimitedMath(source, index + 2, '$$');
      if (match && !/CHATGPT_PDF_CODE_\d+_TOKEN|\n[ \t]*\n/.test(match.content)) {
        addToken(match.content, true);
        index = match.end;
        continue;
      }
    }
    if (source.startsWith('\\[', index)) {
      const match = findDelimitedMath(source, index + 2, '\\]');
      if (match) {
        addToken(match.content, true);
        index = match.end;
        continue;
      }
    }
    if (source.startsWith('\\(', index)) {
      const match = findDelimitedMath(source, index + 2, '\\)');
      if (match) {
        addToken(match.content, false);
        index = match.end;
        continue;
      }
    }
    if (source[index] === '$' && source[index - 1] !== '\\' &&
        source[index - 1] !== '$' && source[index + 1] !== '$' &&
        !/\s/.test(source[index + 1] || ' ')) {
      // A single dollar must close on this line, before a display or code fence.
      let end = index + 1;
      while (end < source.length && source[end] !== '\n') {
        if (source[end] === '\\' && source[end + 1] === '$') {
          end += 2;
          continue;
        }
        if (source[end] === '$') break;
        end++;
      }
      const content = source.slice(index + 1, end);
      if (source[end] === '$' && source[end + 1] !== '$' &&
          !/\s$/.test(content) && !/CHATGPT_PDF_CODE_\d+_TOKEN/.test(content) &&
          !(/^\d/.test(content) && /\d/.test(source[end + 1] || ''))) {
        addToken(content, false);
        index = end + 1;
        continue;
      }
    }
    const environment = source.slice(index).match(/^\\begin\{([a-zA-Z*]+)\}/);
    if (environment) {
      const endDelimiter = `\\end{${environment[1]}}`;
      const end = source.indexOf(endDelimiter, index + environment[0].length);
      if (end >= 0) {
        addToken(source.slice(index, end + endDelimiter.length), true);
        index = end + endDelimiter.length;
        continue;
      }
    }
    output += source[index++];
  }

  return { source: output, tokens };
}

export async function markdownToHtml(
  markdown: string,
  guard?: () => void
): Promise<string> {
  const source = stripChatWritingWrappers(normalizeMarkdownSource(markdown));
  if (!source) return '';

  const normalizedSource = normalizeLatexDelimiters(source);
  const protectedCode = protectMarkdownCode(normalizedSource);
  const tokenized = renderMathTokens(protectedCode.source, guard);
  const tokenizedSource = tokenized.source;

  const file = await unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkRehype, { allowDangerousHtml: false })
    .use(rehypeStringify)
    .process(protectedCode.restore(tokenizedSource));

  let html = String(file);
  for (const mathToken of tokenized.tokens) {
    const escapedToken = mathToken.token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const displayPattern = new RegExp(`<p>\\s*${escapedToken}\\s*</p>`, 'g');
    html = html.replace(displayPattern, () => mathToken.html);
    html = html.replace(new RegExp(escapedToken, 'g'), () => mathToken.html);
  }

  return html;
}

async function markdownToAcademicHtml(
  markdown: string,
  guard?: () => void
): Promise<string> {
  const rendered = await markdownToHtml(markdown, guard);
  return stylizeAcademicHtml(rendered);
}

let cachedKatexCss: string | null = null;

function getKatexCss(): string {
  if (cachedKatexCss !== null) return cachedKatexCss;

  try {
    // Both the monorepo and Next standalone place packages above apps/web.
    const cssPath = ['.', '..', '../..']
      .map(base => path.resolve(process.cwd(), base, 'node_modules/katex/dist/katex.min.css'))
      .find(candidate => fs.existsSync(candidate));
    if (!cssPath) throw new Error('Missing KaTeX stylesheet');
    const css = fs.readFileSync(cssPath, 'utf8');
    const cssDirectory = path.dirname(cssPath);

    // page.setContent() creates an about:blank document, so relative font
    // URLs in KaTeX's stylesheet otherwise fail to load in Chromium.
    // The controlled Chromium renderer supports WOFF2.
    // Keep one verified font source instead of embedding three formats.
    const compactCss = css.replace(
      /src\s*:\s*([^;}]+)/g,
      (declaration, sources: string) => {
        const match = sources.match(
          /url\((['"]?)(fonts\/[^)'"]+\.woff2)\1\)/i
        );

        if (
          !match ||
          !fs.existsSync(path.join(cssDirectory, match[2]))
        ) {
          return declaration;
        }

        return `src:${match[0]} format("woff2")`;
      }
    );

    const embedded = compactCss.replace(/url\((['"]?)(fonts\/[^)'"]+)\1\)/g, (match, _quote: string, relativePath: string) => {
      const fontPath = path.join(cssDirectory, relativePath);
      if (!fs.existsSync(fontPath)) return match;

      const extension = path.extname(fontPath).toLowerCase();
      const mimeType = extension === '.woff2'
        ? 'font/woff2'
        : extension === '.woff'
          ? 'font/woff'
          : 'font/ttf';
      const font = fs.readFileSync(fontPath).toString('base64');
      return `url(data:${mimeType};base64,${font})`;
    });
    if (!embedded.includes('data:font/woff2') || !embedded.includes('.vlist') ||
        /url\(['"]?fonts\//.test(embedded)) {
      throw new Error('Incomplete KaTeX assets');
    }
    cachedKatexCss = embedded;
    return embedded;
  } catch (cause) {
    throw new Error('PDF math assets unavailable', { cause });
  }
}

// Load once at module init (sync, small file) so both buildHtml and generatePdf share it.
let _faviconDataUrl: string | null = null;
function getFaviconDataUrl(): string {
  if (_faviconDataUrl !== null) return _faviconDataUrl;
  try {
    const filePath = path.join(process.cwd(), 'public', 'favicon.png');
    const icon = fs.readFileSync(filePath);
    _faviconDataUrl = `data:image/png;base64,${icon.toString('base64')}`;
  } catch {
    _faviconDataUrl = '';
  }
  return _faviconDataUrl;
}

export function createPdfDeadline(durationMs: number): PdfDeadline {
  const at = Date.now() + durationMs;
  return {
    at,
    remainingMs: () => Math.max(0, at - Date.now())
  };
}

function assertDeadline(deadline: PdfDeadline, signal?: AbortSignal) {
  if (signal?.aborted) {
    const error = new Error('PDF generation was cancelled');
    error.name = 'AbortError';
    throw error;
  }

  if (deadline.remainingMs() <= 0) {
    throw new Error('PDF generation exceeded the safe execution budget');
  }
}

async function renderMessageHtml(
  message: CanonicalMessage,
  deadline: PdfDeadline,
  signal?: AbortSignal,
  mathBudget = { used: 0 }
) {
  assertDeadline(deadline, signal);
  const cls = message.role === 'user' ? 'msg user' : 'msg assistant';
  const renderedBlocks: string[] = [];
  for (const block of message.blocks) {
    assertDeadline(deadline, signal);
    if (block.type === 'markdown') {
      renderedBlocks.push(
        await markdownToAcademicHtml(block.markdown, () => {
          assertDeadline(deadline, signal);

          if (++mathBudget.used >
              PDF_RENDER_LIMITS.mathExpressionsPerDocument) {
            throw new PdfResourceLimitError(
              'Too many mathematical expressions'
            );
          }
        })
      );
    }
  }
  const bodyHtml = renderedBlocks.join('\n');
  assertDeadline(deadline, signal);
  return `<section class="${cls}"><div class="header">${message.role.toUpperCase()}</div><div class="body">${bodyHtml}</div></section>`;
}

export async function renderMessagesHtml(
  messages: CanonicalMessage[],
  deadline: PdfDeadline,
  concurrency = MESSAGE_RENDER_CONCURRENCY,
  renderMessage?: (
    message: CanonicalMessage,
    deadline: PdfDeadline,
    signal?: AbortSignal
  ) => Promise<string>,
  signal?: AbortSignal
) {
  const sections = new Array<string>(messages.length);
  const mathBudget = { used: 0 };
  let renderedBytes = 0;

  const render = renderMessage ?? ((
    message: CanonicalMessage,
    deadline: PdfDeadline,
    signal?: AbortSignal
  ) => renderMessageHtml(message, deadline, signal, mathBudget));
  let nextIndex = 0;
  const workerCount = Math.max(1, Math.min(concurrency, messages.length || 1));

  async function worker() {
    while (true) {
      assertDeadline(deadline, signal);
      const index = nextIndex++;
      if (index >= messages.length) return;
      const section = await render(messages[index], deadline, signal);

      renderedBytes += Buffer.byteLength(section);

      if (renderedBytes > PDF_RENDER_LIMITS.htmlBytes) {
        throw new PdfResourceLimitError('Rendered HTML exceeds budget');
      }

      sections[index] = section;
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return sections.join('\n');
}

export async function buildHtml(conv: CanonicalDocument, deadline: PdfDeadline, signal?: AbortSignal) {
  // faviconDataUrl no longer embedded in body — it's used in the PDF footerTemplate instead.
  assertDocumentBudget(conv);

  const messagesHtml = await renderMessagesHtml(conv.messages, deadline, MESSAGE_RENDER_CONCURRENCY, undefined, signal);
  assertDeadline(deadline, signal);

  // Minimal, performance-optimized HTML for PDF rendering:
  // NOTE: The pdf-footer is intentionally removed from HTML — branding is
  // injected via Puppeteer's footerTemplate which renders inside the @page
  // bottom margin. This guarantees zero content overlap on every page.
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';" />





  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(conv.title || 'ChatGPT Conversation Export')}</title>
  <style>
    ${messagesHtml.includes('math-engine-katex') ? getKatexCss() : ''}
    /* Minimal reset and system font stack to avoid external font loading */
    html,body{margin:0;padding:14px 18px 18px;color:#0b1220;font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, system-ui, sans-serif;font-size:13px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    a{color:inherit;text-decoration:none}
    /* Content container — max-width with auto side margins */
    .container{max-width:800px;margin:0 auto}
    header{margin-bottom:12px}
    .title{font-weight:700;font-size:18px;margin:0 0 6px}
    .meta{font-size:11px;color:#6b7280;margin-bottom:8px}
    .msg{padding:16px 16px 14px;margin-bottom:16px;border-left:4px solid #cbd5e1;border-radius:14px;background:#ffffff;box-shadow:0 1px 0 rgba(15,23,42,0.04)}
    .msg.user{border-left-color:#c7e0ff}
    .msg.user{background:#f8fbff}
    .msg.assistant{background:#ffffff}
    .msg .header{font-weight:700;font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:#64748b;margin-bottom:10px}
    .msg .body{font-size:13.5px;line-height:1.7;color:#0f172a;white-space:normal;overflow-wrap:anywhere;word-break:break-word}
    .msg .body :where(p,ul,ol,blockquote,pre,table,figure,h1,h2,h3,h4,h5,h6){margin:0 0 0.9em}
    .msg .body :where(p,ul,ol,blockquote,pre,table,figure,h1,h2,h3,h4,h5,h6):last-child{margin-bottom:0}
    .msg .body :where(ul,ol){padding-left:1.5em}
    .msg .body :where(li){margin:0.2em 0}
    .msg .body :where(pre){background:#f8fafc;color:#0b1220;padding:12px 14px;border-radius:10px;overflow:auto;font-size:12.5px;line-height:1.6;border:1px solid #e2e8f0;white-space:pre-wrap}
    .msg .body :where(code){font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;font-size:0.95em}
    .msg .body :where(blockquote){padding:12px 14px;border-left:3px solid #c7e0ff;color:#334155;background:#f8fbff;border-radius:0 10px 10px 0}
    .msg .body :where(table){border-collapse:collapse;width:100%;margin:1rem 0}
    .msg .body :where(th, td){padding:9px 10px;border:1px solid #e5e7eb;font-size:13px;vertical-align:top}
    .msg .body :where(hr){border:0;border-top:1px solid #e5e7eb;margin:1rem 0}
    .msg .body :where(.step-card){margin:1.75rem 0 1rem;padding:12px 14px;border-left:4px solid #2563eb;background:#f8fafc;border-radius:12px}
    .msg .body :where(.step-kicker){font-size:10px;letter-spacing:0.14em;text-transform:uppercase;font-weight:700;color:#2563eb;margin-bottom:6px}
    .msg .body :where(.step-title){font-size:15px;line-height:1.5;font-weight:600;color:#0f172a}
    .msg .body :where(.callout){margin:1rem 0;padding:10px 12px;border-radius:10px;background:#f8fafc;border:1px solid #e2e8f0}
    .msg .body :where(.callout-label){font-size:10px;letter-spacing:0.12em;text-transform:uppercase;font-weight:700;color:#64748b;margin-bottom:4px}
    .msg .body :where(.callout-body){font-size:13px;line-height:1.65;color:#0f172a}
    .msg .body :where(.math-block){background:#f8fafc;border:0;border-radius:12px;padding:16px 14px;margin:1rem 0;text-align:center;overflow-x:auto;break-inside:avoid;page-break-inside:avoid;font-size:1.15em}
    .msg .body :where(.math-block--result){border-color:#cbd5e1;background:#f1f5f9;box-shadow:inset 0 0 0 1px rgba(148,163,184,0.12)}
    .msg .body :where(.katex-display){margin:0;overflow-x:auto;page-break-inside:avoid;break-inside:avoid;font-size:1.1em}
    .msg .body :where(.katex,.katex *){word-break:normal;overflow-wrap:normal}
    .msg .body :where(.katex){white-space:nowrap;font-size:1em}
    .msg .body :where(.katex-display > .katex){display:block}
    .msg .body :where(pre,.katex-display,.math-block){break-inside:avoid;page-break-inside:avoid}
    .msg .body :where(h1,h2,h3,h4,h5,h6){break-after:avoid}
    .msg .body :where(tr){break-inside:avoid}
    .msg .body :where(thead){display:table-header-group}
    .msg .body :where(pre){overflow:visible;white-space:pre-wrap;overflow-wrap:anywhere}
    .msg .body :where(.math-block,.katex-display){overflow:visible}
    .msg .body :where(.katex-display > .katex){white-space:normal}
    .msg .body :where(.katex-display .base){white-space:nowrap}
    /* NOTE: No @page rule here — margins are controlled exclusively by Puppeteer's
       page.pdf() options so there is a single authoritative source of truth.
       The bottom margin is sized to exactly hold the footerTemplate height,
       guaranteeing content can never collide with the footer. */
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div class="title">${escapeHtml(conv.title || 'ChatGPT Conversation Export')}</div>
      <div class="meta">Generated: ${new Date().toISOString()} • Source: Shared ChatGPT link</div>
    </header>
    <main>
      ${messagesHtml}
    </main>
  </div>
</body>
</html>`;

  if (Buffer.byteLength(html) > PDF_RENDER_LIMITS.htmlBytes) {
    throw new PdfResourceLimitError('Rendered HTML exceeds budget');
  }

  return html;
}

export function getChromiumLaunchArgs(existingArgs: readonly string[] = []): string[] {
  const args = Array.from(new Set(existingArgs));
  if (!args.includes('--disable-dev-shm-usage')) {
    args.push('--disable-dev-shm-usage');
  }
  return args;
}

async function getLaunchOptions() {
  const configuredPath =
    process.env.CHROME_PATH ||
    process.env.PUPPETEER_EXECUTABLE_PATH ||
    '';

  if (cachedLaunchOptions?.configuredPath === configuredPath) {
    return cachedLaunchOptions.options;
  }

  let launchOptions: any = {
    defaultViewport: { width: 900, height: 1120 },
    timeout: 20_000,
    protocolTimeout: 55_000,
    args: getChromiumLaunchArgs()
  };

  if (configuredPath) {
    fs.accessSync(configuredPath, fs.constants.X_OK);

    launchOptions = {
      ...launchOptions,
      executablePath: configuredPath,
      headless: true
    };
  } else {
    // Prefer an installed browser locally. If none is found, Puppeteer uses the
    // compatible browser downloaded during dependency installation.
    const possible = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium-browser',
      '/usr/bin/chromium'
    ].filter(Boolean);

    let found: string | null = null;
    for (const p of possible) {
      try {
        if (p && fs.existsSync(p)) {
          found = p;
          break;
        }
      } catch {}
    }

    if (found) {
      launchOptions = { ...launchOptions, executablePath: found, headless: true };
    } else {
      launchOptions = { ...launchOptions, headless: true };
    }
  }

  cachedLaunchOptions = { options: launchOptions, configuredPath };
  return launchOptions;
}

async function getSharedBrowser(): Promise<Browser> {
  if (!sharedBrowserPromise) {
    const launching = (async () => {
      const launchOptions = await getLaunchOptions();
      const browser = await puppeteer.launch(launchOptions as any);

      browser.on('disconnected', () => {
        if (sharedBrowserPromise === launching) {
          sharedBrowserPromise = null;
        }
      });
      return browser;
    })();

    sharedBrowserPromise = launching;
  }

  const pending = sharedBrowserPromise;

  try {
    const browser = await pending;

    if (!browser.connected) {
      throw new Error('Chromium disconnected during initialization');
    }

    return browser;
  } catch (error) {
    if (sharedBrowserPromise === pending) {
      sharedBrowserPromise = null;
    }

    throw error;
  }
}

// Expose a helper to pre-warm the shared browser (launch in background)
export function prewarmBrowser() {
  // Kick off the sharedBrowserPromise but don't await it here
  try {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const p = getSharedBrowser();
    // intentionally not awaited
    return p;
  } catch (e) {
    return null;
  }
}

export function isAllowedPdfResource(url: string): boolean {
  return url.startsWith('data:') || url === 'about:blank';
}

export async function securePdfPage(page: Page): Promise<void> {
  await page.setJavaScriptEnabled(false);
  await page.setOfflineMode(true);

  page.on('request', (request) => {
    if (request.isInterceptResolutionHandled()) return;

    const operation = isAllowedPdfResource(request.url())
      ? request.continue()
      : request.abort('blockedbyclient');

    void operation.catch(() => {
      // The page may have closed during cancellation.
    });
  });

  await page.setRequestInterception(true);
}





export async function generatePdf(
  conv: CanonicalDocument,
  timeoutMs = 30000,
  deadline = createPdfDeadline(timeoutMs),
  signal?: AbortSignal,
  browserProvider: () => Promise<{
    createBrowserContext(): Promise<
      Pick<BrowserContext, 'newPage' | 'close'>
    >
  }> = getSharedBrowser
): Promise<
  { ok: true; buffer: Buffer; timing: PdfTiming } |
  { ok: false; reason: string; stage: PdfFailureStage; timing: PdfTiming }
> {
  const timing = defaultTiming();
  const start = Date.now();
  let page: Page | null = null;
  let context: Pick<BrowserContext, 'newPage' | 'close'> | null = null;
  let pageClosePromise: Promise<void> | null = null;
  let cleanupFailureReported = false;
  let stage: PdfFailureStage = 'html_generation';

  const validated = validateCanonicalDocument(conv);
  if (!validated.ok) {
    return {
      ok: false,
      reason: validated.message,
      stage,
      timing
    };
  }

  const reportCleanupFailure = (error: unknown) => {
    if (cleanupFailureReported) return;
    cleanupFailureReported = true;
    logSecurityEvent('error', 'PDF_GENERATION_FAILED', {
      stage: 'page_cleanup',
      errorType: error instanceof Error ? error.name : typeof error
    });
  };
  const closeOwnedPage = () => {
    if (pageClosePromise) return pageClosePromise;
    if (!context && !page) return Promise.resolve();

    const ownedContext = context;
    const ownedPage = page;

    context = null;
    page = null;

    pageClosePromise = Promise.resolve().then(async () => {
      if (ownedContext) {
        await ownedContext.close();
      } else if (ownedPage) {
        await ownedPage.close();
      }
    });

    return pageClosePromise;
  };

  const runWithDeadline = async <T>(
    operation: () => Promise<T>,
    operationStage: PdfFailureStage,
    cleanupLateResult?: (value: T) => Promise<void>,
    cleanupOnAbandon?: () => Promise<void>
  ): Promise<T> => {
    stage = operationStage;
    const remaining = deadline.remainingMs();
    assertDeadline(deadline, signal);

    let timer: ReturnType<typeof setTimeout> | undefined;
    let abortHandler: (() => void) | undefined;
    let abandoned = false;
    const operationPromise = Promise.resolve().then(() => {
      assertDeadline(deadline, signal);
      return operation();
    });
    const abandon = (error: Error, reject: (error: Error) => void) => {
      if (abandoned) return;
      abandoned = true;
      if (cleanupOnAbandon) {
        void Promise.resolve().then(cleanupOnAbandon).catch(reportCleanupFailure);
      }
      reject(error);
    };

    if (cleanupLateResult) {
      void operationPromise.then(
        async (value) => {
          if (abandoned) await cleanupLateResult(value);
        },
        () => undefined
      ).catch(reportCleanupFailure);
    }
    const deadlinePromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        abandon(new Error('PDF generation exceeded the safe execution budget'), reject);
      }, remaining);
    });
    const abortPromise = new Promise<never>((_, reject) => {
      if (!signal) return;
      const onAbort = () => {
        signal.removeEventListener('abort', onAbort);
        const error = new Error('PDF generation was cancelled');
        error.name = 'AbortError';
        abandon(error, reject);
      };
      abortHandler = onAbort;
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    });

    try {
      return await Promise.race([operationPromise, deadlinePromise, abortPromise]);
    } finally {
      if (timer) clearTimeout(timer);
      if (signal && abortHandler) signal.removeEventListener('abort', abortHandler);
    }
  };

  try {
    const htmlStart = Date.now();
    stage = 'html_generation';
    // Resolve favicon once (cached after first call) so footerTemplate can embed it.
    const faviconDataUrl = getFaviconDataUrl();
    const html = await buildHtml(validated.document, deadline, signal);
    timing.htmlGenerationMs = Date.now() - htmlStart;

    const launchStart = Date.now();
    const browser = await runWithDeadline(browserProvider, 'chromium_launch');
    timing.chromiumLaunchMs = Date.now() - launchStart;

    context = await runWithDeadline(
      () => browser.createBrowserContext(),
      'chromium_launch',
      async (lateContext) => {
        await lateContext.close();
      }
    );

    const ownedContext = context;

    page = await runWithDeadline(
      () => ownedContext.newPage(),
      'chromium_launch',
      async (latePage) => {
        await latePage.close();
      },
      closeOwnedPage
    );
    const ownedPage = page;
    if (!ownedPage) throw new Error('Chromium page was not created');

    await runWithDeadline(
      () => securePdfPage(ownedPage),
      'page_render',
      undefined,
      closeOwnedPage
    );





    const renderStart = Date.now();
    await runWithDeadline(() => ownedPage.setContent(html, {
      waitUntil: 'domcontentloaded',
      timeout: Math.max(1000, deadline.remainingMs())
    }), 'page_render', undefined, closeOwnedPage);
    timing.pageRenderMs = Date.now() - renderStart;

    await runWithDeadline(() => ownedPage.evaluate(async () => {
      if (document.fonts) {
        await document.fonts.ready;
        if (document.querySelector('.katex') &&
            !(await document.fonts.load('16px KaTeX_Main')).length) {
          throw new Error('KaTeX_Main unavailable in Chromium');
        }
      }
      const mathErrors = document.querySelectorAll('.katex-error, mjx-merror');
      if (mathErrors.length > 0) {
        throw new Error(`KaTeX failed to render ${mathErrors.length} expression(s)`);
      }
    }), 'page_render', undefined, closeOwnedPage);

    const pdfStart = Date.now();

    // Footer template: rendered inside the reserved margin-bottom zone by Chromium.
    // Because Chromium physically reserves the bottom margin for this template,
    // content is GUARANTEED to stop before the footer — no z-index tricks needed.
    // The favicon is embedded as a data-URL so no external fetch is required.
    const footerFaviconTag = faviconDataUrl
      ? `<img src="${faviconDataUrl}" style="width:14px;height:14px;border-radius:3px;opacity:0.55;flex-shrink:0" alt="" />`
      : '';

    // IMPORTANT: footerTemplate MUST use inline styles only (no class names).
    // The -webkit-print-color-adjust and font-size on the wrapper are required
    // for Chromium to render footer content correctly.
    const footerTemplate = `
      <div style="
        width: 100%;
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 5px 10mm 0 10mm;
        box-sizing: border-box;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        font-size: 9px;
        color: rgba(11,18,32,0.42);
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
        border-top: 0.5px solid rgba(11,18,32,0.10);
      ">
        <div style="display:flex;align-items:center;justify-content:space-between;width:100%;">
          <span style="display:inline-flex;align-items:center;gap:5px;">
            ${footerFaviconTag}
            <span style="font-weight:700;letter-spacing:0.08em;text-transform:uppercase;">GPT to PDF</span>
          </span>
          <span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;width:100%;gap:12px;font-size:8.5px;">
          <span style="display:flex;align-items:center;gap:4px;">
            <span>Made by</span>
            <a href="${creatorUrl}" style="color:#1D4ED8;font-weight:600;text-decoration:none;display:inline;"><span>${creatorName}</span></a>
          </span>
          <a href="${siteUrl}" style="color:rgba(11,18,32,0.42);text-decoration:none;display:inline;">${siteHost}</a>
        </div>
      </div>
    `;

    const pdf = await runWithDeadline(() => ownedPage.pdf({
      format: 'A4',
      printBackground: true,
      // top/left/right margins: content breathing room.
      // bottom: sized to hold the footerTemplate (≈20mm) including branding lines + spacing.
      // This is the ONLY margin declaration — the HTML has no @page rule.
      margin: { top: '14mm', bottom: '20mm', left: '10mm', right: '10mm' },
      scale: 0.95,
      preferCSSPageSize: false,
      displayHeaderFooter: true,
      timeout: Math.max(1000, Math.min(deadline.remainingMs(), 55_000)),
      // Header is empty — we only need the footer.
      headerTemplate: '<span></span>',
      footerTemplate
    }), 'pdf_generation', undefined, closeOwnedPage);
    timing.pdfGenerateMs = Date.now() - pdfStart;

    if (pdf.byteLength > PDF_RENDER_LIMITS.pdfBytes) {
      throw new PdfResourceLimitError('Generated PDF exceeds size budget');
    }

    await closeOwnedPage();

    return { ok: true, buffer: Buffer.from(pdf), timing };
  } catch (err: unknown) {
    try {
      await closeOwnedPage();
    } catch (cleanupError) {
      reportCleanupFailure(cleanupError);
    }

    const errorMessage = err instanceof Error ? err.message : String(err);
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      return { ok: false, reason: 'PDF generation was cancelled', stage: 'cancelled', timing };
    }

    if (err instanceof PdfResourceLimitError) {
      return {
        ok: false,
        reason: err.message,
        stage: 'resource_limit',
        timing
      };
    }

    const elapsed = Date.now() - start;
    if (elapsed > timeoutMs || errorMessage.includes('safe execution budget')) {
      return { ok: false, reason: 'PDF generation exceeded the safe execution budget', stage: 'deadline', timing };
    }

    return { ok: false, reason: errorMessage, stage, timing };
  }
}
