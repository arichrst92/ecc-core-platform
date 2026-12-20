/**
 * Status pengiriman email ke jemaat (2026-12) — supaya jemaat tidak menunggu email
 * (kode OTP / link masuk) yang tidak akan pernah datang.
 *
 * Dua sumber:
 *   1. Daftar tekan SendGrid (bounce / blocks / invalid / spam report) — dicek SEBELUM
 *      mengirim. SendGrid diam-diam tidak mengirim ke alamat di daftar ini.
 *      Kotak masuk penuh (over quota) → entri bounce dihapus lalu tetap dikirim
 *      (jemaat mungkin sudah mengosongkan), dengan catatan di pesan sukses.
 *   2. Event Webhook SendGrid (`POST /webhooks/sendgrid?token=`) — penolakan yang datang
 *      SETELAH email diterima SendGrid (mis. "452 4.2.2 … out of storage space" = ditunda).
 *      Disimpan di memori 6 jam (1 proses API); app 2.5.2 menanyakan lewat
 *      `GET /auth/email-delivery?email=` saat layar menunggu email terbuka.
 *
 * Pesan untuk jemaat dalam bahasa sehari-hari — alasan teknis asli tetap tercatat di log
 * & Portal → Message Provider → Email yang tidak sampai.
 */
import { logger } from './logger.js';
import { ApiError } from './errors.js';

const SG = 'https://api.sendgrid.com/v3';
const HOUR = 3_600_000;

export type DeliveryKind = 'FULL' | 'NOT_EXIST' | 'BLOCKED' | 'SPAM' | 'INVALID' | 'DEFERRED' | 'OTHER';
export type DeliveryProblem = { kind: DeliveryKind; message: string; temporary: boolean };

/** Alasan teknis (SMTP / SendGrid) → jenis masalah. */
export function classifyReason(reason: string | null | undefined, event?: string): DeliveryKind {
  const r = (reason ?? '').toLowerCase();
  if (/over ?quota|out of storage|mailbox (is )?full|quota exceeded|insufficient (system )?storage|4\.2\.2|5\.2\.2|overquotatemp/.test(r)) return 'FULL';
  if (/does not exist|no such user|user unknown|unknown user|recipient (address )?rejected|5\.1\.1|account (has been )?disabled|inactive|nosuchuser/.test(r)) return 'NOT_EXIST';
  if (/spam|blocked|block list|blacklist|policy|5\.7\.1|reputation|rejected for policy/.test(r) || event === 'blocked') return 'BLOCKED';
  if (/domain|5\.1\.2|host not found|no mx|dns/.test(r)) return 'INVALID';
  if (event === 'deferred') return 'DEFERRED';
  return 'OTHER';
}

const MSG: Record<DeliveryKind, string> = {
  FULL: 'Kotak masuk email Anda penuh, jadi email dari Els App tidak bisa masuk. Kosongkan ruang penyimpanan email (mis. hapus email / lampiran besar di Gmail atau Google Drive), lalu kirim ulang.',
  NOT_EXIST: 'Alamat email ini tidak ditemukan oleh penyedia email (mungkin salah ketik atau sudah tidak aktif). Periksa alamatnya.',
  BLOCKED: 'Penyedia email Anda menolak email dari Els App. Cek folder Spam, tandai "Bukan spam", lalu kirim ulang.',
  SPAM: 'Email dari Els App pernah ditandai sebagai spam di alamat ini, jadi tidak dikirim lagi. Hubungi admin cabang untuk membukanya.',
  INVALID: 'Alamat email ini tidak valid (nama domain tidak dikenal). Periksa penulisannya.',
  DEFERRED: 'Email belum bisa diterima oleh penyedia email Anda dan sedang dicoba ulang.',
  OTHER: 'Email ke alamat ini gagal terkirim. Periksa alamatnya.',
};
export type EmailCtx = 'login' | 'signup' | 'verify' | 'claim';
const ALT: Record<EmailCtx, string> = {
  login: ' Anda juga bisa masuk dengan WhatsApp.',
  signup: ' Anda juga bisa daftar dengan WhatsApp.',
  verify: ' Atau gunakan alamat email lain.',
  claim: ' Lanjutkan pendaftaran — admin cabang akan menyatukan data lama Anda.',
};
export const deliveryMessage = (kind: DeliveryKind, ctx: EmailCtx = 'login') => MSG[kind] + ALT[ctx];

// ------------------------------------------------------------------ event webhook (memori)
type Ev = { kind: DeliveryKind; reason: string; event: string; at: number };
const recent = new Map<string, Ev>();
/** Email yang baru dikirimi kode / link (untuk membatasi endpoint status). */
const sentTo = new Map<string, number>();
const norm = (e: string) => e.trim().toLowerCase();

function prune() {
  const cut = Date.now() - 6 * HOUR;
  for (const [k, v] of recent) if (v.at < cut) recent.delete(k);
  for (const [k, v] of sentTo) if (v < Date.now() - HOUR) sentTo.delete(k);
}

export function markEmailRequested(email: string) {
  // Status lama (sebelum permintaan ini) diabaikan oleh deliveryStatusFor.
  sentTo.set(norm(email), Date.now());
  if (sentTo.size > 20_000) prune();
}

/** Dipanggil route webhook untuk tiap event SendGrid. */
export function recordSendgridEvent(e: { email?: string; event?: string; reason?: string; response?: string; type?: string; timestamp?: number }) {
  if (!e.email || !e.event) return;
  const email = norm(e.email);
  const at = (Number(e.timestamp) || Date.now() / 1000) * 1000;
  if (e.event === 'delivered' || e.event === 'open' || e.event === 'click') {
    recent.delete(email);
    return;
  }
  if (!['deferred', 'bounce', 'dropped', 'blocked'].includes(e.event)) return;
  const reason = String(e.reason ?? e.response ?? '').slice(0, 500);
  const kind = e.event === 'dropped' && /spam/i.test(reason) ? 'SPAM' : classifyReason(reason, e.type === 'blocked' ? 'blocked' : e.event);
  recent.set(email, { kind, reason, event: e.event, at });
  if (recent.size > 20_000) prune();
}

/**
 * Status untuk app (2.5.2) saat layar menunggu email terbuka. Hanya untuk alamat yang baru
 * dikirimi kode / link (≤ 1 jam) → tidak bisa dipakai menebak alamat lain.
 */
export function deliveryStatusFor(email: string): { state: 'unknown' | 'ok' | 'problem'; kind?: DeliveryKind; message?: string } {
  prune();
  const k = norm(email);
  const req = sentTo.get(k);
  if (!req) return { state: 'unknown' };
  const ev = recent.get(k);
  if (!ev || ev.at < req) return { state: 'ok' };
  return { state: 'problem', kind: ev.kind, message: deliveryMessage(ev.kind) };
}

// ------------------------------------------------------------------ cek daftar tekan sebelum kirim
const supCache = new Map<string, { at: number; v: { list: string; reason: string; created: number } | null }>();

async function sg(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: unknown }> {
  const key = process.env.SENDGRID_API_KEY;
  if (!key) return { ok: false, status: 0, data: null };
  try {
    const res = await fetch(`${SG}${path}`, { ...init, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(4000) });
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

async function suppressionOf(email: string): Promise<{ list: string; reason: string; created: number } | null> {
  const k = norm(email);
  const c = supCache.get(k);
  if (c && Date.now() - c.at < 5 * 60_000) return c.v;
  const enc = encodeURIComponent(k);
  const lists = ['bounces', 'blocks', 'invalid_emails', 'spam_reports'] as const;
  const res = await Promise.all(lists.map((l) => sg(`/suppression/${l}/${enc}`)));
  let v: { list: string; reason: string; created: number } | null = null;
  res.forEach((r, i) => {
    if (v || !r.ok || !Array.isArray(r.data) || !r.data.length) return;
    const row = r.data[0] as { reason?: string; status?: string; created?: number };
    v = { list: lists[i]!, reason: `${row.status ?? ''} ${row.reason ?? ''}`.trim(), created: Number(row.created) || 0 };
  });
  supCache.set(k, { at: Date.now(), v });
  return v;
}

/**
 * Sebelum mengirim kode / link ke email. null = boleh kirim.
 * `{ problem }` = jangan kirim, tampilkan pesan. `{ note }` = kirim, tambahkan catatan.
 * API SendGrid gagal / tanpa izin → null (tidak menghalangi pengiriman).
 */
export async function checkBeforeSend(email: string, ctx: EmailCtx = 'login'): Promise<{ problem?: DeliveryProblem; note?: string } | null> {
  // Penolakan yang baru masuk lewat webhook (mis. kotak masuk penuh beberapa menit lalu).
  const ev = recent.get(norm(email));
  if (ev && Date.now() - ev.at < 30 * 60_000 && ev.kind === 'FULL') {
    return { note: 'Catatan: sebelumnya kotak masuk email Anda penuh. Pastikan sudah dikosongkan supaya email bisa masuk.' };
  }
  const sup = await suppressionOf(email).catch(() => null);
  if (!sup) return null;
  if (sup.list === 'spam_reports') return { problem: { kind: 'SPAM', message: deliveryMessage('SPAM', ctx), temporary: false } };
  const kind = sup.list === 'invalid_emails' ? 'INVALID' : classifyReason(sup.reason, sup.list === 'blocks' ? 'blocked' : 'bounce');
  // Penuh / diblokir sementara → hapus dari daftar tekan dan coba kirim lagi (mungkin sudah pulih).
  if (kind === 'FULL' || (sup.list === 'blocks' && kind !== 'NOT_EXIST')) {
    const del = await sg(`/suppression/${sup.list}/${encodeURIComponent(norm(email))}`, { method: 'DELETE' });
    supCache.delete(norm(email));
    if (del.ok || del.status === 404) {
      logger.info({ list: sup.list, kind }, '[email-delivery] dihapus dari daftar tekan, kirim ulang');
      return {
        note:
          kind === 'FULL'
            ? 'Catatan: sebelumnya email ke alamat ini ditolak karena kotak masuk penuh. Pastikan ruang penyimpanan email Anda cukup.'
            : 'Catatan: email ke alamat ini sebelumnya ditahan penyedia email. Bila tidak ada di Inbox, cek folder Spam.',
      };
    }
    // Kunci tanpa izin hapus → jemaat tetap diberi tahu.
    return { problem: { kind, message: deliveryMessage(kind, ctx), temporary: true } };
  }
  return { problem: { kind, message: deliveryMessage(kind, ctx), temporary: false } };
}

/**
 * Dipakai route sebelum mengirim kode / link: masalah → lempar 422 EMAIL_UNDELIVERABLE
 * (pesan tampil apa adanya di app semua versi). Kembalian = catatan untuk pesan sukses.
 */
export async function guardEmailSend(email: string, ctx: EmailCtx): Promise<string | null> {
  const r = await checkBeforeSend(email, ctx).catch(() => null);
  if (r?.problem) {
    logger.info({ kind: r.problem.kind, ctx }, '[email-delivery] tidak dikirim, alamat di daftar tekan');
    throw new ApiError(422, 'EMAIL_UNDELIVERABLE', r.problem.message, { kind: r.problem.kind });
  }
  markEmailRequested(email);
  return r?.note ?? null;
}
