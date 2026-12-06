-- ============================================================
-- Kode jemaat (QR) selalu ada (2026-12).
--
-- Jemaat yang dibuat setelah 2026-05 lewat jalur yang tidak mengisi kode
-- (terutama sinkron Shiftsoft) punya kode NULL → QR anak / tiket kosong dan
-- meja CKids tidak bisa scan untuk poin / check-in.
--   1. Fungsi pembuat kode 8 karakter (alfabet sama dengan kode-reservasi.ts).
--   2. Trigger BEFORE INSERT: kode diisi otomatis bila NULL (semua jalur).
--   3. Backfill jemaat yang masih NULL.
-- Kode yang sudah ada tidak diubah.
-- ============================================================

CREATE OR REPLACE FUNCTION ecc_new_jemaat_kode() RETURNS TEXT AS $$
DECLARE
  alphabet TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  k TEXT;
  retry INT := 0;
BEGIN
  LOOP
    k := '';
    FOR i IN 1..8 LOOP
      k := k || substr(alphabet, (floor(random() * 32))::int + 1, 1);
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM "jemaat" WHERE "kode" = k);
    retry := retry + 1;
    IF retry > 20 THEN
      RAISE EXCEPTION 'Tidak bisa membuat kode jemaat unik';
    END IF;
  END LOOP;
  RETURN k;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION ecc_jemaat_kode_default() RETURNS TRIGGER AS $$
BEGIN
  IF NEW."kode" IS NULL THEN
    NEW."kode" := ecc_new_jemaat_kode();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS jemaat_kode_default ON "jemaat";
CREATE TRIGGER jemaat_kode_default
  BEFORE INSERT ON "jemaat"
  FOR EACH ROW EXECUTE FUNCTION ecc_jemaat_kode_default();

-- Backfill — kecuali data yang sudah dihapus/anonim (data-purge: nama "Data dihapus").
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT id FROM "jemaat" WHERE "kode" IS NULL AND "nama_lengkap" <> 'Data dihapus' LOOP
    UPDATE "jemaat" SET "kode" = ecc_new_jemaat_kode() WHERE "id" = r.id;
  END LOOP;
END $$;
