/**
 * Event Webhook SendGrid (2026-12) — `POST /webhooks/sendgrid?token=<SENDGRID_WEBHOOK_TOKEN>`.
 * SendGrid mengirim array event (delivered / deferred / bounce / dropped / …).
 * Disimpan di memori (`lib/email-delivery.ts`) supaya app bisa memberi tahu jemaat bila
 * email kode / link ditolak (mis. kotak masuk penuh) — tidak menunggu email yang tak datang.
 * Tanpa env token → 404 (fitur mati). Isi email tidak pernah dikirim SendGrid ke sini.
 */
import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { recordSendgridEvent } from '../lib/email-delivery.js';
import { logger } from '../lib/logger.js';
import { sendgridWebhookLimiter } from '../middleware/rate-limit.js';

export const sendgridWebhookRouter = Router();

function tokenOk(given: unknown): boolean {
  const want = process.env.SENDGRID_WEBHOOK_TOKEN;
  if (!want || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

sendgridWebhookRouter.post('/sendgrid', sendgridWebhookLimiter, (req, res) => {
  if (!process.env.SENDGRID_WEBHOOK_TOKEN) return res.status(404).end();
  if (!tokenOk(req.query.token)) return res.status(401).end();
  const events = Array.isArray(req.body) ? req.body : [];
  let problems = 0;
  for (const e of events.slice(0, 5000)) {
    if (!e || typeof e !== 'object') continue;
    recordSendgridEvent(e);
    if (['bounce', 'dropped', 'blocked'].includes(String(e.event))) problems++;
  }
  if (problems) logger.info({ problems, total: events.length }, '[sendgrid-webhook] email tidak sampai');
  res.status(204).end();
});
