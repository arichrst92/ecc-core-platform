/**
 * Agregasi laporan kehadiran (ibadah & event) — fungsi murni (tanpa DB)
 * supaya mudah di-test. Route `routes/admin/report.ts` yang mengambil data.
 */

// LATE (2026-11) = sudah reservasi/terdaftar, discan petugas lewat 30 menit setelah mulai
// (dulu dicatat WALK_IN sehingga tercampur dengan tamu walk-in).
// PELAYAN (2026-12) = pelayan yang bertugas, dicatat hadir otomatis (lib/pelayan-autohadir.ts).
export const CHECKIN_METHODS = ['SCAN', 'SELF', 'WALK_IN', 'LATE', 'MANUAL', 'PELAYAN', 'UNKNOWN'] as const;
export type CheckinMethod = (typeof CHECKIN_METHODS)[number];

export const METHOD_LABEL: Record<CheckinMethod, string> = {
  SCAN: 'Scan usher',
  SELF: 'Self check-in',
  WALK_IN: 'Walk-in (tamu)',
  LATE: 'Scan terlambat',
  MANUAL: 'Manual admin',
  PELAYAN: 'Pelayan (otomatis)',
  UNKNOWN: 'Tidak tercatat',
};

export type MethodCount = Record<CheckinMethod, number>;
export const emptyMethods = (): MethodCount => ({ SCAN: 0, SELF: 0, WALK_IN: 0, LATE: 0, MANUAL: 0, PELAYAN: 0, UNKNOWN: 0 });

export function normMethod(m: string | null | undefined): CheckinMethod {
  return (CHECKIN_METHODS as readonly string[]).includes(m ?? '') ? (m as CheckinMethod) : 'UNKNOWN';
}

/** Tamu = data tamu (isTamu) atau datang sebagai tamu (guestSource terisi). */
export const isGuestRow = (r: { guestSource: string | null; jemaat: { isTamu: boolean } }) =>
  r.jemaat.isTamu || !!r.guestSource;

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Kategori tamu (Visitor / New Comer) — dihitung per orang unik. Tanpa kategori = Visitor. */
export type GuestKategori = 'VISITOR' | 'NEW_COMER';
export const guestKategori = (v: string | null | undefined): GuestKategori => (v === 'NEW_COMER' ? 'NEW_COMER' : 'VISITOR');
/** Label relasi tamu di tiket, mis. "Tamu · Visitor" (kategori kosong = Visitor). */
export const tamuRelasiLabel = (v: string | null | undefined): string =>
  `Tamu · ${guestKategori(v) === 'NEW_COMER' ? 'New Comer' : 'Visitor'}`;
export const countKategori = (guests: { kategori: GuestKategori }[]): Record<GuestKategori, number> => ({
  VISITOR: guests.filter((g) => g.kategori === 'VISITOR').length,
  NEW_COMER: guests.filter((g) => g.kategori === 'NEW_COMER').length,
});

/** Senin (YYYY-MM-DD) dari minggu tanggal kalender `d` (UTC midnight). */
export function weekStart(d: Date): string {
  const dow = (d.getUTCDay() + 6) % 7;
  return ymd(new Date(d.getTime() - dow * 86_400_000));
}

/**
 * Label pekan untuk tren ibadah = hari MINGGU pekan itu (pekan Senin–Minggu),
 * supaya ibadah Sabtu & Minggu satu akhir pekan tergabung dan labelnya
 * tanggal Minggu (hari ibadah utama), bukan Senin.
 */
export function weekSunday(d: Date): string {
  const dow = (d.getUTCDay() + 6) % 7;
  return ymd(new Date(d.getTime() + (6 - dow) * 86_400_000));
}

// ============================================================
// Ibadah
// ============================================================

export interface IbadahAttendanceRow {
  ibadahId: string;
  tanggalIbadah: Date;
  checkinMethod: string | null;
  guestSource: string | null;
  invitedByJemaatId: string | null;
  jemaat: { id: string; namaLengkap: string; noHp: string | null; noHpKontak?: string | null; isTamu: boolean; tamuKategori?: string | null };
}

export interface OccurrenceKey {
  ibadahId: string;
  tanggal: string; // YYYY-MM-DD
}

export interface IbadahReport {
  summary: {
    totalHadir: number;
    jemaatHadir: number; // kehadiran jemaat (bukan unik)
    tamuHadir: number;
    uniqueJemaat: number;
    uniqueTamu: number;
    tamuBaru: number; // tamu unik yang kunjungan pertamanya ada di periode ini
    /** Tamu unik per kategori. */
    tamuKategori: Record<GuestKategori, number>;
    pertemuan: number; // pertemuan terjadwal di periode (s.d. hari ini)
    pertemuanAdaKehadiran: number;
    rataRata: number; // rata-rata hadir per pertemuan yang ada kehadirannya
    methods: MethodCount;
  };
  trend: { week: string; jemaat: number; tamu: number }[];
  occurrences: {
    ibadahId: string;
    tanggal: string;
    total: number;
    jemaat: number;
    tamu: number;
    tamuBaru: number;
    methods: MethodCount;
  }[];
  guests: {
    id: string;
    namaLengkap: string;
    noHp: string | null;
    kunjungan: number; // di periode
    kunjunganPertama: string | null; // sepanjang waktu
    kunjunganTerakhir: string; // di periode
    isBaru: boolean;
    ibadahIds: string[];
    inviterIds: string[];
    walkIn: boolean;
    kategori: GuestKategori;
  }[];
}

/**
 * @param scheduled  pertemuan terjadwal di periode (sudah dibuang yang dibatalkan & yang di masa depan)
 * @param rows       kehadiran (status JOIN) di periode
 * @param firstVisit kunjungan pertama sepanjang waktu per tamu (jemaatId → Date)
 * @param from       awal periode (untuk menentukan tamu baru)
 */
export function buildIbadahReport(
  scheduled: OccurrenceKey[],
  rows: IbadahAttendanceRow[],
  firstVisit: Map<string, Date>,
  from: Date,
): IbadahReport {
  const key = (ibadahId: string, tanggal: string) => `${ibadahId}|${tanggal}`;
  const occ = new Map<string, IbadahReport['occurrences'][number]>();
  for (const s of scheduled) {
    occ.set(key(s.ibadahId, s.tanggal), { ...s, total: 0, jemaat: 0, tamu: 0, tamuBaru: 0, methods: emptyMethods() });
  }
  const methods = emptyMethods();
  const trend = new Map<string, { jemaat: number; tamu: number }>();
  const uniqueJemaat = new Set<string>();
  const guests = new Map<string, IbadahReport['guests'][number]>();
  let jemaatHadir = 0;
  let tamuHadir = 0;

  const isNew = (jemaatId: string) => {
    const f = firstVisit.get(jemaatId);
    return !f || f.getTime() >= from.getTime();
  };

  // Urut tanggal supaya "kunjungan pertama" tamu dihitung di pertemuan yang benar.
  const sorted = [...rows].sort((a, b) => a.tanggalIbadah.getTime() - b.tanggalIbadah.getTime());
  for (const r of sorted) {
    const tanggal = ymd(r.tanggalIbadah);
    const k = key(r.ibadahId, tanggal);
    let o = occ.get(k);
    if (!o) {
      // Kehadiran di tanggal yang tidak ada di jadwal (mis. jadwal diubah) tetap dihitung.
      o = { ibadahId: r.ibadahId, tanggal, total: 0, jemaat: 0, tamu: 0, tamuBaru: 0, methods: emptyMethods() };
      occ.set(k, o);
    }
    const m = normMethod(r.checkinMethod);
    const guest = isGuestRow(r);
    o.total++;
    o.methods[m]++;
    methods[m]++;
    const w = weekSunday(r.tanggalIbadah);
    const t = trend.get(w) ?? { jemaat: 0, tamu: 0 };
    if (guest) {
      o.tamu++;
      tamuHadir++;
      t.tamu++;
      const baru = isNew(r.jemaat.id);
      const g = guests.get(r.jemaat.id) ?? {
        id: r.jemaat.id,
        namaLengkap: r.jemaat.namaLengkap,
        noHp: r.jemaat.noHp ?? r.jemaat.noHpKontak ?? null,
        kunjungan: 0,
        kunjunganPertama: firstVisit.get(r.jemaat.id) ? ymd(firstVisit.get(r.jemaat.id)!) : tanggal,
        kunjunganTerakhir: tanggal,
        isBaru: baru,
        ibadahIds: [],
        inviterIds: [],
        walkIn: false,
        kategori: guestKategori(r.jemaat.tamuKategori),
      };
      // Tamu baru dihitung di pertemuan kunjungan pertamanya saja.
      if (baru && g.kunjunganPertama === tanggal && g.kunjungan === 0) o.tamuBaru++;
      g.kunjungan++;
      if (tanggal > g.kunjunganTerakhir) g.kunjunganTerakhir = tanggal;
      if (!g.ibadahIds.includes(r.ibadahId)) g.ibadahIds.push(r.ibadahId);
      if (r.invitedByJemaatId && !g.inviterIds.includes(r.invitedByJemaatId)) g.inviterIds.push(r.invitedByJemaatId);
      if (r.guestSource === 'WALK_IN') g.walkIn = true;
      guests.set(r.jemaat.id, g);
    } else {
      o.jemaat++;
      jemaatHadir++;
      t.jemaat++;
      uniqueJemaat.add(r.jemaat.id);
    }
    trend.set(w, t);
  }

  const occurrences = [...occ.values()].sort((a, b) => b.tanggal.localeCompare(a.tanggal) || a.ibadahId.localeCompare(b.ibadahId));
  const held = occurrences.filter((o) => o.total > 0).length;
  const total = jemaatHadir + tamuHadir;
  const guestList = [...guests.values()].sort(
    (a, b) => Number(b.isBaru) - Number(a.isBaru) || b.kunjunganTerakhir.localeCompare(a.kunjunganTerakhir),
  );
  return {
    summary: {
      totalHadir: total,
      jemaatHadir,
      tamuHadir,
      uniqueJemaat: uniqueJemaat.size,
      uniqueTamu: guests.size,
      tamuBaru: guestList.filter((g) => g.isBaru).length,
      tamuKategori: countKategori(guestList),
      pertemuan: occurrences.length,
      pertemuanAdaKehadiran: held,
      rataRata: held ? Math.round((total / held) * 10) / 10 : 0,
      methods,
    },
    trend: [...trend.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([week, v]) => ({ week, ...v })),
    occurrences,
    guests: guestList,
  };
}

// ============================================================
// Event
// ============================================================

export interface EventParticipationRow {
  eventId: string;
  status: string; // DAFTAR | MENUNGGU_VERIFIKASI | BAYAR | HADIR | BATAL
  checkinMethod: string | null;
  guestSource: string | null;
  invitedByJemaatId: string | null;
  /** NO_SHOW | SELF | ADMIN | TIADA | FORM_AUTO | FORM_ADMIN | null (2026-12). */
  cancelReason?: string | null;
  registeredAt?: Date | null;
  attendedAt?: Date | null;
  jemaat: { id: string; namaLengkap: string; noHp: string | null; noHpKontak?: string | null; isTamu: boolean; tamuKategori?: string | null };
}

/** Jenis batal — sama dengan lib/event-rekap.ts (dipisah supaya modul ini tetap tanpa database). */
export type BatalKey = 'NO_SHOW' | 'MANDIRI' | 'ADMIN' | 'FORM_AUTO' | 'LAINNYA';
export const batalKeyOf = (r: string | null | undefined): BatalKey =>
  r === 'NO_SHOW' ? 'NO_SHOW' : r === 'SELF' ? 'MANDIRI' : r === 'ADMIN' || r === 'FORM_ADMIN' || r === 'TIADA' ? 'ADMIN' : r === 'FORM_AUTO' ? 'FORM_AUTO' : 'LAINNYA';
const emptyBatal = (): Record<BatalKey, number> => ({ NO_SHOW: 0, MANDIRI: 0, ADMIN: 0, FORM_AUTO: 0, LAINNYA: 0 });

export interface EventReportRow {
  eventId: string;
  /**
   * Total pendaftar (2026-12) = tidak batal (termasuk hadir & walk-in) + Auto Ketidakhadiran
   * (NO_SHOW) — sama dengan detail event & app. Batal Mandiri / Admin tidak dihitung.
   */
  terdaftar: number;
  /** Masih terdaftar (tidak batal). */
  aktif: number;
  batal: number;
  batalRincian: Record<BatalKey, number>;
  hadir: number;
  hadirWalkIn: number;
  /** Kuota event (null = tanpa kuota). */
  kuota: number | null;
  /** Kehadiran = hadir ÷ kuota (tanpa kuota: ÷ total pendaftar), %. */
  persenHadir: number | null;
  tamuTerdaftar: number;
  tamuHadir: number;
  methods: MethodCount;
}

const WALKIN_GAP_MS = 2 * 60_000;
const isWalkInRow = (r: EventParticipationRow) =>
  r.checkinMethod === 'WALK_IN' ||
  r.guestSource === 'WALK_IN' ||
  (!!r.registeredAt && !!r.attendedAt && Math.abs(r.attendedAt.getTime() - r.registeredAt.getTime()) <= WALKIN_GAP_MS);

/**
 * @param tracked event yang kehadirannya memang dicatat & sudah dimulai. Bila
 *   diisi, % hadir hanya dihitung untuk event ini (event tanpa absensi / belum
 *   mulai → persenHadir null dan tidak menurunkan % hadir keseluruhan).
 */
export function buildEventReport(
  eventIds: string[],
  rows: EventParticipationRow[],
  tracked?: Set<string>,
  /** Kuota per event — pembanding kehadiran (2026-12). Tanpa kuota → total pendaftar. */
  quotaById?: Map<string, number | null>,
) {
  const per = new Map<string, EventReportRow>();
  for (const id of eventIds) {
    const q = quotaById?.get(id) ?? null;
    per.set(id, {
      eventId: id,
      terdaftar: 0,
      aktif: 0,
      batal: 0,
      batalRincian: emptyBatal(),
      hadir: 0,
      hadirWalkIn: 0,
      kuota: q && q > 0 ? q : null,
      persenHadir: null,
      tamuTerdaftar: 0,
      tamuHadir: 0,
      methods: emptyMethods(),
    });
  }
  const methods = emptyMethods();
  const guests: {
    eventId: string;
    id: string;
    namaLengkap: string;
    noHp: string | null;
    status: string;
    inviterId: string | null;
    walkIn: boolean;
    kategori: GuestKategori;
  }[] = [];
  for (const r of rows) {
    const e = per.get(r.eventId);
    if (!e) continue;
    if (r.status === 'BATAL') {
      e.batal++;
      const k = batalKeyOf(r.cancelReason);
      e.batalRincian[k]++;
      // Auto Ketidakhadiran tetap dihitung sebagai pendaftar.
      if (k === 'NO_SHOW') e.terdaftar++;
      continue;
    }
    const guest = isGuestRow(r);
    e.terdaftar++;
    e.aktif++;
    if (guest) e.tamuTerdaftar++;
    if (r.status === 'HADIR') {
      const m = normMethod(r.checkinMethod);
      e.hadir++;
      if (isWalkInRow(r)) e.hadirWalkIn++;
      e.methods[m]++;
      methods[m]++;
      if (guest) e.tamuHadir++;
    }
    if (guest) {
      guests.push({
        eventId: r.eventId,
        id: r.jemaat.id,
        namaLengkap: r.jemaat.namaLengkap,
        noHp: r.jemaat.noHp ?? r.jemaat.noHpKontak ?? null,
        status: r.status,
        inviterId: r.invitedByJemaatId,
        walkIn: r.guestSource === 'WALK_IN',
        kategori: guestKategori(r.jemaat.tamuKategori),
      });
    }
  }
  const isTracked = (id: string) => !tracked || tracked.has(id);
  // Pembanding kehadiran per event: kuota, atau total pendaftar bila tanpa kuota.
  const basisOf = (e: EventReportRow) => e.kuota ?? e.terdaftar;
  const events = [...per.values()].map((e) => ({
    ...e,
    persenHadir: basisOf(e) && isTracked(e.eventId) ? Math.round((e.hadir / basisOf(e)) * 100) : null,
  }));
  const sum = (f: (e: EventReportRow) => number) => events.reduce((n, e) => n + f(e), 0);
  const terdaftar = sum((e) => e.terdaftar);
  const hadir = sum((e) => e.hadir);
  const basisTracked = events.filter((e) => isTracked(e.eventId)).reduce((n, e) => n + basisOf(e), 0);
  const hadirTracked = events.filter((e) => isTracked(e.eventId)).reduce((n, e) => n + e.hadir, 0);
  const batalRincian = emptyBatal();
  for (const e of events) for (const k of Object.keys(batalRincian) as BatalKey[]) batalRincian[k] += e.batalRincian[k];
  return {
    summary: {
      event: events.length,
      terdaftar,
      hadir,
      batal: sum((e) => e.batal),
      batalRincian,
      hadirWalkIn: sum((e) => e.hadirWalkIn),
      /** Dasar % hadir: jumlah kuota (atau total pendaftar bila tanpa kuota) event yang dihitung. */
      basisHadir: basisTracked,
      persenHadir: basisTracked ? Math.round((hadirTracked / basisTracked) * 100) : null,
      /** Event yang tidak ikut dihitung % hadir (tanpa absensi / belum dimulai). */
      eventTanpaPersen: events.filter((e) => !isTracked(e.eventId)).length,
      tamuTerdaftar: sum((e) => e.tamuTerdaftar),
      tamuHadir: sum((e) => e.tamuHadir),
      tamuUnik: new Set(guests.map((g) => g.id)).size,
      tamuKategori: countKategori([...new Map(guests.map((g) => [g.id, g])).values()]),
      methods,
    },
    events,
    guests,
  };
}

// ============================================================
// Okupansi seat (ibadah) — hanya pendataan, tidak membatasi check-in
// ============================================================

/** % okupansi (1 desimal). null kalau seat tidak diisi. Bisa > 100 (overflow). */
export function occupancyPct(hadir: number, seat: number | null | undefined): number | null {
  if (!seat || seat <= 0) return null;
  return Math.round((hadir / seat) * 1000) / 10;
}

export interface IbadahOccupancy {
  ibadahId: string;
  seat: number | null;
  pertemuan: number; // pertemuan yang ada kehadirannya
  rataHadir: number;
  rataOkupansi: number | null; // %
  puncakHadir: number;
  puncakOkupansi: number | null; // %
  melebihi: number; // jumlah pertemuan dengan hadir > seat
}

/**
 * Ringkasan okupansi per ibadah + keseluruhan. Pertemuan tanpa kehadiran
 * (belum ada data) tidak dihitung supaya rata-rata tidak turun palsu.
 */
export function buildOccupancy(
  occurrences: { ibadahId: string; total: number }[],
  seatById: Map<string, number | null>,
): { perIbadah: IbadahOccupancy[]; overall: { rataOkupansi: number | null; melebihi: number; pertemuanDenganSeat: number } } {
  const agg = new Map<string, { n: number; sum: number; max: number; over: number }>();
  for (const o of occurrences) {
    if (o.total <= 0) continue;
    const a = agg.get(o.ibadahId) ?? { n: 0, sum: 0, max: 0, over: 0 };
    a.n++;
    a.sum += o.total;
    a.max = Math.max(a.max, o.total);
    const seat = seatById.get(o.ibadahId);
    if (seat && o.total > seat) a.over++;
    agg.set(o.ibadahId, a);
  }
  let seatSum = 0;
  let hadirSum = 0;
  let over = 0;
  let withSeat = 0;
  const perIbadah = [...agg.entries()].map(([ibadahId, a]) => {
    const seat = seatById.get(ibadahId) ?? null;
    const rataHadir = Math.round((a.sum / a.n) * 10) / 10;
    if (seat) {
      seatSum += seat * a.n;
      hadirSum += a.sum;
      over += a.over;
      withSeat += a.n;
    }
    return {
      ibadahId,
      seat,
      pertemuan: a.n,
      rataHadir,
      rataOkupansi: occupancyPct(a.sum / a.n, seat),
      puncakHadir: a.max,
      puncakOkupansi: occupancyPct(a.max, seat),
      melebihi: a.over,
    };
  });
  perIbadah.sort((x, y) => (y.rataOkupansi ?? -1) - (x.rataOkupansi ?? -1));
  return {
    perIbadah,
    overall: {
      rataOkupansi: seatSum ? Math.round((hadirSum / seatSum) * 1000) / 10 : null,
      melebihi: over,
      pertemuanDenganSeat: withSeat,
    },
  };
}
