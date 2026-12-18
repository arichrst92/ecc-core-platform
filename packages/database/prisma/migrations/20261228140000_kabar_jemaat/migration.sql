-- Kabar Jemaat (sakit / duka / melahirkan) — Els App 2.5.2 + Portal
CREATE TABLE "kabar_jemaat" (
  "id" UUID NOT NULL,
  "pelapor_id" UUID NOT NULL,
  "untuk_jemaat_id" UUID,
  "untuk_relasi" VARCHAR(40),
  "jenis" VARCHAR(12) NOT NULL,
  "sejak" DATE NOT NULL,
  "keterangan" TEXT NOT NULL,
  "bersedia_dikunjungi" BOOLEAN NOT NULL DEFAULT false,
  "lokasi" TEXT,
  "info_homecell" BOOLEAN NOT NULL DEFAULT true,
  "cabang_id" UUID,
  "homecell_id" UUID,
  "didoakan_at" TIMESTAMP(3),
  "dikunjungi_at" TIMESTAMP(3),
  "ditutup_at" TIMESTAMP(3),
  "ditutup_oleh_id" UUID,
  "setuju_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "kabar_jemaat_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "kabar_jemaat_pelapor_id_fkey" FOREIGN KEY ("pelapor_id") REFERENCES "jemaat"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "kabar_jemaat_pelapor_id_created_at_idx" ON "kabar_jemaat"("pelapor_id", "created_at");
CREATE INDEX "kabar_jemaat_cabang_id_ditutup_at_idx" ON "kabar_jemaat"("cabang_id", "ditutup_at");
CREATE INDEX "kabar_jemaat_homecell_id_ditutup_at_idx" ON "kabar_jemaat"("homecell_id", "ditutup_at");

CREATE TABLE "kabar_penerima" (
  "id" UUID NOT NULL,
  "kabar_id" UUID NOT NULL,
  "jemaat_id" UUID NOT NULL,
  "peran" VARCHAR(12) NOT NULL,
  "dibaca_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "kabar_penerima_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "kabar_penerima_kabar_id_fkey" FOREIGN KEY ("kabar_id") REFERENCES "kabar_jemaat"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "kabar_penerima_kabar_id_jemaat_id_key" ON "kabar_penerima"("kabar_id", "jemaat_id");
CREATE INDEX "kabar_penerima_jemaat_id_idx" ON "kabar_penerima"("jemaat_id");

CREATE TABLE "kabar_catatan" (
  "id" UUID NOT NULL,
  "kabar_id" UUID NOT NULL,
  "oleh_id" UUID,
  "jenis" VARCHAR(12) NOT NULL,
  "isi" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "kabar_catatan_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "kabar_catatan_kabar_id_fkey" FOREIGN KEY ("kabar_id") REFERENCES "kabar_jemaat"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "kabar_catatan_kabar_id_created_at_idx" ON "kabar_catatan"("kabar_id", "created_at");

CREATE TABLE "kabar_doa" (
  "kabar_id" UUID NOT NULL,
  "jemaat_id" UUID NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "kabar_doa_pkey" PRIMARY KEY ("kabar_id", "jemaat_id"),
  CONSTRAINT "kabar_doa_kabar_id_fkey" FOREIGN KEY ("kabar_id") REFERENCES "kabar_jemaat"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
