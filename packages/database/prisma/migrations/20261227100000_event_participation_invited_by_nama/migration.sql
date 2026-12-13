-- Walk-in event (2026-12): nama pengundang yang diketik bebas (bukan jemaat Els App).
ALTER TABLE "event_participation" ADD COLUMN IF NOT EXISTS "invited_by_nama" VARCHAR(120);
