/**
 * "Aturan event ini" — ringkasan konfigurasi event dalam bahasa sederhana untuk
 * Portal (detail event → tab Peserta, bagian buka-tutup). Semua angka & jam
 * dihitung dari aturan server yang sebenarnya (self-checkin, scan-window,
 * auto-cancel, event-time) supaya tidak berbeda dengan yang dialami jemaat.
 */
import { prisma } from '@ecc/database';
import { NotFound } from './errors.js';
import { CHECKIN_CFG_SELECT, checkinBounds, closeRuleText, fmtMenit, hhmmToMin, openRuleText, regCloseRuleText, formatMeters } from './self-checkin.js';
import { SCAN_AFTER_MIN, SCAN_BEFORE_MIN } from './scan-window.js';
import { eventCancelClosesAt, eventOnlineRegClosesAt, eventRegistrationClosesAt, eventStartsAt } from './event-time.js';
import { requiresPayment } from './event-payment.js';
import { walkInAllowed } from './event-walkin.js';
import { calendarDateOf, instantInTzLabel, tzOr } from './tz.js';
import { KIDS_POINT_VIA_LABEL, type KidsPointVia } from '@ecc/shared-types';

export type RuleTone = 'info' | 'ok' | 'warn' | 'off';
export type EventRule = { key: string; judul: string; isi: string; tone: RuleTone };

const rupiah = (n: number) => `Rp ${Math.round(n).toLocaleString('id-ID')}`;

export async function buildEventRules(eventId: string): Promise<EventRule[]> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(eventId)) throw NotFound('Event tidak ditemukan');
  const ev = await prisma.event.findUnique({
    where: { id: eventId },
    select: {
      tanggalMulai: true,
      tanggalSelesai: true,
      jamMulai: true,
      jamSelesai: true,
      tipeBayar: true,
      nominal: true,
      quotaPeserta: true,
      grupSesi: true,
      butuhKehadiran: true,
      allowSelfCheckin: true,
      wajibDaftar: true,
      isKidsEvent: true,
      kidsPoint: true,
      kidsPointVia: true,
      selfCheckinRadiusM: true,
      modeEvent: true,
      online: { select: { visibilitas: true, bukaMenit: true } },
      latitude: true,
      isPublic: true,
      ...CHECKIN_CFG_SELECT,
      cabang: { select: { nama: true, kota: true, timezone: true, latitude: true } },
    },
  });
  if (!ev) throw NotFound('Event tidak ditemukan');
  const tz = tzOr(ev.cabang?.timezone);
  const cab = ev.cabang ? { nama: ev.cabang.nama, kota: ev.cabang.kota } : undefined;
  const at = (d: Date) => instantInTzLabel(d, tz, true, cab);
  const paid = requiresPayment(ev);
  const walkIn = walkInAllowed(ev);
  const rules: EventRule[] = [];

  // 1. Pendaftaran
  if (walkIn) {
    rules.push({
      key: 'daftar',
      judul: 'Pendaftaran',
      isi: `Tidak wajib daftar. Jemaat boleh langsung datang; kehadirannya tetap tercatat lewat self check-in atau scan petugas. ${ev.tipeBayar === 'NOMINAL_BEBAS' ? `Daftar & memberi (sukarela) lewat Els App hanya selama event berlangsung (${at(eventStartsAt(ev, tz))} – ${at(eventOnlineRegClosesAt(ev, tz))}).` : `Yang mau daftar dulu tetap bisa lewat Els App sampai ${regCloseRuleText(ev, 'event')} (${at(eventRegistrationClosesAt(ev, tz))}).`}`,
      tone: 'ok',
    });
  } else if (ev.tipeBayar === 'NOMINAL_BEBAS') {
    rules.push({
      key: 'daftar',
      judul: 'Pendaftaran & pemberian',
      isi: `Jemaat daftar & memberi (sukarela) lewat Els App${ev.isPublic ? ' atau website' : ''} hanya selama event berlangsung: dibuka saat event mulai (${at(eventStartsAt(ev, tz))}) sampai event selesai (${at(eventOnlineRegClosesAt(ev, tz))}). Di luar periode itu tombol "Beri" nonaktif; admin di Portal tetap bisa menambahkan.`,
      tone: 'info',
    });
  } else {
    rules.push({
      key: 'daftar',
      judul: 'Pendaftaran',
      isi: `Jemaat daftar sendiri lewat Els App${ev.isPublic ? ' atau website' : ''} sampai ${regCloseRuleText(ev, 'event')} (${at(eventRegistrationClosesAt(ev, tz))}). Setelah itu pendaftaran online ditutup — hanya admin di Portal atau petugas di lokasi yang bisa menambahkan peserta.`,
      tone: 'info',
    });
  }

  // 2. Kuota
  rules.push(
    ev.quotaPeserta
      ? {
          key: 'kuota',
          judul: 'Kuota',
          isi: `Maksimal ${ev.quotaPeserta.toLocaleString('id-ID')} peserta. Kalau sudah penuh, jemaat tidak bisa daftar lagi dari app.${walkIn ? ' Yang datang tanpa daftar tetap dicatat walau kuota penuh.' : ''}`,
          tone: 'info',
        }
      : { key: 'kuota', judul: 'Kuota', isi: 'Tidak ada batas jumlah peserta.', tone: 'info' },
  );

  // 3. Biaya
  const nominal = Number(ev.nominal ?? 0);
  rules.push({
    key: 'biaya',
    judul: 'Biaya',
    isi:
      ev.tipeBayar === 'GRATIS'
        ? 'Gratis — tidak ada pembayaran.'
        : ev.tipeBayar === 'NOMINAL_TETAP'
          ? `Wajib bayar ${rupiah(nominal)}. Peserta upload bukti transfer di app, lalu admin memeriksanya di tab Pembayaran. Pendaftaran baru dianggap lunas setelah diverifikasi.`
          : paid
            ? `Sukarela dengan minimal ${rupiah(nominal)}. Bukti transfer diperiksa admin di tab Pembayaran.`
            : 'Sukarela — peserta boleh memberi berapa saja, atau tidak memberi.',
    tone: paid ? 'warn' : 'info',
  });

  // 4. Kehadiran
  if (!ev.butuhKehadiran) {
    rules.push({
      key: 'hadir',
      judul: 'Kehadiran',
      isi: 'Event ini tidak mencatat kehadiran — tidak ada QR, self check-in, maupun scan petugas. Tiket hanya sebagai tanda terdaftar.',
      tone: 'off',
    });
  } else {
    // Self check-in
    const sm = hhmmToMin(ev.jamMulai) ?? 0;
    let em = hhmmToMin(ev.jamSelesai) ?? 24 * 60 - 1;
    const d0 = calendarDateOf(ev.tanggalMulai, tz);
    const d1 = calendarDateOf(ev.tanggalSelesai ?? ev.tanggalMulai, tz);
    if (!ev.tanggalSelesai && em <= sm) em = 24 * 60 - 1;
    const b = checkinBounds(d0, sm, d1, em, tz, ev);
    if (ev.allowSelfCheckin) {
      const online = ev.modeEvent === 'ONLINE' || ev.modeEvent === 'HYBRID';
      const radius = online ? null : ev.selfCheckinRadiusM;
      const hasPoint = ev.latitude != null || ev.cabang?.latitude != null;
      rules.push({
        key: 'self',
        judul: 'Self check-in (dari HP jemaat)',
        isi: `Dibuka ${openRuleText(ev, 'event')} (${at(b.opens)}) dan ditutup ${closeRuleText(ev, 'event')} (${at(b.closes)}). ${
          radius && hasPoint
            ? `Jemaat harus berada dalam jarak ${formatMeters(radius)} dari lokasi event.`
            : 'Bisa dilakukan dari mana saja (tidak dicek lokasinya).'
        }`,
        tone: 'ok',
      });
    } else {
      rules.push({
        key: 'self',
        judul: 'Self check-in (dari HP jemaat)',
        isi: 'Tidak aktif — jemaat tidak bisa check-in sendiri. Kehadiran dicatat lewat scan petugas atau admin di Portal.',
        tone: 'off',
      });
    }
    // Scan petugas
    rules.push({
      key: 'scan',
      judul: 'Scan oleh petugas',
      isi: `Petugas scan QR peserta mulai ${fmtMenit(SCAN_BEFORE_MIN)} sebelum event dimulai sampai akhir hari. Yang discan lebih dari ${fmtMenit(SCAN_AFTER_MIN)} setelah mulai tetap tercatat hadir, dengan tanda "terlambat". Yang bisa scan: petugas pelayanan yang diberi izin scan (tab Pelayanan & Volunteer) dan admin event.`,
      tone: 'info',
    });
    // Tamu / walk-in
    rules.push({
      key: 'walkin',
      judul: 'Tamu & yang datang tanpa daftar',
      isi: walkIn
        ? 'Petugas bisa langsung scan jemaat yang belum daftar, dan mencatat tamu baru lewat tombol Tamu Walk-in. Semuanya langsung tercatat hadir.'
        : `Tamu yang datang tanpa daftar dicatat lewat tombol Tamu Walk-in (di Portal atau app petugas)${paid ? ', termasuk pembayarannya di tempat' : ''}. Jemaat yang belum daftar ditambahkan lewat "Daftarkan Jemaat".`,
      tone: 'info',
    });
    // Batal otomatis
    const autoAt = b.closes > b.end ? b.closes : b.end;
    rules.push({
      key: 'auto',
      judul: 'Batal otomatis kalau tidak datang',
      isi: `Peserta yang belum hadir dibatalkan otomatis pada ${at(autoAt)} (setelah acara selesai dan batas self check-in lewat).${paid ? ' Peserta yang sudah bayar atau menunggu verifikasi tidak ikut dibatalkan.' : ''} Kalau ternyata ia hadir, petugas atau admin tetap bisa check-in dengan "Tetap check-in".`,
      tone: 'warn',
    });
  }

  // 5. Batal sendiri
  rules.push({
    key: 'batal',
    judul: 'Membatalkan pendaftaran',
    isi: `Jemaat bisa membatalkan sendiri di app sampai ${at(eventCancelClosesAt(ev, tz))}${paid ? ', selama belum bayar. Yang sudah bayar / menunggu verifikasi hanya bisa dibatalkan admin (untuk urusan pengembalian dana)' : ''}. Admin bisa membatalkan kapan saja di Portal.`,
    tone: 'info',
  });

  // 6. Grup sesi
  if (ev.grupSesi) {
    rules.push({
      key: 'sesi',
      judul: 'Grup sesi',
      isi: `Event ini termasuk grup sesi "${ev.grupSesi}". Satu orang hanya bisa ikut satu event dari grup sesi yang sama (mis. memilih salah satu kelas).`,
      tone: 'info',
    });
  }

  // Acara online / hybrid (2026-12)
  if (ev.modeEvent === 'ONLINE' || ev.modeEvent === 'HYBRID') {
    const o = ev.online;
    rules.push({
      key: 'online',
      judul: ev.modeEvent === 'HYBRID' ? 'Hybrid (di lokasi & online)' : 'Acara online',
      isi: o
        ? `Link acara online tampil di detail event mulai ${o.bukaMenit ? `${o.bukaMenit} menit sebelum mulai` : 'saat mulai'} sampai event selesai, untuk ${
            o.visibilitas === 'PESERTA' ? 'peserta terdaftar saja (diri / keluarga) dan pelayan event' : 'semua yang bisa membuka event'
          }.${ev.butuhKehadiran ? ' Peserta wajib self check-in dulu sebelum link muncul (lokasi tidak dicek).' : ''} Tombol "Gabung online" ada di Els App 2.5.2; app lama melihat link di deskripsi.`
        : 'Link acara online belum diisi — isi di form event.',
      tone: o ? 'info' : 'warn',
    });
  }

  // 7. Admin Portal
  rules.push({
    key: 'admin',
    judul: 'Admin di Portal',
    isi: 'Admin event bisa menambah dan membatalkan peserta kapan saja, serta check-in peserta tanpa terikat jam di atas (untuk koreksi). Di hari acara, peserta yang ditambahkan admin bisa langsung ditandai hadir.',
    tone: 'info',
  });
  // Event anak — point CKids otomatis (2026-12)
  if (ev.isKidsEvent) {
    const via = ev.kidsPointVia.map((v) => KIDS_POINT_VIA_LABEL[v as KidsPointVia] ?? v);
    const pts = ev.kidsPoint ?? 0;
    rules.push({
      key: 'event-anak',
      judul: 'Event anak & point',
      isi:
        'Hanya anak sampai usia 13 tahun (atau tanggungan / tamu anak tanpa tanggal lahir) yang bisa didaftarkan; orang tua mendaftarkan anaknya. ' +
        (pts > 0 && via.length
          ? `Setiap anak yang hadir mendapat ${pts} point CKids (sekali per anak). Point diberikan ${via.map((v) => v.charAt(0).toLowerCase() + v.slice(1)).join(', atau ')}.${
              !ev.kidsPointVia.includes('SELF') && ev.kidsPointVia.includes('SCAN')
                ? ' Bila orang tua mencatat kehadiran anak dari Els App, point belum masuk — orang tua diberi tahu untuk membawa anaknya ke petugas, lalu point diberikan saat QR anak di-scan.'
                : ''
            }${!ev.butuhKehadiran ? ' Event ini belum mencatat kehadiran, jadi point belum bisa diberikan.' : ''}`
          : 'Tanpa point otomatis (point reward kosong atau belum ada cara check-in yang dipilih).'),
      tone: pts > 0 && via.length && ev.butuhKehadiran ? 'ok' : 'warn',
    });
  }

  return rules;
}
