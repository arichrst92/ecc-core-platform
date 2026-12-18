-- Profil konselor: bidang keahlian baku, nama bergelar & profesi
CREATE TABLE "konseling_bidang" (
  "id" UUID NOT NULL,
  "nama" VARCHAR(100) NOT NULL,
  "urutan" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "konseling_bidang_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "konseling_bidang_nama_key" ON "konseling_bidang"("nama");

CREATE TABLE "konselor_profil" (
  "jemaat_id" UUID NOT NULL,
  "nama_gelar" VARCHAR(200),
  "profesi" VARCHAR(100),
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "konselor_profil_pkey" PRIMARY KEY ("jemaat_id"),
  CONSTRAINT "konselor_profil_jemaat_id_fkey" FOREIGN KEY ("jemaat_id") REFERENCES "jemaat"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "konselor_bidang" (
  "konselor_id" UUID NOT NULL,
  "bidang_id" UUID NOT NULL,
  CONSTRAINT "konselor_bidang_pkey" PRIMARY KEY ("konselor_id", "bidang_id"),
  CONSTRAINT "konselor_bidang_konselor_id_fkey" FOREIGN KEY ("konselor_id") REFERENCES "konselor_profil"("jemaat_id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "konselor_bidang_bidang_id_fkey" FOREIGN KEY ("bidang_id") REFERENCES "konseling_bidang"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "konselor_bidang_bidang_id_idx" ON "konselor_bidang"("bidang_id");

-- Bidang awal (dari daftar konselor ECC, 2026-12) — bisa diubah di Portal.
INSERT INTO "konseling_bidang" ("id", "nama", "urutan") VALUES
  (gen_random_uuid(), 'Keluarga dan Pernikahan', 1),
  (gen_random_uuid(), 'Konseling Pranikah', 2),
  (gen_random_uuid(), 'Konseling Pernikahan', 3),
  (gen_random_uuid(), 'Konseling Keluarga', 4),
  (gen_random_uuid(), 'Konflik dalam Hubungan', 5),
  (gen_random_uuid(), 'Parenting', 6),
  (gen_random_uuid(), 'Relasi dengan Orang Tua', 7),
  (gen_random_uuid(), 'Konseling Remaja', 8),
  (gen_random_uuid(), 'Remaja dan Pubertas', 9),
  (gen_random_uuid(), 'Young Adult', 10),
  (gen_random_uuid(), 'Identitas Diri', 11),
  (gen_random_uuid(), 'Self-Discovery', 12),
  (gen_random_uuid(), 'Self Image & Inner Child', 13),
  (gen_random_uuid(), 'Inner Child & Self Healing', 14),
  (gen_random_uuid(), 'Self Healing - Self Counseling', 15),
  (gen_random_uuid(), 'Forgiveness', 16),
  (gen_random_uuid(), 'Grieving (Duka)', 17),
  (gen_random_uuid(), 'Kecemasan', 18),
  (gen_random_uuid(), 'Regulasi Emosi', 19),
  (gen_random_uuid(), 'Psikologi Positif', 20),
  (gen_random_uuid(), 'Pengembangan Diri', 21),
  (gen_random_uuid(), 'Minat dan Bakat', 22),
  (gen_random_uuid(), 'Karir dan Akademik', 23),
  (gen_random_uuid(), 'Orientasi Masa Depan', 24),
  (gen_random_uuid(), 'Employee Wellbeing', 25),
  (gen_random_uuid(), 'Pendampingan Korban Pelecehan Seksual', 26),
  (gen_random_uuid(), 'Edukasi Seks Anak & Remaja (Perlindungan Diri)', 27)
ON CONFLICT ("nama") DO NOTHING;
