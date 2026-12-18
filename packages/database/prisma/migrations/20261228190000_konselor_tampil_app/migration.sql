-- Konseling (2.5.2): konselor yang ditampilkan ke jemaat di form pengajuan + cakupan cabang (kosong = semua).
ALTER TABLE "konselor_profil" ADD COLUMN "tampil_di_app" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "konselor_profil" ADD COLUMN "tampil_cabang_ids" UUID[] DEFAULT ARRAY[]::UUID[];
