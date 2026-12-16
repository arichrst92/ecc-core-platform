-- Announcement (2026-12): saringan penerima tamu (New Comer / Visitor) — hanya WhatsApp.
ALTER TABLE "announcement" ADD COLUMN IF NOT EXISTS "tamu_kategori" VARCHAR(20)[] NOT NULL DEFAULT ARRAY[]::VARCHAR(20)[];
