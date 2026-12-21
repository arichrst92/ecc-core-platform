/**
 * Tiket event saya (mobile "Reservasi Saya" → tab Event) — /admin/me/event-tiket
 *
 *   GET /?scope=upcoming|history[&eventId=]
 *     Pendaftaran event milik saya, keluarga/tanggungan, dan tamu saya
 *     (lintas event), satu baris = satu tiket (satu orang).
 *     upcoming : belum BATAL dan event belum selesai (zona waktu cabang)
 *     history  : event sudah selesai atau pendaftaran BATAL (100 terbaru)
 *
 * QR tiket = kode jemaat peserta (sama dengan kartu QR; dipindai usher).
 * Check-in mandiri per tiket memakai POST /admin/me/event-checkin/:eventId.
 */
import { notifyEventCancelledBy } from '../../lib/ticket-cancel-notify.js';
import { Router, type Request } from 'express';
import { prisma } from '@ecc/database';
import { BadRequest, NotFound, Unauthorized } from '../../lib/errors.js';
import { familyOf } from '../../lib/family.js';
import { checkinRuleInfo, eventSelfCheckinWindow, legacyWindowTimes, venueInfo, venuePoint } from '../../lib/self-checkin.js';
import { isLegacyApp } from '../../lib/client-kind.js';
import { tzOr } from '../../lib/tz.js';
import { eventCancelClosesAt, eventEndsAt } from '../../lib/event-time.js';
import { revokeEventRole } from '../../lib/event-role.js';
import { audit } from '../../lib/audit.js';
import { paymentStatusOf } from '../../lib/event-payment.js';
import { guestKategori, tamuRelasiLabel } from '../../lib/attendance-report.js';
import { eventServingKeys } from '../../lib/pelayan-autohadir.js';

export const meEventTiketRouter = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Boleh dibatalkan sendiri dari tiket: belum hadir/batal, belum ada uang
 * (gratis atau belum bayar — yang lunas / menunggu verifikasi lewat admin),
 * dan event belum dimulai.
 */
function canCancelTicket(
  status: string,
  payment: 'GRATIS' | 'LUNAS' | 'MENUNGGU' | 'BELUM_BAYAR' | 'PELAYANAN',
  startsAt: Date,
  now: Date,
): boolean {
  if (status === 'HADIR' || status === 'BATAL' || status === 'BAYAR') return false;
  if (payment !== 'GRATIS' && payment !== 'BELUM_BAYAR') return false;
  return now < startsAt;
}

function me(req: Request) {
  if (!req.user) throw Unauthorized();
  return req.user;
}

meEventTiketRouter.get('/', async (req, res) => {
  const u = me(req);
  const scope = req.query.scope === 'history' ? 'history' : 'upcoming';
  // eventId boleh UUID atau slug (halaman event app dibuka via slug). Bila
  // parameter dikirim tapi event tidak ditemukan → daftar kosong, JANGAN
  // jatuh ke "semua tiket" (dulu slug diabaikan → semua event tampil).
  const rawEventId = typeof req.query.eventId === 'string' ? req.query.eventId.trim() : '';
  let eventId: string | undefined;
  if (rawEventId) {
    if (UUID_RE.test(rawEventId)) eventId = rawEventId;
    else {
      const ev = await prisma.event.findFirst({ where: { slug: rawEventId }, select: { id: true } });
      if (!ev) return res.json({ success: true, data: { tickets: [], serverNow: new Date().toISOString() } });
      eventId = ev.id;
    }
  }

  const fam = await familyOf(u.jemaatId);
  const ids = [u.jemaatId, ...fam.keys()];
  const rows = await prisma.eventParticipation.findMany({
    where: {
      OR: [{ jemaatId: { in: ids } }, { invitedByJemaatId: u.jemaatId }],
      ...(eventId ? { eventId } : {}),
      event: { isActive: true },
    },
    orderBy: [{ event: { tanggalMulai: scope === 'history' ? 'desc' : 'asc' } }, { registeredAt: 'asc' }],
    take: 300,
    select: {
      id: true,
      status: true,
      registeredAt: true,
      attendedAt: true,
      checkinMethod: true,
      jemaat: { select: { id: true, namaLengkap: true, kode: true, fotoUrl: true, isTamu: true, isActive: true, tamuKategori: true, noHp: true, noHpKontak: true } },
      nominalBayar: true,
      donations: { select: { status: true, nominalBayar: true, tambahan: true } },
      event: {
        select: {
          id: true,
          judul: true,
          slug: true,
          heroImageUrl: true,
          tanggalMulai: true,
          tanggalSelesai: true,
          jamMulai: true,
          jamSelesai: true,
          lokasi: true,
          mapsUrl: true,
          latitude: true,
          longitude: true,
          selfCheckinRadiusM: true,
          modeEvent: true,
          tipeBayar: true,
          nominal: true,
          isActive: true,
          butuhKehadiran: true,
          allowSelfCheckin: true,
          registrasiTutupMenit: true,
          checkinBukaMenit: true,
          checkinTutupMenit: true,
          checkinTutupAcuan: true,
          cabang: { select: { nama: true, timezone: true, latitude: true, longitude: true, mapsUrl: true } },
        },
      },
    },
  });

  const now = new Date();
  const legacy = isLegacyApp(req);
  // Pemilik tiket bertugas sebagai pelayan event ini (2026-12) → dicatat hadir otomatis.
  const serving = await eventServingKeys(rows.filter((r) => r.status !== 'BATAL').map((r) => ({ jemaatId: r.jemaat.id, eventId: r.event.id })));
  const data = rows
    .map((r) => {
      const ev = r.event;
      const tz = tzOr(ev.cabang?.timezone);
      const win = eventSelfCheckinWindow(ev, now, tz);
      const ended = !!win.closesAt && now > new Date(win.closesAt);
      // Tab: pindah ke Riwayat begitu event SELESAI (jam selesai). Yang belum
      // check-in tetap di Mendatang sampai jendela self check-in tutup (+30 menit).
      // Jendela check-in kini ±30 menit dari MULAI → waktu selesai dihitung terpisah.
      const endAt = eventEndsAt(ev, tz).getTime();
      const finished = endAt != null && now.getTime() > endAt && (r.status === 'HADIR' || r.status === 'BATAL' || ended);
      // Bukti di partisipasi juga dihitung "menunggu"; sukarela tanpa minimum = tidak wajib bayar.
      const payment = paymentStatusOf(ev, r);
      // Nominal yang diberikan (tiket: "Biaya"). Pembayaran pertama bisa tercatat di
      // partisipasi (daftar lewat web/app, lalu di-approve) tanpa baris donasi —
      // dulu hanya donasi yang dihitung, jadi tiket sukarela menampilkan nominal
      // MINIMAL event. Lunas → total terkonfirmasi; belum ada → total menunggu verifikasi.
      const hasPrimary = r.donations.some((d) => !d.tambahan);
      const pays: { status: string; n: number }[] = [
        ...(!hasPrimary && Number(r.nominalBayar ?? 0) > 0
          ? [
              {
                status: r.status === 'BAYAR' || r.status === 'HADIR' ? 'BAYAR' : r.status === 'MENUNGGU_VERIFIKASI' ? 'MENUNGGU_VERIFIKASI' : 'DAFTAR',
                n: Number(r.nominalBayar),
              },
            ]
          : []),
        ...r.donations.map((d) => ({ status: d.status, n: Number(d.nominalBayar) })),
      ];
      const sumOf = (st: string) => pays.filter((x) => x.status === st).reduce((a, x) => a + x.n, 0);
      const totalBayar = sumOf('BAYAR') || sumOf('MENUNGGU_VERIFIKASI');
      // CONFIRMED = sudah diverifikasi; PENDING = nominal masih menunggu verifikasi (2026-11).
      const totalBayarStatus = sumOf('BAYAR') ? 'CONFIRMED' : sumOf('MENUNGGU_VERIFIKASI') ? 'PENDING' : null;
      const canCancel = ev.isActive && canCancelTicket(r.status, payment, eventCancelClosesAt(ev, tz), now);
      // Tamu: label memuat kategori (Visitor / New Comer) — teks dari server, jadi
      // tampil di detail tiket & tiket penuh semua versi app tanpa update (2026-12).
      // Tamu yang ada di peta keluarga (relasi "Tamu") juga diberi kategori — dulu peta
      // keluarga didahulukan sehingga label tetap "Tamu" saja.
      const famRel = fam.get(r.jemaat.id) ?? null;
      const relasiDasar =
        r.jemaat.id === u.jemaatId
          ? null
          : r.jemaat.isTamu || famRel === 'Tamu'
            ? tamuRelasiLabel(r.jemaat.tamuKategori)
            : famRel;
      // Pelayan event ini: badge dari server → tampil di semua versi app tanpa update.
      const melayani = serving.has(`${r.jemaat.id}|${r.event.id}`);
      const relasi = melayani ? (relasiDasar ? `${relasiDasar} · Melayani` : 'Anda melayani di event ini') : relasiDasar;
      return {
        id: r.id,
        status: r.status,
        registeredAt: r.registeredAt,
        attendedAt: r.attendedAt,
        checkinMethod: r.checkinMethod,
        payment,
        totalBayar,
        totalBayarStatus,
        canCancel,
        isSelf: r.jemaat.id === u.jemaatId,
        relasi,
        melayani,
        jemaat: {
          id: r.jemaat.id,
          namaLengkap: r.jemaat.namaLengkap,
          kode: r.jemaat.kode,
          fotoUrl: r.jemaat.fotoUrl,
          isTamu: r.jemaat.isTamu,
          tamuKategori: r.jemaat.isTamu ? guestKategori(r.jemaat.tamuKategori) : null,
          // "Share tiket" (2.5.1): no HP pemegang tiket keluarga / tamu untuk kirim langsung ke WhatsApp-nya.
          noHp: r.jemaat.id === u.jemaatId ? null : (r.jemaat.noHp ?? r.jemaat.noHpKontak ?? null),
        },
        event: {
          id: ev.id,
          judul: ev.judul,
          slug: ev.slug,
          heroImageUrl: ev.heroImageUrl,
          tanggalMulai: ev.tanggalMulai,
          tanggalSelesai: ev.tanggalSelesai,
          jamMulai: ev.jamMulai,
          jamSelesai: ev.jamSelesai,
          lokasi: ev.lokasi,
          // Petunjuk arah: link event → (bila event tanpa titik sendiri) link cabang.
          mapsUrl: ev.mapsUrl ?? (ev.latitude == null ? ev.cabang?.mapsUrl : null) ?? null,
          latitude: ev.latitude ?? ev.cabang?.latitude ?? null,
          longitude: ev.longitude ?? ev.cabang?.longitude ?? null,
          tipeBayar: ev.tipeBayar,
          nominal: ev.nominal != null ? Number(ev.nominal) : null,
          // false = event tidak mencatat kehadiran → app (build berikutnya) tidak menampilkan QR.
          butuhKehadiran: ev.butuhKehadiran,
          cabang: ev.cabang ? { nama: ev.cabang.nama } : null,
          timezone: tz,
        },
        // Check-in mandiri lewat tiket: hanya kalau event mengizinkan.
        selfCheckin: {
          enabled: ev.allowSelfCheckin && ev.butuhKehadiran,
          // App ≤ 2.5.0 menghitung jam tiket dari opensAt + 15 / closesAt − 30 →
          // bentuk bawaan; 2.5.1 memakai startAt/endAt + angka aturan event ini.
          ...(legacy ? legacyWindowTimes(win.startAt, win.endAt) : { opensAt: win.opensAt, closesAt: win.closesAt }),
          startAt: win.startAt,
          endAt: win.endAt,
          ...checkinRuleInfo(ev),
          // Event online / hybrid → self check-in dari mana saja.
          venue: venueInfo(ev.modeEvent === 'ONLINE' || ev.modeEvent === 'HYBRID' ? null : ev.selfCheckinRadiusM, venuePoint(ev, ev.cabang)),
        },
        _ended: ended,
        _finished: finished,
      };
    })
    .filter((t) =>
      eventId
        ? t.status !== 'BATAL' || scope === 'history'
        : scope === 'upcoming'
          ? t.status !== 'BATAL' && !t._finished
          : t.status === 'BATAL' || t._finished,
    )
    .slice(0, 100)
    .map(({ _ended, _finished, ...t }) => ({ ...t, ended: _ended }));

  // serverNow: app menghitung jendela check-in dengan jam server (bukan jam HP).
  res.json({ success: true, data: { tickets: data, serverNow: now.toISOString() } });
});

/**
 * POST /admin/me/event-tiket/:id/cancel — batalkan tiket event (diri sendiri,
 * keluarga, atau tamu yang saya undang). Aturan = canCancelTicket di atas.
 * Soft cancel (status BATAL) → kuota kembali tersedia.
 */
meEventTiketRouter.post('/:id/cancel', async (req, res) => {
  const u = me(req);
  if (!UUID_RE.test(req.params.id ?? '')) throw NotFound('Tiket tidak ditemukan');
  const p = await prisma.eventParticipation.findUnique({
    where: { id: req.params.id },
    select: {
      id: true,
      eventId: true,
      jemaatId: true,
      status: true,
      invitedByJemaatId: true,
      jemaat: { select: { namaLengkap: true } },
      donations: { select: { status: true } },
      event: {
        select: {
          id: true,
          slug: true,
          judul: true,
          isActive: true,
          tipeBayar: true,
          nominal: true,
          tanggalMulai: true,
          jamMulai: true,
          registrasiTutupMenit: true,
          cabang: { select: { timezone: true } },
        },
      },
    },
  });
  if (!p) throw NotFound('Tiket tidak ditemukan');
  const fam = await familyOf(u.jemaatId);
  if (p.jemaatId !== u.jemaatId && !fam.has(p.jemaatId) && p.invitedByJemaatId !== u.jemaatId) {
    throw NotFound('Tiket tidak ditemukan');
  }
  if (p.status === 'BATAL') return res.json({ success: true, data: { id: p.id, status: p.status }, meta: { alreadyCancelled: true } });

  const tz = tzOr(p.event.cabang?.timezone);
  const payment = paymentStatusOf(p.event, p);
  if (p.status === 'HADIR') throw BadRequest(`${p.jemaat.namaLengkap} sudah hadir — tiket tidak bisa dibatalkan.`);
  if (payment === 'LUNAS' || payment === 'MENUNGGU') {
    throw BadRequest('Tiket yang sudah dibayar / menunggu verifikasi pembayaran dibatalkan lewat admin event.');
  }
  if (!p.event.isActive || !canCancelTicket(p.status, payment, eventCancelClosesAt(p.event, tz), new Date())) {
    throw BadRequest('Tiket tidak bisa dibatalkan karena event sudah dimulai.');
  }

  const updated = await prisma.eventParticipation.update({
    where: { id: p.id },
    data: { status: 'BATAL', cancelledAt: new Date(), cancelReason: 'SELF' }, // Batal Mandiri (2026-12)
    select: { id: true, status: true, cancelledAt: true },
  });
  await revokeEventRole(p.eventId, p.jemaatId).catch(() => 0);
  void notifyEventCancelledBy([p.jemaatId], u.jemaatId, p.event);
  audit(req, {
    action: 'UPDATE',
    resource: 'event_participation',
    resourceId: p.id,
    resourceLabel: `Batal tiket: ${p.jemaat.namaLengkap} @ ${p.event.judul}`,
    metadata: { kind: 'event-ticket-self-cancel', previousStatus: p.status },
  });
  res.json({ success: true, data: updated });
});
