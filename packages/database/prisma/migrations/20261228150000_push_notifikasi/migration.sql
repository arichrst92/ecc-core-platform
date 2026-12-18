-- Push notifikasi (Els App 2.5.2)
ALTER TABLE "notification_channel_config" ADD COLUMN IF NOT EXISTS "push" BOOLEAN;

CREATE TABLE "push_token" (
  "id" UUID NOT NULL,
  "jemaat_id" UUID NOT NULL,
  "token" VARCHAR(200) NOT NULL,
  "platform" VARCHAR(10) NOT NULL,
  "app_version" VARCHAR(20),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "push_token_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "push_token_token_key" ON "push_token"("token");
CREATE INDEX "push_token_jemaat_id_idx" ON "push_token"("jemaat_id");
ALTER TABLE "push_token" ADD CONSTRAINT "push_token_jemaat_id_fkey" FOREIGN KEY ("jemaat_id") REFERENCES "jemaat"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "push_preference" (
  "jemaat_id" UUID NOT NULL,
  "muted_groups" VARCHAR(20)[] DEFAULT ARRAY[]::VARCHAR(20)[],
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "push_preference_pkey" PRIMARY KEY ("jemaat_id")
);

CREATE TABLE "push_ticket" (
  "id" VARCHAR(64) NOT NULL,
  "token" VARCHAR(200) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "push_ticket_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "push_ticket_created_at_idx" ON "push_ticket"("created_at");

CREATE TABLE "push_broadcast" (
  "id" UUID NOT NULL,
  "judul" VARCHAR(60) NOT NULL,
  "isi" VARCHAR(180) NOT NULL,
  "tujuan_jenis" VARCHAR(20) NOT NULL,
  "tujuan_id" VARCHAR(100),
  "tujuan_label" VARCHAR(200),
  "tujuan_url" TEXT,
  "gambar_mode" VARCHAR(10) NOT NULL DEFAULT 'AUTO',
  "gambar_url" TEXT,
  "cabang_ids" UUID[] DEFAULT ARRAY[]::UUID[],
  "kelompok" VARCHAR(20) NOT NULL DEFAULT 'SEMUA',
  "jadwal_at" TIMESTAMP(3),
  "status" VARCHAR(12) NOT NULL DEFAULT 'TERJADWAL',
  "jumlah_jemaat" INTEGER NOT NULL DEFAULT 0,
  "jumlah_hp" INTEGER NOT NULL DEFAULT 0,
  "terkirim" INTEGER NOT NULL DEFAULT 0,
  "gagal" INTEGER NOT NULL DEFAULT 0,
  "dibuka" INTEGER NOT NULL DEFAULT 0,
  "sumber" VARCHAR(15) NOT NULL DEFAULT 'PORTAL',
  "dibuat_oleh_id" UUID,
  "dibuat_oleh_nama" VARCHAR(150),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sent_at" TIMESTAMP(3),
  CONSTRAINT "push_broadcast_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "push_broadcast_status_jadwal_at_idx" ON "push_broadcast"("status", "jadwal_at");
CREATE INDEX "push_broadcast_created_at_idx" ON "push_broadcast"("created_at");

CREATE TABLE "push_broadcast_open" (
  "broadcast_id" UUID NOT NULL,
  "jemaat_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "push_broadcast_open_pkey" PRIMARY KEY ("broadcast_id", "jemaat_id")
);
