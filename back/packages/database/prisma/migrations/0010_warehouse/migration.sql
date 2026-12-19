ALTER TABLE "InventoryStock" ADD COLUMN "pendingErpReceiptQty" DOUBLE PRECISION NOT NULL DEFAULT 0;

CREATE TABLE "InternalDispatch" (
    "id" TEXT PRIMARY KEY,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "front" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "quantity" DECIMAL(15,3) NOT NULL,
    "fulfilledQty" DECIMAL(15,3) NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "lastFolio" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "InternalDispatch_balance" CHECK ("quantity" > 0 AND "fulfilledQty" BETWEEN 0 AND "quantity"),
    CONSTRAINT "InternalDispatch_tenantId_projectId_resourceId_fkey"
        FOREIGN KEY ("tenantId", "projectId", "resourceId")
        REFERENCES "ResourceItem"("tenantId", "projectId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "InternalDispatch_tenantId_projectId_createdAt_idx"
    ON "InternalDispatch"("tenantId", "projectId", "createdAt");
