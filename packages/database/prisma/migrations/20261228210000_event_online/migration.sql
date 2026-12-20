-- Event online / hybrid (2026-12)
ALTER TABLE "event" ADD COLUMN "mode_event" VARCHAR(10) NOT NULL DEFAULT 'OFFLINE';

CREATE TABLE "event_online" (
    "event_id" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "info" TEXT,
    "visibilitas" VARCHAR(10) NOT NULL DEFAULT 'SEMUA',
    "buka_menit" INTEGER NOT NULL DEFAULT 30,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "event_online_pkey" PRIMARY KEY ("event_id")
);

ALTER TABLE "event_online" ADD CONSTRAINT "event_online_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
