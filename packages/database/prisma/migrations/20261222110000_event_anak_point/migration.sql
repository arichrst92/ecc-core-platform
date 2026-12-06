-- Event anak + point CKids otomatis saat check-in (2026-12).
ALTER TABLE "event" ADD COLUMN "event_anak" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "event" ADD COLUMN "poin_anak" INTEGER;
ALTER TABLE "event" ADD COLUMN "poin_anak_via" TEXT[] DEFAULT ARRAY[]::TEXT[];
