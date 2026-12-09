export const CANONICAL_DOCUMENT_SCHEMA_VERSION = 1 as const;

export type CanonicalMessageRole = 'user' | 'assistant' | 'system' | 'unknown';

export type MediaReference = {
  type: 'image';
  opaqueId: string;
  provider: 'chatgpt';
  alternativeText?: string;
  declaredWidth?: number;
  declaredHeight?: number;
  availability: 'unknown' | 'available' | 'unavailable';
};

export type CanonicalContentBlock =
  | {
      type: 'markdown';
      markdown: string;
    }
  | {
      type: 'media';
      media: MediaReference;
    };

export type CanonicalMessage = {
  role: CanonicalMessageRole;
  blocks: CanonicalContentBlock[];
};

export type DocumentWarningCode =
  | 'role-unknown'
  | 'partial-extraction'
  | 'unsupported-content'
  | 'media-reference';

export type DocumentWarning = {
  code: DocumentWarningCode;
  message: string;
};

export type CanonicalDocument = {
  schemaVersion: typeof CANONICAL_DOCUMENT_SCHEMA_VERSION;
  title: string;
  messages: CanonicalMessage[];
  warnings: DocumentWarning[];
};

export const CANONICAL_DOCUMENT_LIMITS = {
  titleCharacters: 2048,
  messages: 10_000,
  blocksPerMessage: 100,
  markdownCharactersPerBlock: 8 * 1024 * 1024,
  markdownCharactersPerDocument: 50 * 1024 * 1024,
  mediaReferences: 1000,
  opaqueIdCharacters: 512,
  alternativeTextCharacters: 4096,
  warnings: 100,
  warningMessageCharacters: 4096
} as const;

export type CanonicalValidationResult =
  | { ok: true; document: CanonicalDocument }
  | { ok: false; code: 'unsupported-schema' | 'invalid-document'; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  allowedKeys: readonly string[]
): boolean {
  return Object.keys(value).every((key) => allowedKeys.includes(key));
}

function isSafeOpaqueId(value: string): boolean {
  return !/[\u0000-\u001F\u007F]/.test(value);
}

export function validateCanonicalDocument(value: unknown): CanonicalValidationResult {
  if (!isRecord(value)) {
    return { ok: false, code: 'invalid-document', message: 'Canonical document must be an object.' };
  }
  if (!hasOnlyKeys(value, ['schemaVersion', 'title', 'messages', 'warnings'])) {
    return { ok: false, code: 'invalid-document', message: 'Canonical document contains unexpected properties.' };
  }
  if (value.schemaVersion !== CANONICAL_DOCUMENT_SCHEMA_VERSION) {
    return { ok: false, code: 'unsupported-schema', message: 'Unsupported canonical document schema version.' };
  }
  if (
    typeof value.title !== 'string'
    || value.title.length > CANONICAL_DOCUMENT_LIMITS.titleCharacters
    || !Array.isArray(value.messages)
    || value.messages.length === 0
    || value.messages.length > CANONICAL_DOCUMENT_LIMITS.messages
    || !Array.isArray(value.warnings)
  ) {
    return { ok: false, code: 'invalid-document', message: 'Canonical document fields are missing or exceed limits.' };
  }

  let markdownCharacters = 0;
  let mediaReferences = 0;

  for (const rawMessage of value.messages) {
    if (!isRecord(rawMessage) || !Array.isArray(rawMessage.blocks)) {
      return { ok: false, code: 'invalid-document', message: 'Canonical messages must contain block arrays.' };
    }
    if (!hasOnlyKeys(rawMessage, ['role', 'blocks'])) {
      return { ok: false, code: 'invalid-document', message: 'Canonical message contains unexpected properties.' };
    }
    if (
      !['user', 'assistant', 'system', 'unknown'].includes(String(rawMessage.role))
      || rawMessage.blocks.length > CANONICAL_DOCUMENT_LIMITS.blocksPerMessage
    ) {
      return { ok: false, code: 'invalid-document', message: 'Canonical message role or block count is invalid.' };
    }

    for (const rawBlock of rawMessage.blocks) {
      if (!isRecord(rawBlock)) {
        return { ok: false, code: 'invalid-document', message: 'Canonical content blocks must be objects.' };
      }
      if (rawBlock.type === 'markdown') {
        if (!hasOnlyKeys(rawBlock, ['type', 'markdown'])) {
          return { ok: false, code: 'invalid-document', message: 'Markdown block contains unexpected properties.' };
        }
        if (typeof rawBlock.markdown !== 'string') {
          return { ok: false, code: 'invalid-document', message: 'Markdown blocks must contain strings.' };
        }
        if (
          rawBlock.markdown.length > CANONICAL_DOCUMENT_LIMITS.markdownCharactersPerBlock
          || rawBlock.markdown.includes('\u0000')
        ) {
          return { ok: false, code: 'invalid-document', message: 'A canonical Markdown block exceeds the size limit.' };
        }
        markdownCharacters += rawBlock.markdown.length;
      } else if (rawBlock.type === 'media') {
        const media = rawBlock.media;
        if (
          isRecord(media)
          && !hasOnlyKeys(media, [
            'type',
            'provider',
            'opaqueId',
            'alternativeText',
            'declaredWidth',
            'declaredHeight',
            'availability'
          ])
        ) {
          return { ok: false, code: 'invalid-document', message: 'Media reference contains unexpected properties.' };
        }
        if (
          !isRecord(media)
          || media.type !== 'image'
          || media.provider !== 'chatgpt'
          || typeof media.opaqueId !== 'string'
          || media.opaqueId.length === 0
          || media.opaqueId.length > CANONICAL_DOCUMENT_LIMITS.opaqueIdCharacters
          || !isSafeOpaqueId(media.opaqueId)
          || !['unknown', 'available', 'unavailable'].includes(String(media.availability))
        ) {
          return { ok: false, code: 'invalid-document', message: 'Media reference metadata is invalid.' };
        }
        if (
          media.alternativeText !== undefined
          && (
            typeof media.alternativeText !== 'string'
            || media.alternativeText.length > CANONICAL_DOCUMENT_LIMITS.alternativeTextCharacters
          )
        ) {
          return { ok: false, code: 'invalid-document', message: 'Media alternative text is invalid.' };
        }
        for (const dimension of [media.declaredWidth, media.declaredHeight]) {
          if (
            dimension !== undefined
            && (
              typeof dimension !== 'number'
              || !Number.isSafeInteger(dimension)
              || dimension < 1
            )
          ) {
            return { ok: false, code: 'invalid-document', message: 'Media dimensions are invalid.' };
          }
        }
        mediaReferences += 1;
      } else {
        return { ok: false, code: 'invalid-document', message: 'Unknown canonical content block type.' };
      }
    }
  }

  if (
    markdownCharacters > CANONICAL_DOCUMENT_LIMITS.markdownCharactersPerDocument
    || mediaReferences > CANONICAL_DOCUMENT_LIMITS.mediaReferences
  ) {
    return { ok: false, code: 'invalid-document', message: 'Canonical document complexity exceeds limits.' };
  }

  if (value.warnings.length > CANONICAL_DOCUMENT_LIMITS.warnings) {
    return { ok: false, code: 'invalid-document', message: 'Canonical warning count exceeds the limit.' };
  }

  for (const warning of value.warnings) {
    if (
      !isRecord(warning)
      || typeof warning.message !== 'string'
      || warning.message.length > CANONICAL_DOCUMENT_LIMITS.warningMessageCharacters
      || !hasOnlyKeys(warning, ['code', 'message'])
      || !['role-unknown', 'partial-extraction', 'unsupported-content', 'media-reference'].includes(String(warning.code))
    ) {
      return { ok: false, code: 'invalid-document', message: 'Canonical document warning is invalid.' };
    }
  }

  return { ok: true, document: value as unknown as CanonicalDocument };
}
