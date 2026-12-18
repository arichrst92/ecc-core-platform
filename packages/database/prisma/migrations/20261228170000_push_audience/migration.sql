-- Push Notifikasi: penerima disaring seperti Announcement (2.5.2)
ALTER TABLE "push_broadcast" ADD COLUMN IF NOT EXISTS "audience_mode" VARCHAR(10) NOT NULL DEFAULT 'ALL';
ALTER TABLE "push_broadcast" ADD COLUMN IF NOT EXISTS "combine" VARCHAR(3) NOT NULL DEFAULT 'OR';
ALTER TABLE "push_broadcast" ADD COLUMN IF NOT EXISTS "area_ids" UUID[] DEFAULT ARRAY[]::UUID[];
ALTER TABLE "push_broadcast" ADD COLUMN IF NOT EXISTS "homecell_ids" UUID[] DEFAULT ARRAY[]::UUID[];
ALTER TABLE "push_broadcast" ADD COLUMN IF NOT EXISTS "jemaat_ids" UUID[] DEFAULT ARRAY[]::UUID[];
-- Data lama: saringan cabang → mode FILTER.
UPDATE "push_broadcast" SET "audience_mode" = 'FILTER' WHERE cardinality("cabang_ids") > 0;
