-- Ucapan ulang tahun sebagai Announcement pribadi (bisa dibuka dari notifikasi / push).
ALTER TABLE "announcement" ADD COLUMN "sumber" VARCHAR(12) NOT NULL DEFAULT 'PORTAL';
CREATE INDEX "announcement_sumber_idx" ON "announcement"("sumber");
