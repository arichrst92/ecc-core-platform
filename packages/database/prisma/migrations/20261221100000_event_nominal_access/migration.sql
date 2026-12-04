-- "Lihat Nominal Pemberian Sukarela" punya akses Role Access sendiri (2026-12).
-- Data saja, tanpa ubah skema. Supaya verifikasi pembayaran tidak terhenti saat
-- rilis, akses awal disalin dari "Verifikasi Pembayaran Event" (event-payment)
-- di level yang sama (Role / Sub Role / Status), hanya baca. Setelah rilis atur
-- di Developer Tools → Role Access.

INSERT INTO "role_menu_access" ("id", "role_id", "menu_key", "can_read", "can_write", "can_delete", "created_at", "updated_at")
SELECT gen_random_uuid(), "role_id", 'event-nominal', "can_read", false, false, now(), now()
FROM "role_menu_access" WHERE "menu_key" = 'event-payment' AND "can_read" = true
ON CONFLICT ("role_id", "menu_key") DO NOTHING;

INSERT INTO "sub_role_menu_access" ("id", "sub_role_id", "menu_key", "can_read", "can_write", "can_delete", "created_at", "updated_at")
SELECT gen_random_uuid(), "sub_role_id", 'event-nominal', "can_read", false, false, now(), now()
FROM "sub_role_menu_access" WHERE "menu_key" = 'event-payment' AND "can_read" = true
ON CONFLICT ("sub_role_id", "menu_key") DO NOTHING;

INSERT INTO "sub_role_status_menu_access" ("id", "sub_role_status_id", "menu_key", "can_read", "can_write", "can_delete", "created_at", "updated_at")
SELECT gen_random_uuid(), "sub_role_status_id", 'event-nominal', "can_read", false, false, now(), now()
FROM "sub_role_status_menu_access" WHERE "menu_key" = 'event-payment' AND "can_read" = true
ON CONFLICT ("sub_role_status_id", "menu_key") DO NOTHING;
