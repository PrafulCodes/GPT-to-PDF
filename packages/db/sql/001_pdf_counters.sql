BEGIN;

CREATE TABLE IF NOT EXISTS "PdfCounter" (
    "id" INTEGER PRIMARY KEY CHECK ("id" = 1),
    "totalCount" BIGINT NOT NULL CHECK ("totalCount" >= 0),
    "totalBytes" BIGINT NOT NULL CHECK ("totalBytes" >= 0),
    "newExports" BIGINT NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "PdfCounterCheckpoint" (
    "totalCount" BIGINT PRIMARY KEY,
    "totalBytes" BIGINT NOT NULL,
    "newExports" BIGINT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW()
);

INSERT INTO "PdfCounter" (
    "id", "totalCount", "totalBytes", "newExports"
)
VALUES (1, 33701, 38454008902, 0)
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "PdfCounterCheckpoint" (
    "totalCount", "totalBytes", "newExports"
)
SELECT "totalCount", "totalBytes", "newExports"
FROM "PdfCounter"
WHERE "id" = 1 AND "newExports" = 0
ON CONFLICT ("totalCount") DO NOTHING;

COMMIT;
