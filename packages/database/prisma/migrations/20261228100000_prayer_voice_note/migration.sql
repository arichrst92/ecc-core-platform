-- Prayer request: voice note pengirim + durasi maksimal (Portal)
ALTER TABLE "prayer_request" ADD COLUMN "voice_file" VARCHAR(200);
ALTER TABLE "prayer_request" ADD COLUMN "voice_mime" VARCHAR(50);
ALTER TABLE "prayer_request" ADD COLUMN "voice_durasi" INTEGER;
ALTER TABLE "prayer_request" ADD COLUMN "voice_size" INTEGER;
ALTER TABLE "app_config" ADD COLUMN "prayer_voice_max_detik" INTEGER NOT NULL DEFAULT 120;
