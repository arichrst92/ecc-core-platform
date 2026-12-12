/**
 * Tab "Analisa" detail event (Portal, 2026-12): membaca semua data yang ada di
 * detail event lalu menuliskannya sebagai temuan berbahasa sederhana + saran.
 * Murni berbasis aturan (tanpa AI) supaya angka selalu sama dengan tab lain.
 * Nominal pemberian TIDAK ditampilkan (privasi event sukarela).
 */
import { buildEventVisual } from './event-visual.js';
import { eventExportData } from './event-export.js';

export type Tone = 'good' | 'info' | 'warn' | 'bad';
/** Kunci ikon → dipetakan ke ikon lucide di Portal. */
export type IconKey =
  | 'users'
  | 'ticket'
  | 'gauge'
  | 'calendar'
  | 'trendUp'
  | 'trendDown'
  | 'clock'
  | 'alarm'
  | 'scan'
  | 'phone'
  | 'walk'
  | 'userPlus'
  | 'sprout'
  | 'handshake'
  | 'shepherd'
  | 'home'
  | 'service'
  | 'clipboard'
  | 'shield'
  | 'wallet'
  | 'star'
  | 'message'
  | 'xCircle'
  | 'check'
  | 'info';

export type Temuan = { icon: IconKey; tone: Tone; judul: string; isi: string; saran?: string };
export type Bagian = { key: string; judul: string; icon: IconKey; temuan: Temuan[] };

const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);
const nf = (n: number) => n.toLocaleString('id-ID');
const hariLabel = (ymd: string) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

export async function buildEventAnalisa(eventId: string) {
  const [v, d] = await Promise.all([buildEventVisual(eventId), eventExportData(eventId)]);
  const r = v.ringkasan;
  const ev = d.ev;
  const mulai = v.absensi.hari.length > 0 || r.hadir > 0 || v.event.selesai;
  const sudahJalan = v.event.selesai || r.hadir > 0;
  const bagian: Bagian[] = [];

  // ---------------------------------------------------------------- 1. Pendaftaran
  const daftar: Temuan[] = [];
  if (r.totalDaftar === 0) {
    daftar.push({
      icon: 'ticket',
      tone: 'warn',
      judul: 'Belum ada yang mendaftar',
      isi: 'Event ini belum punya pendaftar sama sekali.',
      saran: 'Bagikan event lewat announcement, homecell, dan grup pelayanan; pastikan event sudah dipublikasikan.',
    });
  } else {
    daftar.push({
      icon: 'ticket',
      tone: 'info',
      judul: `${nf(r.aktif)} orang terdaftar aktif`,
      isi: `Total ada ${nf(r.totalDaftar)} pendaftaran; ${nf(r.batal)} di antaranya dibatalkan.`,
    });
    if (ev.quotaPeserta) {
      const isi = pct(r.aktif, ev.quotaPeserta);
      daftar.push({
        icon: 'gauge',
        tone: isi >= 100 ? 'good' : isi >= 70 ? 'good' : isi >= 40 ? 'info' : 'warn',
        judul: `Kuota terisi ${isi}%`,
        isi: `${nf(r.aktif)} dari ${nf(ev.quotaPeserta)} tempat sudah terisi.`,
        saran:
          isi >= 100
            ? 'Kuota penuh — pertimbangkan menambah kuota atau membuka sesi tambahan bila masih banyak peminat.'
            : isi < 40 && !v.event.selesai
              ? 'Masih banyak tempat kosong. Ingatkan jemaat lewat announcement dan pemimpin homecell.'
              : undefined,
      });
    }
    // Puncak & pendaftaran mendadak
    const p0 = v.pendaftaran;
    // Total pendaftaran per hari (Jemaat + New Comer + Visitor).
    const p = { ...p0, daftar: p0.tanggal.map((_, i) => (p0.daftar.JEMAAT[i] ?? 0) + (p0.daftar.NEW_COMER[i] ?? 0) + (p0.daftar.VISITOR[i] ?? 0)) };
    let maxI = -1;
    for (let i = 0; i < p.daftar.length; i++) if (maxI < 0 || p.daftar[i]! > p.daftar[maxI]!) maxI = i;
    if (maxI >= 0 && p.daftar[maxI]! > 0) {
      daftar.push({
        icon: 'calendar',
        tone: 'info',
        judul: `Paling ramai mendaftar: ${hariLabel(p.tanggal[maxI]!)}`,
        isi: `Ada ${nf(p.daftar[maxI]!)} pendaftaran di hari itu — biasanya bertepatan dengan pengumuman atau pengingat.`,
      });
    }
    const hariAcara = new Set(p.hariAcara);
    const lastIdx = p.tanggal.findIndex((t) => hariAcara.has(t));
    if (lastIdx > 0) {
      const h1 = (p.daftar[lastIdx - 1] ?? 0) + (p.daftar[lastIdx] ?? 0);
      const share = pct(h1, r.totalDaftar);
      if (share >= 40)
        daftar.push({
          icon: 'alarm',
          tone: 'info',
          judul: `${share}% mendaftar di saat-saat terakhir`,
          isi: 'Banyak peserta baru mendaftar sehari sebelum atau di hari acara.',
          saran: 'Untuk event berikutnya, kirim pengingat lebih awal (mis. H-7 dan H-3) supaya persiapan lebih mudah.',
        });
    }
    if (r.batal > 0) {
      const top = [...v.alasanBatal].sort((a, b) => b.jumlah - a.jumlah)[0];
      const bp = pct(r.batal, r.totalDaftar);
      daftar.push({
        icon: 'xCircle',
        tone: bp >= 25 ? 'warn' : 'info',
        judul: `${bp}% pendaftaran dibatalkan`,
        isi: `${nf(r.batal)} pendaftaran batal${top ? `, paling banyak karena "${top.label}" (${nf(top.jumlah)})` : ''}.`,
        saran: top?.label.startsWith('Formulir')
          ? 'Banyak yang batal karena formulir — pastikan formulir singkat dan pengingatnya terkirim.'
          : top?.label.startsWith('Tidak hadir')
            ? 'Cukup banyak yang terdaftar tetapi tidak datang. Kirim pengingat H-1 dan minta konfirmasi kehadiran.'
            : bp >= 25
              ? 'Tanyakan alasan pembatalan ke beberapa peserta untuk perbaikan event berikutnya.'
              : undefined,
      });
    }
  }
  bagian.push({ key: 'daftar', judul: 'Pendaftaran', icon: 'ticket', temuan: daftar });

  // ---------------------------------------------------------------- 2. Kehadiran
  if (ev.butuhKehadiran) {
    const hadir: Temuan[] = [];
    if (!sudahJalan) {
      hadir.push({
        icon: 'clock',
        tone: 'info',
        judul: 'Event belum berlangsung',
        isi: 'Analisa kehadiran akan muncul setelah peserta mulai check-in.',
        saran: v.proporsi && d.pelayanan.every((p) => !p.petugas.some((x) => x.scan))
          ? 'Belum ada petugas yang bisa scan check-in — atur di tab Pelayanan & Volunteer sebelum hari H.'
          : undefined,
      });
    } else {
      const hp = pct(r.hadir, r.aktif);
      hadir.push({
        icon: 'users',
        tone: hp >= 80 ? 'good' : hp >= 60 ? 'info' : 'warn',
        judul: `${hp}% peserta hadir`,
        isi: `${nf(r.hadir)} dari ${nf(r.aktif)} peserta terdaftar sudah check-in${r.belumHadir ? `; ${nf(r.belumHadir)} belum hadir` : ''}.`,
        saran: hp < 60 ? 'Tingkat kehadiran rendah. Coba kirim pengingat H-1 & di hari H, dan cek apakah jadwal bentrok dengan kegiatan lain.' : undefined,
      });
      const t = v.ketepatan;
      const tot = t.sebelum + t.telat15 + t.telatLebih;
      if (tot > 0) {
        const telat = pct(t.telatLebih, tot);
        hadir.push({
          icon: 'clock',
          tone: telat >= 30 ? 'warn' : telat >= 15 ? 'info' : 'good',
          judul: telat >= 15 ? `${telat}% datang terlambat lebih dari 15 menit` : `${pct(t.sebelum, tot)}% datang tepat waktu`,
          isi: `${nf(t.sebelum)} orang datang sebelum acara mulai, ${nf(t.telat15)} terlambat ≤ 15 menit, ${nf(t.telatLebih)} terlambat > 15 menit.`,
          saran: telat >= 15 ? 'Umumkan jam mulai lebih jelas, atau buka check-in lebih awal supaya antrean tidak menumpuk.' : undefined,
        });
      }
      if (v.absensi.puncak)
        hadir.push({
          icon: 'alarm',
          tone: 'info',
          judul: `Jam paling ramai check-in: ${v.absensi.puncak.jam}`,
          isi: `${nf(v.absensi.puncak.jumlah)} orang check-in dalam ${v.absensi.menitPerBatang} menit itu — siapkan petugas lebih banyak di jam ini.`,
        });
      const pr = v.proporsi;
      const totM = pr.SELF + pr.PETUGAS + pr.PORTAL + pr.LAINNYA;
      if (totM > 0) {
        const self = pct(pr.SELF, totM);
        hadir.push({
          icon: self >= 50 ? 'phone' : 'scan',
          tone: 'info',
          judul: self >= 50 ? `${self}% check-in sendiri lewat app` : `${pct(pr.PETUGAS, totM)}% di-scan petugas`,
          isi: `Self check-in ${nf(pr.SELF)} · scan petugas ${nf(pr.PETUGAS)} · ditandai di Portal ${nf(pr.PORTAL)}.`,
          saran:
            self < 30 && ev.butuhKehadiran
              ? 'Ajak peserta memakai self check-in di Els App supaya antrean scan lebih singkat.'
              : undefined,
        });
      }
      if (r.tanpaDaftar > 0)
        hadir.push({
          icon: 'walk',
          tone: 'info',
          judul: `${nf(r.tanpaDaftar)} orang datang tanpa mendaftar dulu`,
          isi: 'Mereka langsung dicatat hadir di lokasi (walk-in).',
        });
    }
    bagian.push({ key: 'hadir', judul: 'Kehadiran', icon: 'users', temuan: hadir });
  }

  // ---------------------------------------------------------------- 3. Tamu & jiwa baru
  const tamu: Temuan[] = [];
  const nc = r.aktifPer.NEW_COMER;
  const vs = r.aktifPer.VISITOR;
  if (nc + vs === 0) {
    tamu.push({
      icon: 'userPlus',
      tone: 'info',
      judul: 'Belum ada tamu',
      isi: 'Semua peserta adalah jemaat.',
      saran: 'Bila event ini terbuka untuk umum, dorong jemaat mengajak teman atau keluarga.',
    });
  } else {
    tamu.push({
      icon: 'sprout',
      tone: nc > 0 ? 'good' : 'info',
      judul: `${nf(nc + vs)} tamu ikut (${pct(nc + vs, r.aktif)}% peserta)`,
      isi: `${nf(nc)} New Comer (baru pertama kali) dan ${nf(vs)} Visitor.${sudahJalan ? ` Yang hadir: ${nf(r.hadirPer.NEW_COMER)} New Comer, ${nf(r.hadirPer.VISITOR)} Visitor.` : ''}`,
      saran: nc > 0 ? 'Pastikan setiap New Comer di-follow-up dalam minggu ini (menu Tamu di Portal).' : undefined,
    });
    const byInviter = new Map<string, number>();
    for (const x of d.rows) if (x.isTamu && x.status !== 'BATAL' && x.pengajak) byInviter.set(x.pengajak.nama, (byInviter.get(x.pengajak.nama) ?? 0) + 1);
    const top = [...byInviter.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (top.length)
      tamu.push({
        icon: 'handshake',
        tone: 'good',
        judul: 'Jemaat yang paling banyak mengajak tamu',
        isi: top.map(([n, c]) => `${n} (${c})`).join(', ') + '.',
        saran: 'Apresiasi mereka — teladan yang baik untuk jemaat lain.',
      });
  }
  bagian.push({ key: 'tamu', judul: 'Tamu & jiwa baru', icon: 'sprout', temuan: tamu });

  // ---------------------------------------------------------------- 4. Penggembalaan
  const gembala: Temuan[] = [];
  const jemaatAktif = d.rows.filter((x) => !x.isTamu && x.status !== 'BATAL');
  if (jemaatAktif.length) {
    const tanpaPastor = jemaatAktif.filter((x) => x.pastors.length === 0).length;
    const tanpaHc = jemaatAktif.filter((x) => x.homecell.length === 0).length;
    gembala.push({
      icon: 'home',
      tone: pct(tanpaHc, jemaatAktif.length) >= 40 ? 'warn' : pct(tanpaHc, jemaatAktif.length) >= 20 ? 'info' : 'good',
      judul: `${pct(jemaatAktif.length - tanpaHc, jemaatAktif.length)}% peserta jemaat sudah ikut homecell`,
      isi: `${nf(tanpaHc)} dari ${nf(jemaatAktif.length)} peserta jemaat belum ikut homecell.`,
      saran: tanpaHc > 0 ? 'Event ini kesempatan baik untuk mengajak mereka bergabung ke homecell terdekat.' : undefined,
    });
    if (tanpaPastor > 0)
      gembala.push({
        icon: 'shepherd',
        tone: pct(tanpaPastor, jemaatAktif.length) >= 30 ? 'warn' : 'info',
        judul: `${nf(tanpaPastor)} peserta belum punya pastor zona`,
        isi: 'Mereka belum masuk homecell / zona yang punya pastor, jadi belum ada yang menggembalakan secara langsung.',
        saran: 'Saring "Belum ada pastor" di tab Peserta, lalu teruskan daftarnya ke tim zona.',
      });
    const top = [...d.groups].filter((g) => g.pastor !== 'Belum ada pastor').sort((a, b) => b.total - a.total)[0];
    if (top)
      gembala.push({
        icon: 'shepherd',
        tone: 'info',
        judul: `Zona paling banyak terwakili: ${top.pastor}`,
        isi: `${nf(top.total)} peserta berasal dari zona yang digembalakan ${top.pastor}.`,
      });
  }
  if (gembala.length) bagian.push({ key: 'gembala', judul: 'Penggembalaan', icon: 'shepherd', temuan: gembala });

  // ---------------------------------------------------------------- 5. Pelayanan
  const layan: Temuan[] = [];
  const totalPetugas = d.pelayanan.reduce((a, p) => a + p.petugas.length, 0);
  if (!d.pelayanan.length) {
    if (ev.butuhKehadiran)
      layan.push({
        icon: 'service',
        tone: 'warn',
        judul: 'Belum ada pelayanan yang bertugas',
        isi: 'Event ini belum ditautkan ke pelayanan mana pun.',
        saran: 'Tambahkan pelayanan & volunteer di tab Pelayanan & Volunteer.',
      });
  } else {
    const scanner = d.pelayanan.reduce((a, p) => a + p.petugas.filter((x) => x.scan).length, 0);
    const tanpaTugas = d.pelayanan.reduce((a, p) => a + p.petugas.filter((x) => !x.tugas).length, 0);
    layan.push({
      icon: 'service',
      tone: totalPetugas ? 'good' : 'warn',
      judul: `${nf(d.pelayanan.length)} pelayanan · ${nf(totalPetugas)} petugas`,
      isi: d.pelayanan.map((p) => `${p.nama} (${p.petugas.length})`).join(', ') + '.',
    });
    if (ev.butuhKehadiran)
      layan.push({
        icon: 'scan',
        tone: scanner ? 'good' : 'bad',
        judul: scanner ? `${nf(scanner)} petugas bisa scan check-in` : 'Tidak ada petugas yang bisa scan check-in',
        isi: scanner
          ? r.aktif && scanner ? `Rata-rata satu petugas scan untuk ${nf(Math.ceil(r.aktif / scanner))} peserta.` : 'Petugas scan sudah disiapkan.'
          : 'Peserta yang tidak self check-in tidak bisa dicatat hadir.',
        saran: !scanner
          ? 'Beri akses scan ke minimal 2 petugas di tab Pelayanan & Volunteer.'
          : r.aktif / scanner > 150
            ? 'Satu petugas melayani banyak peserta — tambah petugas scan supaya antrean tidak panjang.'
            : undefined,
      });
    if (tanpaTugas > 0)
      layan.push({
        icon: 'clipboard',
        tone: 'warn',
        judul: `${nf(tanpaTugas)} petugas belum punya tugas`,
        isi: 'Tugas petugas (mis. Sound › FOH) belum dipilih, jadi mereka belum tahu bagiannya.',
        saran: 'Pilih tugasnya di tab Pelayanan & Volunteer.',
      });
  }
  if (layan.length) bagian.push({ key: 'layan', judul: 'Pelayanan & volunteer', icon: 'service', temuan: layan });

  // ---------------------------------------------------------------- 6. Pembayaran (tanpa nominal)
  if (d.paid) {
    const bayar: Temuan[] = [];
    const s = d.summary;
    bayar.push({
      icon: 'wallet',
      tone: s.belumBayar === 0 && s.menunggu === 0 ? 'good' : 'info',
      judul: `${nf(s.lunas)} peserta sudah lunas`,
      isi: `${nf(s.menunggu)} menunggu verifikasi, ${nf(s.belumBayar)} belum bayar.`,
      saran:
        s.menunggu > 0
          ? 'Ada bukti transfer yang menunggu — verifikasi di tab Pembayaran supaya peserta bisa check-in.'
          : s.belumBayar > 0 && !v.event.selesai
            ? 'Ingatkan peserta yang belum bayar sebelum hari H.'
            : undefined,
    });
    bagian.push({ key: 'bayar', judul: 'Pembayaran', icon: 'wallet', temuan: bayar });
  }

  // ---------------------------------------------------------------- 7. Ulasan
  const ul: Temuan[] = [];
  const o = d.reviews.overall;
  if (o.count > 0 && o.avg != null) {
    ul.push({
      icon: 'star',
      tone: o.avg >= 4.5 ? 'good' : o.avg >= 3.5 ? 'info' : 'warn',
      judul: `Rata-rata penilaian ${o.avg} dari 5`,
      isi: `${nf(o.count)} ulasan${r.hadir ? ` (${pct(o.count, r.hadir)}% dari yang hadir)` : ''}, ${nf(o.withComment)} menulis komentar.`,
      saran: o.avg < 3.5 ? 'Baca komentar di tab Ulasan untuk melihat hal yang perlu diperbaiki.' : undefined,
    });
  } else if (sudahJalan) {
    ul.push({
      icon: 'message',
      tone: 'info',
      judul: 'Belum ada ulasan',
      isi: 'Peserta belum memberi penilaian untuk event ini.',
      saran: 'Ajak peserta memberi ulasan dari tiket di Els App setelah acara selesai.',
    });
  }
  if (ul.length) bagian.push({ key: 'ulasan', judul: 'Ulasan peserta', icon: 'star', temuan: ul });

  // ---------------------------------------------------------------- ringkasan atas
  const angka = [
    { label: 'Terdaftar', nilai: r.aktif },
    ...(ev.butuhKehadiran ? [{ label: 'Hadir', nilai: r.hadir }] : []),
    { label: 'New Comer', nilai: r.aktifPer.NEW_COMER },
    { label: 'Visitor', nilai: r.aktifPer.VISITOR },
    { label: 'Petugas', nilai: totalPetugas },
  ];
  const semua = bagian.flatMap((b) => b.temuan);
  const perhatian = semua.filter((t) => t.tone === 'warn' || t.tone === 'bad').length;
  const kesimpulan =
    r.totalDaftar === 0
      ? 'Event ini belum punya pendaftar.'
      : !ev.butuhKehadiran || !sudahJalan
        ? `${nf(r.aktif)} orang sudah terdaftar${nc + vs ? `, termasuk ${nf(nc + vs)} tamu` : ''}.`
        : `${nf(r.hadir)} dari ${nf(r.aktif)} peserta hadir (${pct(r.hadir, r.aktif)}%)${nc ? `, termasuk ${nf(r.hadirPer.NEW_COMER)} New Comer` : ''}.`;

  return {
    event: { judul: ev.judul, selesai: v.event.selesai, mulai },
    kesimpulan,
    perhatian,
    angka,
    bagian,
  };
}
