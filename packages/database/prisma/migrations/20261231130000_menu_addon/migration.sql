-- Menu Add-on Akses Cepat (Els App 2.5.3)
CREATE TABLE "menu_addon" (
    "id" UUID NOT NULL,
    "kode" VARCHAR(12) NOT NULL,
    "nama" VARCHAR(30) NOT NULL,
    "ikon" VARCHAR(40) NOT NULL,
    "url" TEXT NOT NULL,
    "grup" VARCHAR(10) NOT NULL DEFAULT 'GEREJA',
    "cabang_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "tampil_depan" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "urutan" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "menu_addon_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "menu_addon_kode_key" ON "menu_addon"("kode");
CREATE INDEX "menu_addon_is_active_idx" ON "menu_addon"("is_active");
