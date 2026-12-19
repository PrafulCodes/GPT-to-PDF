import { db } from '@repo/db';
import { logSecurityEvent } from './security';

export type PdfGenerationStats = {
  pdfGeneratedCount: number;
  pdfGeneratedBytes: number;
};

type CounterRow = {
  totalCount: bigint;
  totalBytes: bigint;
};

type CounterQuery = (
  sql: TemplateStringsArray,
  ...values: unknown[]
) => Promise<CounterRow[]>;

export function bytesToMegabytes(bytes: number) {
  return bytes / 1_000_000;
}

function normalizeCounter(
  row?: CounterRow
): PdfGenerationStats | null {
  if (!row) return null;

  const count = Number(row.totalCount);
  const bytes = Number(row.totalBytes);

  if (
    !Number.isSafeInteger(count) ||
    !Number.isSafeInteger(bytes) ||
    count < 0 ||
    bytes < 0
  ) {
    throw new Error('Invalid persistent PDF counter');
  }

  return {
    pdfGeneratedCount: count,
    pdfGeneratedBytes: bytes
  };
}

export function createPdfStatsStore(query: CounterQuery) {
  return {
    async read(): Promise<PdfGenerationStats | null> {
      const rows = await query`
        SELECT "totalCount", "totalBytes"
        FROM "PdfCounter"
        WHERE "id" = 1
      `;

      return normalizeCounter(rows[0]);
    },

    async increment(
      pdfBytes: number
    ): Promise<PdfGenerationStats | null> {
      if (!Number.isSafeInteger(pdfBytes) || pdfBytes <= 0) {
        throw new Error('Invalid PDF byte size');
      }

      const rows = await query`
        WITH updated AS (
          UPDATE "PdfCounter"
          SET
            "totalCount" = "totalCount" + 1,
            "totalBytes" = "totalBytes" + ${BigInt(pdfBytes)},
            "newExports" = "newExports" + 1,
            "updatedAt" = NOW()
          WHERE "id" = 1
          RETURNING
            "totalCount",
            "totalBytes",
            "newExports"
        ),
        checkpoint AS (
          INSERT INTO "PdfCounterCheckpoint" (
            "totalCount",
            "totalBytes",
            "newExports"
          )
          SELECT
            "totalCount",
            "totalBytes",
            "newExports"
          FROM updated
          WHERE MOD("newExports", 10) = 0
          RETURNING "totalCount"
        )
        SELECT "totalCount", "totalBytes"
        FROM updated
      `;

      return normalizeCounter(rows[0]);
    }
  };
}

const store = createPdfStatsStore(
  (sql, ...values) =>
    db.$queryRaw<CounterRow[]>(sql, ...values)
);

export async function getPdfGenerationStats():
Promise<PdfGenerationStats | null> {
  if (!process.env.DATABASE_URL) return null;

  try {
    return await store.read();
  } catch (error) {
    logSecurityEvent('error', 'BACKGROUND_OPERATION_FAILED', {
      operation: 'pdf_stats_read',
      errorType: error instanceof Error ? error.name : typeof error
    });

    return null;
  }
}

export async function incrementPdfGenerationStats(
  pdfBytes: number
): Promise<PdfGenerationStats | null> {
  if (!process.env.DATABASE_URL) return null;

  try {
    return await store.increment(pdfBytes);
  } catch (error) {
    logSecurityEvent('error', 'COUNTER_INCREMENT_FAILED', {
      source: 'postgresql',
      errorType: error instanceof Error ? error.name : typeof error
    });

    return null;
  }
}
