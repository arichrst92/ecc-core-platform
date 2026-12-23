-- Approval perubahan homecell & zona dari Portal (2026-12).
-- Admin Portal tanpa akses approval → perubahan disimpan sebagai pengajuan;
-- approver (Role Access "Approval Homecell & Zona") menyetujui / menolak.
CREATE TABLE "homecell_change_request" (
  "id" UUID NOT NULL,
  "entity" VARCHAR(10) NOT NULL,
  "action" VARCHAR(10) NOT NULL,
  "target_id" UUID,
  "target_nama" VARCHAR(200) NOT NULL,
  "cabang_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  "payload" JSONB,
  "before" JSONB,
  "status" VARCHAR(12) NOT NULL DEFAULT 'PENDING',
  "requested_by_id" UUID,
  "decided_by_id" UUID,
  "decided_at" TIMESTAMP(3),
  "catatan" TEXT,
  "result_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "homecell_change_request_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "homecell_change_request_status_created_at_idx" ON "homecell_change_request"("status", "created_at");
CREATE INDEX "homecell_change_request_entity_target_id_idx" ON "homecell_change_request"("entity", "target_id");
CREATE INDEX "homecell_change_request_requested_by_id_idx" ON "homecell_change_request"("requested_by_id");
