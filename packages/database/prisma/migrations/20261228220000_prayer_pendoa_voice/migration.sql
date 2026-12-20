-- Voice note pendoa → jemaat (2026-12)
ALTER TABLE "prayer_request"
  ADD COLUMN "pendoa_voice_file" VARCHAR(200),
  ADD COLUMN "pendoa_voice_mime" VARCHAR(50),
  ADD COLUMN "pendoa_voice_durasi" INTEGER,
  ADD COLUMN "pendoa_voice_size" INTEGER,
  ADD COLUMN "pendoa_voice_at" TIMESTAMP(3),
  ADD COLUMN "pendoa_voice_by_id" UUID;
