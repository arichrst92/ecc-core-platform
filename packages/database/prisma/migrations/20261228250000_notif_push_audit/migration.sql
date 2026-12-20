-- Audit push notifikasi (2.5.2): jenis notifikasi baru untuk kejadian yang belum diberitahukan.
ALTER TYPE "in_app_notif_type" ADD VALUE IF NOT EXISTS 'IBADAH_CANCELLED';
ALTER TYPE "in_app_notif_type" ADD VALUE IF NOT EXISTS 'EVENT_UPDATED';
ALTER TYPE "in_app_notif_type" ADD VALUE IF NOT EXISTS 'EVENT_ONLINE_OPEN';
ALTER TYPE "in_app_notif_type" ADD VALUE IF NOT EXISTS 'MINISTRY_DUTY_REMINDER';
ALTER TYPE "in_app_notif_type" ADD VALUE IF NOT EXISTS 'HOMECELL_MEETING_REMINDER';
ALTER TYPE "in_app_notif_type" ADD VALUE IF NOT EXISTS 'KONSELING_REMINDER';

-- Renungan / News: kirim push saat terbit (centang di Portal)
ALTER TABLE "konten" ADD COLUMN IF NOT EXISTS "kirim_push" BOOLEAN NOT NULL DEFAULT false;
