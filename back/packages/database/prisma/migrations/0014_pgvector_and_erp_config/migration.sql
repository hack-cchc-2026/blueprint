-- Enable pgvector extension for native vector similarity search
CREATE EXTENSION IF NOT EXISTS vector;

-- Persist per-project ERP connection configuration for SaaS onboarding
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "erpConfigJson" JSONB;

-- Multi-tenant Vector Knowledge Base (RAG memory for all platform interactions)
CREATE TABLE IF NOT EXISTS "VectorDocument" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "metadataJson" JSONB,
    "embeddingModel" TEXT NOT NULL DEFAULT 'text-embedding-3-small',
    "embedding" vector(1536),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VectorDocument_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "VectorDocument_tenantId_sourceType_sourceId_key"
    ON "VectorDocument"("tenantId", "sourceType", "sourceId");

CREATE INDEX IF NOT EXISTS "VectorDocument_tenantId_sourceType_idx"
    ON "VectorDocument"("tenantId", "sourceType");

CREATE INDEX IF NOT EXISTS "VectorDocument_tenantId_projectId_idx"
    ON "VectorDocument"("tenantId", "projectId");

CREATE INDEX IF NOT EXISTS "VectorDocument_embedding_idx"
    ON "VectorDocument" USING hnsw ("embedding" vector_cosine_ops);

ALTER TABLE "VectorDocument"
    DROP CONSTRAINT IF EXISTS "VectorDocument_tenantId_fkey",
    ADD CONSTRAINT "VectorDocument_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "VectorDocument"
    DROP CONSTRAINT IF EXISTS "VectorDocument_tenantId_projectId_fkey",
    ADD CONSTRAINT "VectorDocument_tenantId_projectId_fkey"
    FOREIGN KEY ("tenantId", "projectId") REFERENCES "Project"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
