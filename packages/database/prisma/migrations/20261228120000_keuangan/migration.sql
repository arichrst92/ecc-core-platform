-- Catatan Keuangan (Els App 2.5.2) — data pribadi jemaat
CREATE TABLE "keu_dompet" (
  "id" UUID NOT NULL,
  "nama" VARCHAR(60) NOT NULL,
  "jenis" VARCHAR(10) NOT NULL,
  "mata_uang" VARCHAR(3) NOT NULL,
  "pembuat_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "keu_dompet_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "keu_anggota" (
  "id" UUID NOT NULL,
  "dompet_id" UUID NOT NULL,
  "jemaat_id" UUID NOT NULL,
  "status" VARCHAR(10) NOT NULL,
  "diundang_oleh_id" UUID,
  "responded_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "keu_anggota_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "keu_anggota_dompet_id_fkey" FOREIGN KEY ("dompet_id") REFERENCES "keu_dompet"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "keu_anggota_jemaat_id_fkey" FOREIGN KEY ("jemaat_id") REFERENCES "jemaat"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "keu_anggota_dompet_id_jemaat_id_key" ON "keu_anggota"("dompet_id", "jemaat_id");
CREATE INDEX "keu_anggota_jemaat_id_status_idx" ON "keu_anggota"("jemaat_id", "status");

CREATE TABLE "keu_kategori" (
  "id" UUID NOT NULL,
  "dompet_id" UUID NOT NULL,
  "nama" VARCHAR(40) NOT NULL,
  "jenis" VARCHAR(6) NOT NULL,
  "ikon" VARCHAR(30) NOT NULL,
  "bawaan" BOOLEAN NOT NULL DEFAULT false,
  "is_hidden" BOOLEAN NOT NULL DEFAULT false,
  "urutan" INTEGER NOT NULL DEFAULT 0,
  "created_by_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "keu_kategori_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "keu_kategori_dompet_id_fkey" FOREIGN KEY ("dompet_id") REFERENCES "keu_dompet"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "keu_kategori_dompet_id_jenis_nama_key" ON "keu_kategori"("dompet_id", "jenis", "nama");

CREATE TABLE "keu_transaksi" (
  "id" UUID NOT NULL,
  "dompet_id" UUID NOT NULL,
  "kategori_id" UUID NOT NULL,
  "jenis" VARCHAR(6) NOT NULL,
  "nominal" DECIMAL(18,2) NOT NULL,
  "tanggal" DATE NOT NULL,
  "catatan" TEXT,
  "dicatat_oleh_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "keu_transaksi_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "keu_transaksi_dompet_id_fkey" FOREIGN KEY ("dompet_id") REFERENCES "keu_dompet"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "keu_transaksi_kategori_id_fkey" FOREIGN KEY ("kategori_id") REFERENCES "keu_kategori"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "keu_transaksi_dompet_id_tanggal_idx" ON "keu_transaksi"("dompet_id", "tanggal");
CREATE INDEX "keu_transaksi_kategori_id_idx" ON "keu_transaksi"("kategori_id");
