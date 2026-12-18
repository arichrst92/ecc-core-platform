-- Chat: pesan teks bisa diubah pengirim (label "diedit" + waktunya).
ALTER TABLE "chat_message" ADD COLUMN "edited_at" TIMESTAMP(3);
