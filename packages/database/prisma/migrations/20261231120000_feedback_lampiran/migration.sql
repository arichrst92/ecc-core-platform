-- Screenshot Kritik & Saran (Els App 2.5.3)
CREATE TABLE "feedback_lampiran" (
    "id" UUID NOT NULL,
    "feedback_id" UUID NOT NULL,
    "size" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "feedback_lampiran_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "feedback_lampiran_feedback_id_idx" ON "feedback_lampiran"("feedback_id");
ALTER TABLE "feedback_lampiran" ADD CONSTRAINT "feedback_lampiran_feedback_id_fkey" FOREIGN KEY ("feedback_id") REFERENCES "feedback"("id") ON DELETE CASCADE ON UPDATE CASCADE;
