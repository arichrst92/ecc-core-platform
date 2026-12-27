-- Event online: link YouTube diputar di dalam Els App ("Stream di app")
ALTER TABLE "event_online" ADD COLUMN "stream_in_app" BOOLEAN NOT NULL DEFAULT false;
