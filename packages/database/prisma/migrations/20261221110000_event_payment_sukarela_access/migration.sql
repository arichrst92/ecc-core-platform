-- "Verifikasi Pemberian Sukarela" (event-payment-sukarela) dipisah dari
-- "Verifikasi Pembayaran Event" (kini hanya event nominal tetap). Supaya tidak ada
-- yang kehilangan akses saat rilis, akses awal disalin dari event-payment.
INSERT INTO "role_menu_access" ("id", "role_id", "menu_key", "can_read", "can_write", "can_delete", "created_at", "updated_at")
SELECT gen_random_uuid(), "role_id", 'event-payment-sukarela', "can_read", "can_write", false, now(), now()
FROM "role_menu_access" WHERE "menu_key" = 'event-payment'
ON CONFLICT ("role_id", "menu_key") DO NOTHING;

INSERT INTO "sub_role_menu_access" ("id", "sub_role_id", "menu_key", "can_read", "can_write", "can_delete", "created_at", "updated_at")
SELECT gen_random_uuid(), "sub_role_id", 'event-payment-sukarela', "can_read", "can_write", false, now(), now()
FROM "sub_role_menu_access" WHERE "menu_key" = 'event-payment'
ON CONFLICT ("sub_role_id", "menu_key") DO NOTHING;

INSERT INTO "sub_role_status_menu_access" ("id", "sub_role_status_id", "menu_key", "can_read", "can_write", "can_delete", "created_at", "updated_at")
SELECT gen_random_uuid(), "sub_role_status_id", 'event-payment-sukarela', "can_read", "can_write", false, now(), now()
FROM "sub_role_status_menu_access" WHERE "menu_key" = 'event-payment'
ON CONFLICT ("sub_role_status_id", "menu_key") DO NOTHING;
