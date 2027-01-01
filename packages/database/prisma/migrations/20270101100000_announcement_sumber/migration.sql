-- Ucapan ulang tahun sebagai Announcement pribadi (bisa dibuka dari notifikasi / push).
ALTER TABLE "announcement" ADD COLUMN "sumber" VARCHAR(12) NOT NULL DEFAULT 'PORTAL';
CREATE INDEX "announcement_sumber_idx" ON "announcement"("sumber");

-- Ucapan yang sudah terkirim sebelum perubahan ini: buat pengumuman pribadinya
-- (satu per jemaat per tahun, tahun = WIB) lalu sambungkan notifikasi lonceng.
-- Tanpa popup susulan: penerima langsung ditandai ditutup & dibaca.
INSERT INTO "announcement" ("id", "slug", "judul", "isi", "audience_mode", "jemaat_ids", "channels", "status", "sumber",
                            "started_at", "completed_at", "recipient_count", "created_at", "updated_at")
SELECT gen_random_uuid(),
       'ulang-tahun-' || s.yr || '-' || s.jemaat_id,
       left(s.title, 200),
       E'Keluarga besar ECC mengucapkan **selamat ulang tahun**! 🎉\n\nTerima kasih sudah menjadi bagian dari keluarga ECC. Kiranya Tuhan memberkati Anda dengan kesehatan, sukacita, dan penyertaan-Nya di tahun yang baru ini.\n\n> "TUHAN memberkati engkau dan melindungi engkau; TUHAN menyinari engkau dengan wajah-Nya dan memberi engkau kasih karunia." — Bilangan 6:24–25',
       'JEMAAT', ARRAY[s.jemaat_id], ARRAY['IN_APP']::VARCHAR(10)[], 'SENT', 'ULANG_TAHUN',
       s.created_at, s.created_at, 1, s.created_at, now()
FROM (
  SELECT DISTINCT ON (n."jemaat_id", EXTRACT(YEAR FROM n."created_at" + INTERVAL '7 hours'))
         n."jemaat_id", EXTRACT(YEAR FROM n."created_at" + INTERVAL '7 hours')::int AS yr, n."title", n."created_at"
  FROM "notification" n
  JOIN "jemaat" j ON j."id" = n."jemaat_id"
  WHERE n."type" = 'BIRTHDAY_GREETING' AND n."action_url" IS NULL
  ORDER BY n."jemaat_id", EXTRACT(YEAR FROM n."created_at" + INTERVAL '7 hours'), n."created_at"
) s
ON CONFLICT ("slug") DO NOTHING;

INSERT INTO "announcement_recipient" ("id", "announcement_id", "jemaat_id", "in_app_status", "read_at", "dismissed_at", "created_at")
SELECT gen_random_uuid(), a."id", a."jemaat_ids"[1], 'SENT', a."created_at", a."created_at", a."created_at"
FROM "announcement" a
WHERE a."sumber" = 'ULANG_TAHUN'
ON CONFLICT ("announcement_id", "jemaat_id") DO NOTHING;

UPDATE "notification" n
SET "action_url" = '/announcement/' || a."id",
    "metadata"   = COALESCE(n."metadata", '{}'::jsonb) || jsonb_build_object('announcementId', a."id")
FROM "announcement" a
WHERE n."type" = 'BIRTHDAY_GREETING'
  AND n."action_url" IS NULL
  AND a."slug" = 'ulang-tahun-' || EXTRACT(YEAR FROM n."created_at" + INTERVAL '7 hours')::int || '-' || n."jemaat_id";
