-- Rincian batal event (2026-12): Batal Mandiri (SELF) & Dibatalkan Admin (ADMIN).
-- Data lama tanpa cancel_reason diisi dari riwayat audit. Tidak mengubah status.

-- Dibatalkan sendiri / keluarga (app / Els App web).
UPDATE "event_participation" p
SET "cancel_reason" = 'SELF'
WHERE p."status" = 'BATAL'
  AND p."cancel_reason" IS NULL
  AND EXISTS (
    SELECT 1 FROM "audit_log" a
    WHERE a."resource" = 'event_participation'
      AND a."resource_id" = p."id"
      AND (
        a."resource_label" LIKE 'Self-cancel:%'
        OR a."resource_label" LIKE 'Family-cancel:%'
        OR a."resource_label" LIKE 'Batal tiket:%'
        OR a."metadata"->>'kind' IN ('event-family-cancel', 'event-ticket-self-cancel')
      )
  );

-- Diubah menjadi Batal oleh admin di Portal.
UPDATE "event_participation" p
SET "cancel_reason" = 'ADMIN'
WHERE p."status" = 'BATAL'
  AND p."cancel_reason" IS NULL
  AND EXISTS (
    SELECT 1 FROM "audit_log" a
    WHERE a."resource" = 'event_participation'
      AND a."resource_id" = p."id"
      AND a."action" = 'UPDATE'
      AND a."after"->>'status' = 'BATAL'
  );
