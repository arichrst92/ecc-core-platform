-- Chat (Els App 2.5.2 & Portal)
ALTER TABLE "app_config" ADD COLUMN IF NOT EXISTS "chat_enabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "app_config" ADD COLUMN IF NOT EXISTS "chat_max_image_mb" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "app_config" ADD COLUMN IF NOT EXISTS "chat_max_voice_mb" INTEGER NOT NULL DEFAULT 10;

CREATE TABLE "chat_room" (
  "id" UUID NOT NULL,
  "kunci" VARCHAR(160) NOT NULL,
  "jenis" VARCHAR(20) NOT NULL,
  "nama" VARCHAR(200) NOT NULL,
  "ref_id" UUID,
  "cabang_id" UUID,
  "portal_menu" VARCHAR(40),
  "ditutup_at" TIMESTAMP(3),
  "last_message_at" TIMESTAMP(3),
  "created_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "chat_room_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "chat_room_kunci_key" ON "chat_room"("kunci");
CREATE INDEX "chat_room_jenis_ref_id_idx" ON "chat_room"("jenis", "ref_id");
CREATE INDEX "chat_room_last_message_at_idx" ON "chat_room"("last_message_at");

CREATE TABLE "chat_member" (
  "id" UUID NOT NULL,
  "room_id" UUID NOT NULL,
  "jemaat_id" UUID NOT NULL,
  "peran" VARCHAR(12) NOT NULL DEFAULT 'ANGGOTA',
  "anonim" BOOLEAN NOT NULL DEFAULT false,
  "muted_until" TIMESTAMP(3),
  "last_read_at" TIMESTAMP(3),
  "left_at" TIMESTAMP(3),
  "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "chat_member_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "chat_member_room_id_jemaat_id_key" ON "chat_member"("room_id", "jemaat_id");
CREATE INDEX "chat_member_jemaat_id_idx" ON "chat_member"("jemaat_id");
ALTER TABLE "chat_member" ADD CONSTRAINT "chat_member_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "chat_room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "chat_message" (
  "id" UUID NOT NULL,
  "room_id" UUID NOT NULL,
  "sender_id" UUID,
  "via_portal" BOOLEAN NOT NULL DEFAULT false,
  "jenis" VARCHAR(10) NOT NULL DEFAULT 'TEKS',
  "isi" TEXT,
  "file_name" VARCHAR(200),
  "file_mime" VARCHAR(60),
  "file_size" INTEGER,
  "file_durasi" INTEGER,
  "file_width" INTEGER,
  "file_height" INTEGER,
  "mentions" UUID[] DEFAULT ARRAY[]::UUID[],
  "reply_to_id" UUID,
  "pinned_at" TIMESTAMP(3),
  "pinned_by_id" UUID,
  "deleted_at" TIMESTAMP(3),
  "deleted_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "chat_message_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "chat_message_room_id_created_at_idx" ON "chat_message"("room_id", "created_at");
CREATE INDEX "chat_message_sender_id_idx" ON "chat_message"("sender_id");
ALTER TABLE "chat_message" ADD CONSTRAINT "chat_message_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "chat_room"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "chat_report" (
  "id" UUID NOT NULL,
  "message_id" UUID NOT NULL,
  "room_id" UUID NOT NULL,
  "reporter_id" UUID NOT NULL,
  "alasan" VARCHAR(20) NOT NULL,
  "catatan" VARCHAR(500),
  "status" VARCHAR(12) NOT NULL DEFAULT 'BARU',
  "tindakan" VARCHAR(20),
  "ditangani_oleh_id" UUID,
  "ditangani_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "chat_report_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "chat_report_message_id_reporter_id_key" ON "chat_report"("message_id", "reporter_id");
CREATE INDEX "chat_report_status_created_at_idx" ON "chat_report"("status", "created_at");
