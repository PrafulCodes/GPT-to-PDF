import {
  CANONICAL_DOCUMENT_LIMITS,
  validateCanonicalDocument,
  type CanonicalDocument
} from './canonical-document';
import {
  normalizeMarkdownSource,
  normalizeLatexDelimiters
} from './markdown-processing';

export const CLIENT_PROCESSING_BUDGETS = {
  responseBytes: 16 * 1024 * 1024,
  messages: 1000,
  textCharacters: 5 * 1024 * 1024,
  blocksPerMessage: 50,
  mathExpressions: 500,
  individualExpressionCharacters: 64 * 1024,
  preparedOutputBytes: 8 * 1024 * 1024,
  elapsedMs: 10_000
} as const;

export type PreparedDocument = {
  schemaVersion: 1;
  title: string;
  messages: Array<{
    role: 'user' | 'assistant' | 'system' | 'unknown';
    blocks: Array<{
      type: 'markdown';
      markdown: string;
      characteristics: {
        codeBlocks: number;
        tables: number;
        mathExpressions: number;
      };
    }>;
  }>;
  warnings: Array<{ code: string; message: string }>;
  characteristics: {
    messages: number;
    textCharacters: number;
    codeBlocks: number;
    tables: number;
    mathExpressions: number;
  };
  processing: {
    elapsedMs: number;
    coldWorkerInitializationMs?: number;
  };
};

export type ClientProcessingFailure =
  | {
      ok: false;
      code:
        | 'INVALID_CANONICAL_DOCUMENT'
        | 'UNSUPPORTED_SCHEMA'
        | 'RESOURCE_LIMIT_EXCEEDED'
        | 'UNSAFE_CONTENT'
        | 'WORKER_DEADLINE'
        | 'CANCELLED'
        | 'PROCESSING_FAILED';
      message: string;
    };

export type ClientProcessingResult =
  | { ok: true; document: PreparedDocument }
  | ClientProcessingFailure;

function protectCodeFences(source: string): { source: string; restore: (value: string) => string } {
  const code: string[] = [];
  const protectedSource = source.replace(/(```|~~~)[\s\S]*?\1/g, (value) => {
    const index = code.push(value) - 1;
    return `GPTPDFCODEBLOCK${index}END`;
  });
  return {
    source: protectedSource,
    restore: (value) => value.replace(/GPTPDFCODEBLOCK(\d+)END/g, (_match, index: string) =>
      code[Number(index)] || '')
  };
}

function escapeRawHtmlOutsideCode(source: string): string {
  const protectedCode = protectCodeFences(source);
  const noHtml = protectedCode.source
    .replace(/<(?:script|style|iframe|object|embed|svg|math|link|meta)[^>]*>[\s\S]*?<\/(?:script|style|iframe|object|embed|svg|math|link|meta)>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>\n]+>/g, '');
  return protectedCode.restore(noHtml);
}

function containsMarkdownImage(source: string): boolean {
  const protectedCode = protectCodeFences(source).source.replace(/`[^`\n]+`/g, '');
  return /!\[[^\]\n]*\]\([^) \n]+(?:\s+["'][^"']*["'])?\)/.test(protectedCode);
}

function safeMarkdownLinks(source: string): { source: string; unsafeLinkFound: boolean } {
  let unsafeLinkFound = false;
  const result = source.replace(/\[([^\]\n]{0,4096})\]\(([^)\n]{0,4096})\)/g, (_match, label: string, href: string) => {
    const trimmed = href.trim();
    if (/^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)) return `[${label}](${trimmed})`;
    unsafeLinkFound = true;
    return label;
  });
  return { source: result, unsafeLinkFound };
}

function extractMathExpressions(source: string): { expressions: number; unsafeMathFound: boolean } {
  const expressions: string[] = [];
  for (const match of source.matchAll(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g)) {
    expressions.push(match[0]);
  }
  for (const match of source.matchAll(/\\begin\{[A-Za-z*]+\}[\s\S]*?\\end\{[A-Za-z*]+\}/g)) {
    expressions.push(match[0]);
  }

  let unsafeMathFound = false;
  for (const expression of expressions) {
    if (
      /\\(?:href|url|includegraphics|input|read|write|openin|def|catcode)\b/i.test(expression)
      || expression.length > CLIENT_PROCESSING_BUDGETS.individualExpressionCharacters
    ) {
      unsafeMathFound = true;
    }
  }
  return { expressions: expressions.length, unsafeMathFound };
}

export function assessClientDocumentBudget(value: unknown): ClientProcessingResult | null {
  const validated = validateCanonicalDocument(value);
  if (!validated.ok) {
    return {
      ok: false,
      code: validated.code === 'unsupported-schema' ? 'UNSUPPORTED_SCHEMA' : 'INVALID_CANONICAL_DOCUMENT',
      message: validated.message
    };
  }

  const document = validated.document;
  if (document.messages.length > CLIENT_PROCESSING_BUDGETS.messages) {
    return { ok: false, code: 'RESOURCE_LIMIT_EXCEEDED', message: 'The document contains too many messages.' };
  }

  let textCharacters = 0;
  let blocks = 0;
  for (const message of document.messages) {
    if (message.blocks.length > CLIENT_PROCESSING_BUDGETS.blocksPerMessage) {
      return { ok: false, code: 'RESOURCE_LIMIT_EXCEEDED', message: 'A message contains too many content blocks.' };
    }
    blocks += message.blocks.length;
    for (const block of message.blocks) {
      if (block.type === 'markdown') textCharacters += block.markdown.length;
      if (textCharacters > CLIENT_PROCESSING_BUDGETS.textCharacters) {
        return { ok: false, code: 'RESOURCE_LIMIT_EXCEEDED', message: 'The document text exceeds the client processing budget.' };
      }
    }
  }

  if (blocks > CANONICAL_DOCUMENT_LIMITS.blocksPerMessage * 100) {
    return { ok: false, code: 'RESOURCE_LIMIT_EXCEEDED', message: 'The document contains too many content blocks.' };
  }
  return null;
}

export function prepareCanonicalDocument(
  value: unknown,
  startedAtMs = Date.now(),
  coldWorkerInitializationMs?: number
): ClientProcessingResult {
  const budgetFailure = assessClientDocumentBudget(value);
  if (budgetFailure) return budgetFailure;

  const document = value as CanonicalDocument;
  let textCharacters = 0;
  let codeBlocks = 0;
  let tables = 0;
  let mathExpressions = 0;
  let unsafeLinkFound = false;
  let unsafeMathFound = false;
  let imageReferenceFound = false;

  const preparedMessages: PreparedDocument['messages'] = [];

  for (const message of document.messages) {
    const preparedBlocks: PreparedDocument['messages'][number]['blocks'] = [];
    for (const block of message.blocks) {
      if (block.type !== 'markdown') continue;

      let markdown = normalizeMarkdownSource(block.markdown);
      markdown = normalizeLatexDelimiters(markdown);
      imageReferenceFound ||= containsMarkdownImage(markdown);
      markdown = escapeRawHtmlOutsideCode(markdown);

      const links = safeMarkdownLinks(markdown);
      markdown = links.source;
      unsafeLinkFound ||= links.unsafeLinkFound;

      const math = extractMathExpressions(markdown);
      mathExpressions += math.expressions;
      unsafeMathFound ||= math.unsafeMathFound;

      const messageCodeBlocks = (markdown.match(/```|~~~|\n    \S/g)?.length || 0);
      const messageTables = (markdown.match(/^\s*\|.+\|\s*$/gm)?.length || 0);
      codeBlocks += messageCodeBlocks;
      tables += messageTables;
      textCharacters += markdown.length;

      preparedBlocks.push({
        type: 'markdown',
        markdown,
        characteristics: {
          codeBlocks: messageCodeBlocks,
          tables: messageTables,
          mathExpressions: math.expressions
        }
      });
    }

    if (preparedBlocks.length > 0) preparedMessages.push({ role: message.role, blocks: preparedBlocks });
  }

  if (unsafeLinkFound || imageReferenceFound) {
    return {
      ok: false,
      code: 'UNSAFE_CONTENT',
      message: 'Unsupported or unsafe Markdown links or image references were found.'
    };
  }
  if (unsafeMathFound || mathExpressions > CLIENT_PROCESSING_BUDGETS.mathExpressions) {
    return {
      ok: false,
      code: 'RESOURCE_LIMIT_EXCEEDED',
      message: 'The mathematical content exceeds the client processing budget.'
    };
  }

  const elapsedMs = Date.now() - startedAtMs;
  if (elapsedMs > CLIENT_PROCESSING_BUDGETS.elapsedMs) {
    return { ok: false, code: 'WORKER_DEADLINE', message: 'Client document processing exceeded its deadline.' };
  }

  const prepared: PreparedDocument = {
    schemaVersion: 1,
    title: document.title,
    messages: preparedMessages,
    warnings: [
      ...document.warnings,
      { code: 'client-processing', message: 'Prepared locally; final PDF layout is not generated.' }
    ],
    characteristics: {
      messages: preparedMessages.length,
      textCharacters,
      codeBlocks,
      tables,
      mathExpressions
    },
    processing: {
      elapsedMs,
      ...(coldWorkerInitializationMs === undefined ? {} : { coldWorkerInitializationMs })
    }
  };

  const preparedJson = JSON.stringify(prepared);
  if (new TextEncoder().encode(preparedJson).byteLength > CLIENT_PROCESSING_BUDGETS.preparedOutputBytes) {
    return { ok: false, code: 'RESOURCE_LIMIT_EXCEEDED', message: 'The prepared document exceeds the client output budget.' };
  }

  return { ok: true, document: prepared };
}
