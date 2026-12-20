-- Lampiran event (2026-12)
CREATE TABLE "event_lampiran" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "nama" VARCHAR(200) NOT NULL,
    "deskripsi" TEXT,
    "file_url" TEXT NOT NULL,
    "file_mime" VARCHAR(150) NOT NULL,
    "file_name" VARCHAR(255),
    "file_size" INTEGER,
    "visibilitas" VARCHAR(10) NOT NULL DEFAULT 'SEMUA',
    "urutan" INTEGER NOT NULL DEFAULT 0,
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "event_lampiran_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "event_lampiran_event_id_urutan_idx" ON "event_lampiran"("event_id", "urutan");

ALTER TABLE "event_lampiran" ADD CONSTRAINT "event_lampiran_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
