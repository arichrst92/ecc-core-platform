-- Hapus chat pribadi (2026-12)
ALTER TABLE "chat_member" ADD COLUMN "cleared_at" TIMESTAMP(3);
