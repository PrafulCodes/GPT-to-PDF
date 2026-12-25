import { load } from 'cheerio';
import {
  parseChatHtmlDetailed,
  type ParseChatOptions,
  type ParseChatResult,
  type PageClassification,
  type ConversationStats,
  getConversationStats
} from './parse-chat';
import {
  CANONICAL_DOCUMENT_SCHEMA_VERSION,
  type CanonicalDocument,
  type CanonicalMessage,
  type DocumentWarning
} from './canonical-document';
import { normalizeMarkdownSource, normalizeLatexDelimiters } from './markdown-processing';

export type ChatGptSourceAdapterResult =
  | {
      ok: true;
      classification: 'VALID_CONVERSATION';
      document: CanonicalDocument;
      diagnostics: Extract<ParseChatResult, { ok: true }>['diagnostics'];
      warnings: DocumentWarning[];
      stats: ConversationStats;
    }
  | {
      ok: false;
      classification: Exclude<PageClassification, 'VALID_CONVERSATION'>;
      errorCode: Extract<ParseChatResult, { ok: false }>['errorCode'];
      message: string;
      diagnostics: Extract<ParseChatResult, { ok: false }>['diagnostics'];
    };

export function sanitizeMessageHtml(html: string): string {
  if (!html) return '';
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '')
    .replace(/<(?:meta|link|canvas|template)[^>]*>/gi, '')
    .replace(/(?:<br\s*\/?>\s*){3,}/gi, '<br/><br/>')
    .replace(/(?:\s*<p>\s*(?:&nbsp;|<br\s*\/?>|\s)*<\/p>\s*)+/gi, '')
    .trim();
}

export function restoreRenderedMathSource(html: string): string {
  if (!html) return '';
  const $ = load(`<div id="root">${html}</div>`, undefined, false);
  const root = $('#root');

  root.find('.katex-display').each((_, element) => {
    const source = $(element).find('annotation[encoding="application/x-tex"]').first().text();
    if (source) $(element).replaceWith(`$$${source}$$`);
  });
  root.find('.katex').each((_, element) => {
    if ($(element).closest('.katex-display').length > 0) return;
    const source = $(element).find('annotation[encoding="application/x-tex"]').first().text();
    if (source) $(element).replaceWith(`$${source}$`);
  });
  root.find('.MathJax_Display, .MathJax').each((_, element) => {
    const source = $(element).find('annotation[encoding="application/x-tex"]').first().text();
    if (source) $(element).replaceWith($(element).hasClass('MathJax_Display') ? `$$${source}$$` : `$${source}$`);
  });
  root.find('math, annotation, semantics').remove();
  return root.html()?.trim() || '';
}

function collectMarkdownFromNode(node: any, $: ReturnType<typeof load>, state?: { orderedIndex: number }): string {
  if (!node) return '';
  if (node.type === 'text') return node.data || '';
  if (node.type !== 'tag') return '';

  const tagName = String(node.tagName || '').toLowerCase();
  if (/^(script|style|noscript|iframe|svg|canvas|template|meta|link)$/.test(tagName)) return '';

  const childNodes = $(node).contents().toArray();
  const children = childNodes.map((child) => collectMarkdownFromNode(child, $, state)).filter(Boolean);
  const joinedChildren = children.join('');

  switch (tagName) {
    case 'br':
      return '\n';
    case 'p':
    case 'div':
    case 'section':
    case 'article':
    case 'header':
    case 'footer':
    case 'main':
      return `${joinedChildren}\n\n`;
    case 'strong':
    case 'b':
      return `**${joinedChildren.trim()}**`;
    case 'em':
    case 'i':
      return `*${joinedChildren.trim()}*`;
    case 'code':
      return `\`${joinedChildren.trim()}\``;
    case 'pre': {
      const codeText = $(node).find('code').first().text() || $(node).text() || '';
      const normalized = normalizeMarkdownSource(codeText);
      return `\n\n\`\`\`\n${normalized}\n\`\`\`\n\n`;
    }
    case 'blockquote':
      return `\n\n${joinedChildren.split('\n').map((line) => (line.trim() ? `> ${line}` : '>')).join('\n')}\n\n`;
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      const level = Number(tagName.slice(1));
      return `\n\n${'#'.repeat(Math.min(Math.max(level, 1), 6))} ${joinedChildren.trim()}\n\n`;
    }
    case 'li':
      return `${joinedChildren.trim()}\n`;
    case 'ul':
      return `\n${$(node).children('li').toArray().map((li) => `- ${collectMarkdownFromNode(li, $, state).trim()}`).join('\n')}\n\n`;
    case 'ol': {
      let index = 1;
      const items = $(node).children('li').toArray().map((li) => `${index++}. ${collectMarkdownFromNode(li, $, state).trim()}`);
      return `\n${items.join('\n')}\n\n`;
    }
    case 'table': {
      const rows = $(node).find('tr').toArray();
      if (rows.length === 0) return `${joinedChildren}\n\n`;
      const lines = rows.map((row) => {
        const cells = $(row).children('th,td').toArray()
          .map((cell) => collectMarkdownFromNode(cell, $, state).trim().replace(/\n+/g, ' '));
        return `| ${cells.join(' | ')} |`;
      });
      if (lines.length > 1) {
        const separator = `| ${$(rows[0]).children('th,td').toArray().map(() => '---').join(' | ')} |`;
        lines.splice(1, 0, separator);
      }
      return `\n\n${lines.join('\n')}\n\n`;
    }
    case 'td':
    case 'th':
      return joinedChildren.replace(/\s+/g, ' ').trim();
    case 'a':
      {
        const href = String($(node).attr('href') || '').trim();
        let safeHref = '';
        try {
          const parsed = new URL(href, 'https://chatgpt.invalid');
          if (
            ['http:', 'https:', 'mailto:'].includes(parsed.protocol)
            && !href.startsWith('//')
            && !(href.startsWith('/') && parsed.origin === 'https://chatgpt.invalid')
          ) {
            safeHref = parsed.toString();
          }
        } catch {
          safeHref = '';
        }
        const label = joinedChildren.trim();
        return safeHref ? `[${label}](${safeHref})` : label;
      }
    default:
      return joinedChildren;
  }
}

export function chatGptHtmlToMarkdown(html: string): string {
  if (!html) return '';
  const restored = restoreRenderedMathSource(html.replace(/<img[\s\S]*?>/gi, ''));
  const cleaned = sanitizeMessageHtml(restored);
  const $ = load(`<div id="root">${cleaned}</div>`, undefined, false);
  const root = $('#root');
  const parts = root.contents().toArray().map((node) => collectMarkdownFromNode(node, $)).join('');
  const markdown = normalizeMarkdownSource(parts).replace(/\n{3,}/g, '\n\n').trim();
  return normalizeLatexDelimiters(markdown);
}

export function chatGptSourceToCanonicalDocument(
  title: string,
  sourceMessages: Array<{ role: 'user' | 'assistant' | 'system' | 'unknown'; html: string }>,
  sourceWarnings: string[] = []
): CanonicalDocument {
  const messages: CanonicalMessage[] = sourceMessages
    .map((message) => {
      const raw = chatGptHtmlToMarkdown(message.html);
      const markdown = message.role === 'assistant'
        ? raw.replace(/^Log in to view this content\.(?=#{1,6}\s)/, '')
        : raw;
      return {
        role: message.role,
        blocks: markdown ? [{ type: 'markdown' as const, markdown }] : []
      };
    })
    .filter((message) => message.blocks.length > 0);

  const warnings: DocumentWarning[] = sourceWarnings.map((message) => {
    if (/role/i.test(message)) return { code: 'role-unknown' as const, message };
    if (/partial|candidate/i.test(message)) return { code: 'partial-extraction' as const, message };
    return { code: 'unsupported-content' as const, message };
  });
  if (sourceMessages.some((message) => /<img\b/i.test(message.html))) {
    warnings.push({
      code: 'media-reference',
      message: 'Media references are present but real image retrieval is not enabled.'
    });
  }

  return {
    schemaVersion: CANONICAL_DOCUMENT_SCHEMA_VERSION,
    title,
    messages,
    warnings
  };
}

export function parseChatGptSourceDetailed(
  html: string,
  options: ParseChatOptions = {}
): ChatGptSourceAdapterResult {
  const parsed = parseChatHtmlDetailed(html, options);
  if (!parsed.ok) {
    return {
      ok: false,
      classification: parsed.classification,
      errorCode: parsed.errorCode,
      message: parsed.message,
      diagnostics: parsed.diagnostics
    };
  }

  return {
    ok: true,
    classification: 'VALID_CONVERSATION',
    document: chatGptSourceToCanonicalDocument(
      parsed.conversation.title,
      parsed.conversation.messages,
      parsed.warnings
    ),
    stats: getConversationStats(parsed.conversation.messages),
    diagnostics: parsed.diagnostics,
    warnings: [
      ...parsed.warnings.map((message) => {
        if (/role/i.test(message)) return { code: 'role-unknown' as const, message };
        if (/partial|candidate/i.test(message)) return { code: 'partial-extraction' as const, message };
        return { code: 'unsupported-content' as const, message };
      })
    ]
  };
}
