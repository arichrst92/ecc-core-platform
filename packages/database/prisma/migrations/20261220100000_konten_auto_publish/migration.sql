-- News & Renungan: terbit otomatis sesuai tanggal (2026-12). Data lama = false (tidak berubah).
ALTER TABLE "konten" ADD COLUMN IF NOT EXISTS "auto_publish" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "konten_auto_publish_tanggal_idx" ON "konten"("auto_publish", "tanggal");
