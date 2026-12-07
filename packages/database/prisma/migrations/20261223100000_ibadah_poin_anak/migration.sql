-- Ibadah anak: konfigurasi point CKids otomatis saat check-in (2026-12).
ALTER TABLE "ibadah" ADD COLUMN "poin_anak" INTEGER;
ALTER TABLE "ibadah" ADD COLUMN "poin_anak_scan" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ibadah" ADD COLUMN "poin_anak_self" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ibadah" ADD COLUMN "poin_anak_portal" BOOLEAN NOT NULL DEFAULT false;

-- Pertahankan perilaku sekarang untuk ibadah anak yang sudah ada:
-- +2 point saat check-in di meja CKids / scan petugas; self check-in → ambil di stall.
UPDATE "ibadah" SET "poin_anak" = 2 WHERE "is_kids_ibadah" = true;
