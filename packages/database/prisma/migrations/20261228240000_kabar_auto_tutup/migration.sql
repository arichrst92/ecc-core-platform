-- Kabar Jemaat: tutup otomatis + pengingat (2026-12)
ALTER TABLE "kabar_jemaat"
  ADD COLUMN "aktif_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "pengingat_at" TIMESTAMP(3),
  ADD COLUMN "ditutup_otomatis" BOOLEAN NOT NULL DEFAULT false;

-- Aktivitas terakhir kabar yang sudah ada = terbaru dari kirim / didoakan / dikunjungi / catatan.
UPDATE "kabar_jemaat" k SET "aktif_at" = GREATEST(
  k."created_at",
  COALESCE(k."didoakan_at", k."created_at"),
  COALESCE(k."dikunjungi_at", k."created_at"),
  COALESCE((SELECT MAX(c."created_at") FROM "kabar_catatan" c WHERE c."kabar_id" = k."id"), k."created_at")
);

CREATE INDEX "kabar_jemaat_ditutup_at_aktif_at_idx" ON "kabar_jemaat"("ditutup_at", "aktif_at");
