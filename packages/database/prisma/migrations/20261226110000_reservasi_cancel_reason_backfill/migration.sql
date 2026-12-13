-- ============================================================
-- Reservasi ibadah: rincian batal yang sama (2026-12).
-- ============================================================

-- Ibadah ditiadakan admin.
UPDATE "reservasi"
SET "cancel_reason" = 'TIADA'
WHERE "status" = 'CANCEL'
  AND "cancel_reason" IS NULL
  AND "catatan" LIKE '[Ibadah ditiadakan]%';

-- Dibatalkan sendiri (app): per reservasi.
UPDATE "reservasi" r
SET "cancel_reason" = 'SELF'
WHERE r."status" = 'CANCEL'
  AND r."cancel_reason" IS NULL
  AND EXISTS (
    SELECT 1 FROM "audit_log" a
    WHERE a."resource" = 'reservasi'
      AND a."resource_id" = r."id"
      AND (
        a."resource_label" LIKE 'Mobile cancel:%'
        OR a."resource_label" LIKE 'Batal reservasi mandiri:%'
        OR a."metadata"->>'kind' IN ('self-reserve-cancel', 'self-checkin-cancel')
      )
  );

-- Dibatalkan sendiri (app, beberapa anggota sekaligus): audit per ibadah + tanggal + daftar jemaat.
UPDATE "reservasi" r
SET "cancel_reason" = 'SELF'
WHERE r."status" = 'CANCEL'
  AND r."cancel_reason" IS NULL
  AND EXISTS (
    SELECT 1 FROM "audit_log" a
    WHERE a."resource" = 'reservasi'
      AND a."metadata"->>'kind' = 'self-reserve-cancel'
      AND a."metadata"->>'ibadahId' = r."ibadah_id"::text
      AND a."metadata"->>'tanggal' = to_char(r."tanggal_ibadah", 'YYYY-MM-DD')
      AND (a."metadata"->'jemaatIds') ? r."jemaat_id"::text
  );

-- Diubah menjadi Batal oleh admin di Portal.
UPDATE "reservasi" r
SET "cancel_reason" = 'ADMIN'
WHERE r."status" = 'CANCEL'
  AND r."cancel_reason" IS NULL
  AND EXISTS (
    SELECT 1 FROM "audit_log" a
    WHERE a."resource" = 'reservasi'
      AND a."resource_id" = r."id"
      AND a."action" = 'UPDATE'
      AND a."after"->>'status' = 'CANCEL'
  );
