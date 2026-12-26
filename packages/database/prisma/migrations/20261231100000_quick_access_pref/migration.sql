-- Akses Cepat Beranda Els App 2.5.3: favorit per akun (Gereja / Pribadi) + petunjuk pertama kali
CREATE TABLE "quick_access_pref" (
    "jemaat_id" UUID NOT NULL,
    "gereja" VARCHAR(30)[] DEFAULT ARRAY[]::VARCHAR(30)[],
    "pribadi" VARCHAR(30)[] DEFAULT ARRAY[]::VARCHAR(30)[],
    "hint_seen_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "quick_access_pref_pkey" PRIMARY KEY ("jemaat_id")
);
