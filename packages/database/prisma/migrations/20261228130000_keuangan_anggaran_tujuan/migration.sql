-- Catatan Keuangan: anggaran per kategori, transaksi berulang, tujuan menabung
CREATE TABLE "keu_anggaran" (
  "id" UUID NOT NULL,
  "dompet_id" UUID NOT NULL,
  "kategori_id" UUID NOT NULL,
  "nominal" DECIMAL(18,2) NOT NULL,
  "alert_bulan" VARCHAR(7),
  "alert_level" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "keu_anggaran_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "keu_anggaran_dompet_id_fkey" FOREIGN KEY ("dompet_id") REFERENCES "keu_dompet"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "keu_anggaran_kategori_id_fkey" FOREIGN KEY ("kategori_id") REFERENCES "keu_kategori"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "keu_anggaran_kategori_id_key" ON "keu_anggaran"("kategori_id");
CREATE INDEX "keu_anggaran_dompet_id_idx" ON "keu_anggaran"("dompet_id");

CREATE TABLE "keu_berulang" (
  "id" UUID NOT NULL,
  "dompet_id" UUID NOT NULL,
  "kategori_id" UUID NOT NULL,
  "nominal" DECIMAL(18,2) NOT NULL,
  "catatan" TEXT,
  "frekuensi" VARCHAR(8) NOT NULL,
  "mulai" DATE NOT NULL,
  "berikutnya" DATE NOT NULL,
  "aktif" BOOLEAN NOT NULL DEFAULT true,
  "dibuat_oleh_id" UUID,
  "terakhir_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "keu_berulang_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "keu_berulang_dompet_id_fkey" FOREIGN KEY ("dompet_id") REFERENCES "keu_dompet"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "keu_berulang_kategori_id_fkey" FOREIGN KEY ("kategori_id") REFERENCES "keu_kategori"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "keu_berulang_aktif_berikutnya_idx" ON "keu_berulang"("aktif", "berikutnya");
CREATE INDEX "keu_berulang_dompet_id_idx" ON "keu_berulang"("dompet_id");

CREATE TABLE "keu_tujuan" (
  "id" UUID NOT NULL,
  "dompet_id" UUID NOT NULL,
  "nama" VARCHAR(60) NOT NULL,
  "target" DECIMAL(18,2) NOT NULL,
  "tenggat" DATE,
  "ikon" VARCHAR(30) NOT NULL DEFAULT 'piggy-bank',
  "tercapai_at" TIMESTAMP(3),
  "arsip_at" TIMESTAMP(3),
  "dibuat_oleh_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "keu_tujuan_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "keu_tujuan_dompet_id_fkey" FOREIGN KEY ("dompet_id") REFERENCES "keu_dompet"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "keu_tujuan_dompet_id_idx" ON "keu_tujuan"("dompet_id");

ALTER TABLE "keu_transaksi" ADD COLUMN "tujuan_id" UUID;
ALTER TABLE "keu_transaksi" ADD COLUMN "berulang_id" UUID;
ALTER TABLE "keu_transaksi" ADD CONSTRAINT "keu_transaksi_tujuan_id_fkey" FOREIGN KEY ("tujuan_id") REFERENCES "keu_tujuan"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "keu_transaksi" ADD CONSTRAINT "keu_transaksi_berulang_id_fkey" FOREIGN KEY ("berulang_id") REFERENCES "keu_berulang"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "keu_transaksi_tujuan_id_idx" ON "keu_transaksi"("tujuan_id");

-- Kategori untuk setoran / penarikan tujuan menabung di dompet yang sudah ada.
INSERT INTO "keu_kategori" ("id", "dompet_id", "nama", "jenis", "ikon", "bawaan", "urutan")
SELECT gen_random_uuid(), d."id", 'Tabungan', 'KELUAR', 'piggy-bank', true, 20 FROM "keu_dompet" d
ON CONFLICT ("dompet_id", "jenis", "nama") DO NOTHING;
INSERT INTO "keu_kategori" ("id", "dompet_id", "nama", "jenis", "ikon", "bawaan", "urutan")
SELECT gen_random_uuid(), d."id", 'Tarik Tabungan', 'MASUK', 'piggy-bank', true, 20 FROM "keu_dompet" d
ON CONFLICT ("dompet_id", "jenis", "nama") DO NOTHING;
