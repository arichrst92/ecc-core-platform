/**
 * Notifikasi & push dua bahasa (Els App 2.5.2).
 *
 * Teks notifikasi tetap dibuat & disimpan dalam bahasa Indonesia (Portal, WA, email, app lama).
 * Untuk HP / app berbahasa English (`push_token.lang = 'en'`, header `X-App-Lang: en`) teks bawaan
 * diterjemahkan di sini dengan pola per kalimat. Bagian dari luar (nama, judul event, catatan admin,
 * isi chat / announcement / push Portal) tidak diterjemahkan. Pola tidak cocok → tetap Indonesia.
 *
 * Menambah / mengubah teks notifikasi di server → tambahkan polanya di sini juga.
 */

export type NotifLang = 'id' | 'en';

/** Normalisasi kode bahasa dari HP / header ('en-US' → 'en'; lainnya 'id'). */
export function notifLang(v: unknown): NotifLang {
  return typeof v === 'string' && v.toLowerCase().startsWith('en') ? 'en' : 'id';
}

// ------------------------------------------------------------------ tanggal & jam

const DAYS: Record<string, string> = {
  Minggu: 'Sunday', Senin: 'Monday', Selasa: 'Tuesday', Rabu: 'Wednesday', Kamis: 'Thursday', Jumat: 'Friday', Sabtu: 'Saturday',
  Min: 'Sun', Sen: 'Mon', Sel: 'Tue', Rab: 'Wed', Kam: 'Thu', Jum: 'Fri', Sab: 'Sat',
};
const MONTHS: Record<string, string> = {
  Januari: 'January', Februari: 'February', Maret: 'March', April: 'April', Mei: 'May', Juni: 'June', Juli: 'July',
  Agustus: 'August', September: 'September', Oktober: 'October', November: 'November', Desember: 'December',
  Agu: 'Aug', Okt: 'Oct', Des: 'Dec',
};
/** Nama hari / bulan Indonesia + "Waktu <kota>" / "pukul" di potongan tanggal-jam → English. */
function d(s: string | undefined): string {
  if (!s) return '';
  return s
    .replace(/\b(Minggu|Senin|Selasa|Rabu|Kamis|Jumat|Sabtu|Min|Sen|Sel|Rab|Kam|Jum|Sab)\b/g, (w) => DAYS[w] ?? w)
    .replace(/\b(Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember|Agu|Okt|Des)\b/g, (w) => MONTHS[w] ?? w)
    .replace(/\bWaktu ([A-Z][\w ]*?)(?=[),.]|$)/g, '$1 time')
    .replace(/\bpukul\b/g, 'at')
    .replace(/\bhari lagi\b/g, 'days left')
    .replace(/\bjam lagi\b/g, 'hours left')
    .replace(/\bkurang dari 3 jam lagi\b/g, 'less than 3 hours left');
}

/** Jenis kabar jemaat (KABAR_JENIS_LABEL, juga huruf kecil). */
function kj(s: string | undefined): string {
  if (!s) return '';
  const m: Record<string, string> = {
    'sakit / dirawat': 'illness / hospitalized', sakit: 'illness', duka: 'bereavement', melahirkan: 'new baby', lainnya: 'other',
  };
  const en = m[s.toLowerCase()];
  if (!en) return s;
  return s[0] === s[0]!.toUpperCase() ? en[0]!.toUpperCase() + en.slice(1) : en;
}

type Rule = [RegExp, (m: RegExpMatchArray) => string];

// ------------------------------------------------------------------ judul

const TITLE: Rule[] = [
  // Pengingat
  [/^Pengingat ibadah besok$/, () => 'Service reminder for tomorrow'],
  [/^Pengingat event besok$/, () => 'Event reminder for tomorrow'],
  [/^Besok Anda melayani$/, () => "You're serving tomorrow"],
  [/^Besok pertemuan (.+)$/s, (m) => `${m[1]} meets tomorrow`],
  [/^Pengingat konseling$/, () => 'Counseling reminder'],
  [/^Acara online segera dimulai: (.+)$/s, (m) => `Online event starting soon: ${m[1]}`],
  [/^Selamat ulang tahun, (.+)!$/s, (m) => `Happy birthday, ${m[1]}!`],
  // Ibadah & event
  [/^Ibadah ditiadakan: (.+)$/s, (m) => `Service cancelled: ${m[1]}`],
  [/^Reservasi dibatalkan: (.+)$/s, (m) => `Reservation cancelled: ${m[1]}`],
  [/^Event dibatalkan: (.+)$/s, (m) => `Event cancelled: ${m[1]}`],
  [/^Pendaftaran diterima: (.+)$/s, (m) => `Registration received: ${m[1]}`],
  [/^Pembayaran dikonfirmasi: (.+)$/s, (m) => `Payment confirmed: ${m[1]}`],
  [/^Bukti pembayaran ditolak: (.+)$/s, (m) => `Payment proof rejected: ${m[1]}`],
  [/^Pemberian diterima: (.+)$/s, (m) => `Giving received: ${m[1]}`],
  [/^Pembayaran diterima: (.+)$/s, (m) => `Payment received: ${m[1]}`],
  [/^Pemberian dibatalkan: (.+)$/s, (m) => `Giving cancelled: ${m[1]}`],
  [/^Pembayaran dibatalkan: (.+)$/s, (m) => `Payment cancelled: ${m[1]}`],
  [/^Pendaftaran dibatalkan otomatis: (.+)$/s, (m) => `Registration cancelled automatically: ${m[1]}`],
  [/^Pendaftaran dibatalkan: (.+)$/s, (m) => `Registration cancelled: ${m[1]}`],
  [/^Kehadiran tercatat: (.+)$/s, (m) => `Attendance recorded: ${m[1]}`],
  [/^Jadwal & lokasi event berubah: (.+)$/s, (m) => `Event time & place changed: ${m[1]}`],
  [/^Jadwal event berubah: (.+)$/s, (m) => `Event time changed: ${m[1]}`],
  [/^Lokasi event berubah: (.+)$/s, (m) => `Event place changed: ${m[1]}`],
  // CKids
  [/^(.+) sudah check-in$/s, (m) => `${m[1]} has checked in`],
  [/^(.+) sudah dijemput$/s, (m) => `${m[1]} has been picked up`],
  [/^Ambil point (.+) di CKids stall$/s, (m) => `Collect ${m[1]}'s points at the CKids stall`],
  [/^Ambil point (.+) di petugas$/s, (m) => `Collect ${m[1]}'s points from the staff`],
  [/^(.+) ([+-]\d+) point \(koreksi admin\)$/s, (m) => `${m[1]} ${m[2]} points (admin correction)`],
  [/^(.+) \+(\d+) point$/s, (m) => `${m[1]} +${m[2]} points`],
  [/^(.+) ganti hadiah: (.+)$/s, (m) => `${m[1]} changed gift: ${m[2]}`],
  [/^(.+) tukar (.+)$/s, (m) => `${m[1]} redeemed ${m[2]}`],
  [/^Penukaran (.+) dibatalkan$/s, (m) => `Redemption of ${m[1]} cancelled`],
  // Pelayanan
  [/^Jadwal pelayanan (.+)$/s, (m) => `Ministry schedule: ${m[1]}`],
  [/^Tugas pelayanan (.+) diperbarui$/s, (m) => `${m[1]} duty updated`],
  [/^Perubahan jadwal (.+)$/s, (m) => `Schedule change: ${m[1]}`],
  [/^Anda dijadwalkan di (.+)$/s, (m) => `You're scheduled in ${m[1]}`],
  // Bergabung (homecell / group / pelayanan)
  [/^Tamu ingin bergabung ke (.+)$/s, (m) => `A guest wants to join ${m[1]}`],
  [/^Permintaan bergabung: (.+)$/s, (m) => `Join request: ${m[1]}`],
  [/^Permintaan bergabung ke (.+)$/s, (m) => `Your request to join ${m[1]}`],
  [/^Selamat bergabung di (.+)$/s, (m) => `Welcome to ${m[1]}`],
  [/^Kehadiran tercatat di (.+)$/s, (m) => `Attendance recorded at ${m[1]}`],
  [/^Anda asisten (.+)$/s, (m) => `You're now an assistant of ${m[1]}`],
  [/^Materi homecell baru$/, () => 'New homecell material'],
  [/^Group "(.+)" disetujui$/s, (m) => `Group "${m[1]}" approved`],
  [/^Pengajuan group "(.+)" ditolak$/s, (m) => `Group request "${m[1]}" rejected`],
  [/^Group "(.+)" ditutup$/s, (m) => `Group "${m[1]}" closed`],
  [/^Anda ditambahkan ke (.+)$/s, (m) => `You were added to ${m[1]}`],
  [/^Anda dikeluarkan dari ruang chat$/, () => 'You were removed from a chat room'],
  [/^Anda dikeluarkan dari (.+)$/s, (m) => `You were removed from ${m[1]}`],
  // Doa, konseling, kabar
  [/^Prayer request baru untuk Anda$/, () => 'New prayer request for you'],
  [/^Doa Anda sudah didoakan$/, () => 'Your prayer request has been prayed for'],
  [/^Pendoa mengirim voice note untuk Anda$/, () => 'A voice note prayer for you'],
  [/^Voice note doa diperbarui$/, () => 'Prayer voice note updated'],
  [/^Permintaan konseling baru$/, () => 'New counseling request'],
  [/^Tugas konseling dialihkan$/, () => 'Counseling assignment moved'],
  [/^Konselor sudah ditugaskan$/, () => 'A counselor has been assigned'],
  [/^Jadwal konseling ditetapkan$/, () => 'Counseling scheduled'],
  [/^Konseling selesai$/, () => 'Counseling completed'],
  [/^Konselor sedang diganti$/, () => 'Your counselor is being changed'],
  [/^Konseling dibatalkan jemaat$/, () => 'Counseling cancelled by the member'],
  [/^Permintaan konseling dibatalkan$/, () => 'Counseling request cancelled'],
  [/^Konseling dibatalkan$/, () => 'Counseling cancelled'],
  [/^Kabar jemaat untuk Anda dampingi: (.+)$/s, (m) => `Church news to follow up: ${kj(m[1])}`],
  [/^Kabar jemaat: (.+)$/s, (m) => `Church news: ${kj(m[1])}`],
  [/^Kabar keluarga homecell$/, () => 'News from a homecell family'],
  [/^Kabar Anda ditindaklanjuti$/, () => 'Your news has been followed up'],
  [/^Kabar Anda ditutup otomatis$/, () => 'Your news was closed automatically'],
  [/^Kabar Anda ditutup$/, () => 'Your news has been closed'],
  [/^Masih perlu didoakan\?$/, () => 'Still need prayer?'],
  [/^Kabar jemaat akan ditutup$/, () => 'Church news will be closed'],
  [/^Kabar jemaat ditutup otomatis$/, () => 'Church news closed automatically'],
  // Keluarga, keuangan, lainnya
  [/^Anda ditambahkan sebagai (.+)$/s, (m) => `You were added as ${m[1]}`],
  [/^Permintaan hubungan keluarga$/, () => 'Family link request'],
  [/^Permintaan keluarga disetujui$/, () => 'Family request approved'],
  [/^Permintaan keluarga ditolak$/, () => 'Family request declined'],
  [/^Undangan dompet keluarga$/, () => 'Family wallet invitation'],
  [/^Tujuan "(.+)" tercapai$/s, (m) => `Goal "${m[1]}" reached`],
  [/^Anggaran (.+) terlampaui$/s, (m) => `${m[1]} budget exceeded`],
  [/^Anggaran (.+) hampir habis$/s, (m) => `${m[1]} budget almost used up`],
  [/^Pindah cabang disetujui$/, () => 'Branch change approved'],
  [/^Permohonan pindah cabang ditolak$/, () => 'Branch change request declined'],
  [/^Spiritual Journey diperbarui$/, () => 'Spiritual Journey updated'],
  [/^Request Spiritual Journey belum disetujui$/, () => 'Spiritual Journey request not approved yet'],
  [/^Formulir perlu diperbaiki: (.+)$/s, (m) => `Form needs correction: ${m[1]}`],
  [/^Formulir ditolak: (.+)$/s, (m) => `Form rejected: ${m[1]}`],
  [/^Lengkapi perbaikan formulir \((.+)\)$/s, (m) => `Complete the form correction (${d(m[1])})`],
  [/^Isi formulir (.+) \((.+)\)$/s, (m) => `Fill in ${m[1]} (${d(m[2])})`],
  [/^Tanggapan untuk kritik Anda$/, () => 'A reply to your feedback'],
  [/^Tanggapan untuk saran Anda$/, () => 'A reply to your suggestion'],
  [/^Tamu untuk di-follow-up$/, () => 'A guest to follow up'],
  [/^(.+) mencatat visit dengan Anda$/s, (m) => `${m[1]} recorded a visit with you`],
  [/^Undangan partner usaha$/, () => 'Business partner invitation'],
  [/^Undangan partner diterima$/, () => 'Partner invitation accepted'],
  [/^Undangan partner ditolak$/, () => 'Partner invitation declined'],
  [/^Partner keluar$/, () => 'A partner left'],
  [/^Tidak lagi partner usaha$/, () => 'No longer a business partner'],
  [/^Peringatan dari admin chat$/, () => 'Warning from the chat admin'],
  // Chat (judul per penerima)
  [/^(.+) · menyebut Anda$/s, (m) => `${m[1]} · mentioned you`],
  [/^(.+) · (\d+) pesan baru$/s, (m) => `${m[1]} · ${m[2]} new messages`],
  [/^Pesan baru · (.+)$/s, (m) => `New message · ${m[1]}`],
];

// ------------------------------------------------------------------ isi

const BODY: Rule[] = [
  // Pengingat
  [/^(.+) — (.+)\. Lokasi: (.+)\.$/s, (m) => `${m[1]} — ${d(m[2])}. Location: ${m[3] === '-' ? '-' : m[3]}.`],
  [/^Jadwal konseling Anda dengan jemaat sudah dekat\. Buka detail untuk melihat kontak & tempatnya\.$/, () =>
    'Your counseling session with a member is coming up. Open the details for the contact & place.'],
  [/^Lakukan self check-in di Els App, lalu tekan Gabung online\.$/, () => 'Do a self check-in in Els App, then tap Join online.'],
  [/^Link Gabung online sudah tersedia di detail event\.$/, () => 'The Join online link is now available in the event details.'],
  [/^Keluarga besar ECC mengucapkan selamat ulang tahun\. Kiranya Tuhan memberkati Anda di tahun yang baru ini\.$/, () =>
    'The ECC family wishes you a happy birthday. May God bless you in your new year.'],
  // Ibadah & event
  [/^(.+) ditiadakan(?: — (.+))?\. Reservasi Anda untuk tanggal ini otomatis dibatalkan\.$/s, (m) =>
    `${d(m[1])} is cancelled${m[2] ? ` — ${m[2]}` : ''}. Your reservation for this date was cancelled automatically.`],
  [/^Reservasi Anda di (.+) dibatalkan oleh admin ibadah\. Hubungi admin bila ada pertanyaan\.$/s, (m) =>
    `Your reservation for ${d(m[1])} was cancelled by the service admin. Contact the admin if you have questions.`],
  [/^Reservasi Anda di (.+) dibatalkan oleh (.+)\.$/s, (m) => `Your reservation for ${d(m[1])} was cancelled by ${m[2]}.`],
  [/^Pendaftaran Anda di "(.+)" dibatalkan oleh (.+)\.$/s, (m) => `Your registration for "${m[1]}" was cancelled by ${m[2]}.`],
  [/^Event "(.+)" dibatalkan oleh panitia\. Pendaftaran Anda ikut dibatalkan\.( Hubungi panitia untuk pembayaran \/ pemberian yang sudah dikirim\.)?$/s, (m) =>
    `The event "${m[1]}" was cancelled by the committee. Your registration was cancelled too.${m[2] ? ' Contact the committee about payments / giving you already sent.' : ''}`],
  [/^Anda terdaftar sebagai peserta\. Silakan upload bukti transfer untuk konfirmasi\.$/, () =>
    "You're registered. Please upload your transfer proof for confirmation."],
  [/^Anda terdaftar sebagai peserta event gratis\. Sampai jumpa di hari H!$/, () => "You're registered for this free event. See you there!"],
  [/^Pembayaran Anda untuk event "(.+)" sudah dikonfirmasi\. Sampai jumpa di hari H!$/s, (m) =>
    `Your payment for "${m[1]}" has been confirmed. See you there!`],
  [/^Alasan: (.+)\. Silakan unggah ulang bukti pembayaran dari halaman event\.$/s, (m) =>
    `Reason: ${m[1]}. Please upload your payment proof again from the event page.`],
  [/^(Pemberian|Pembayaran) Anda untuk (.+) sudah diverifikasi panitia\. Terima kasih\.$/s, (m) =>
    `Your ${m[1] === 'Pemberian' ? 'giving' : 'payment'} for ${m[2]} has been verified by the committee. Thank you.`],
  [/^(Pemberian|Pembayaran) Anda untuk (.+) dibatalkan panitia(?: — (.+))?\. Hubungi panitia bila ada pertanyaan\.$/s, (m) =>
    `Your ${m[1] === 'Pemberian' ? 'giving' : 'payment'} for ${m[2]} was cancelled by the committee${m[3] ? ` — ${m[3]}` : ''}. Contact the committee if you have questions.`],
  [/^Pendaftaran (.+) di "(.+)" dibatalkan karena (.+)\.$/s, (m) => `${m[1]}'s registration for "${m[2]}" was cancelled because ${m[3]}.`],
  [/^Pendaftaran (.+) di event "(.+)" dibatalkan oleh admin event\. Hubungi admin bila ada pertanyaan\.$/s, (m) =>
    `${m[1]}'s registration for "${m[2]}" was cancelled by the event admin. Contact the admin if you have questions.`],
  [/^Anda sudah check-in di event "(.+)"\. Terima kasih atas partisipasinya\.$/s, (m) => `You've checked in at "${m[1]}". Thank you for joining.`],
  [/^Anda sudah check-in di event "(.+)" pada (.+)\.$/s, (m) => `You've checked in at "${m[1]}" on ${d(m[2])}.`],
  // CKids
  [/^Ibadah: (.+)\. Kode jemput: (\S+)\. Tunjukkan kode ini ke admin saat menjemput\.$/s, (m) =>
    `Service: ${m[1]}. Pickup code: ${m[2]}. Show this code to the admin at pickup.`],
  [/^Ibadah: (.+)\. Kode jemput ada di Els App\.$/s, (m) => `Service: ${m[1]}. The pickup code is in Els App.`],
  [/^Ibadah: (.+)\. Dijemput jam (.+)\. Kalau bukan Anda yang menjemput, segera hubungi admin ibadah\.$/s, (m) =>
    `Service: ${m[1]}. Picked up at ${m[2]}. If it wasn't you, contact the service admin right away.`],
  [/^Untuk mendapatkan point setelah self check-in (.+) di (.+), silakan mendatangi CKids stall\.$/s, (m) =>
    `To get points after ${m[1]}'s self check-in at ${m[2]}, please visit the CKids stall.`],
  [/^Untuk mendapatkan point setelah self check-in (.+) di (.+), silakan mendatangi petugas \/ CKids stall untuk scan QR anak\.$/s, (m) =>
    `To get points after ${m[1]}'s self check-in at ${m[2]}, please visit the staff / CKids stall to scan the child's QR.`],
  [/^Dari kehadiran event (.+)\. Saldo sekarang: (\d+) point\.$/s, (m) => `From attending the event ${m[1]}. Balance now: ${m[2]} points.`],
  [/^Dari kehadiran (.+)\. Saldo sekarang: (\d+) point\.$/s, (m) => `From attending ${m[1]}. Balance now: ${m[2]} points.`],
  [/^-(\d+) point\. Saldo sekarang: (\d+) point\.$/, (m) => `-${m[1]} points. Balance now: ${m[2]} points.`],
  [/^\+(\d+) \/ -(\d+) point\. Saldo sekarang: (\d+) point\.$/, (m) => `+${m[1]} / -${m[2]} points. Balance now: ${m[3]} points.`],
  [/^(\d+) point dikembalikan ke (.+)\. Saldo sekarang: (\d+) point\.$/s, (m) => `${m[1]} points returned to ${m[2]}. Balance now: ${m[3]} points.`],
  [/^(?:(.+)\. )?Saldo sekarang: (\d+) point\.$/s, (m) => `${m[1] ? `${m[1]}. ` : ''}Balance now: ${m[2]} points.`],
  // Pelayanan
  [/^Anda dijadwalkan melayani: (.+?)(?: \(tugas: (.+)\))?\. Lihat di Jadwal Pelayanan Saya\.$/s, (m) =>
    `You're scheduled to serve: ${d(m[1])}${m[2] ? ` (duty: ${m[2]})` : ''}. See My Ministry Schedule.`],
  [/^(.+) — tugas Anda: (.+)\.$/s, (m) => `${d(m[1])} — your duty: ${m[2]}.`],
  [/^(.+) — tugas Anda belum ditentukan\.$/s, (m) => `${d(m[1])} — your duty is not set yet.`],
  [/^Anda tidak lagi dijadwalkan: (.+)\.$/s, (m) => `You're no longer scheduled: ${d(m[1])}.`],
  [/^Permintaan Anda disetujui\. Peran Anda: (.+)\.$/s, (m) => `Your request was approved. Your role: ${m[1]}.`],
  [/^(.+) ingin bergabung sebagai (.+?)\.(?: (.+))?$/s, (m) => `${m[1]} wants to join as ${m[2]}.${m[3] ? ` ${m[3]}` : ''}`],
  // Bergabung
  [/^Permintaan bergabung Anda diterima oleh pemimpin homecell\.$/, () => 'Your join request was accepted by the homecell leader.'],
  [/^Permintaan bergabung Anda diterima oleh PIC group\.$/, () => 'Your join request was accepted by the group PIC.'],
  [/^Permintaan Anda belum dapat (?:diterima|disetujui)\.(.*)$/s, (m) => `Your request could not be accepted yet.${m[1] ? m[1].replace(/Alasan:/g, 'Reason:') : ''}`],
  [/^(.+) ingin bergabung ke homecell Anda \(diajukan oleh (.+), (.+)\)\.(?: Pesan: (.+))?$/s, (m) =>
    `${m[1]} wants to join your homecell (requested by ${m[2]}, ${m[3]}).${m[4] ? ` Message: ${m[4]}` : ''}`],
  [/^(.+) ingin bergabung ke homecell Anda\.(?: Pesan: (.+))?$/s, (m) => `${m[1]} wants to join your homecell.${m[2] ? ` Message: ${m[2]}` : ''}`],
  [/^(.+) ingin bergabung ke group Anda\.(.*)$/s, (m) => `${m[1]} wants to join your group.${m[2] ? m[2].replace(/Pesan:/g, 'Message:') : ''}`],
  [/^(.+) \(mode tamu Els App\) meminta bergabung ke homecell\. Buka untuk menerima atau menolak\.$/s, (m) =>
    `${m[1]} (Els App guest mode) asked to join the homecell. Open to accept or decline.`],
  [/^Pertemuan (.+) @ (.+)\. Terima kasih atas kehadirannya\.$/s, (m) => `Meeting ${m[1]} @ ${m[2]}. Thank you for coming.`],
  [/^Anda ditunjuk sebagai asisten homecell (.+): membantu jadwal pertemuan, absen, tamu, pengumuman, voting, dan lampiran\.$/s, (m) =>
    `You've been appointed assistant of ${m[1]}: helping with meetings, attendance, guests, announcements, votes and attachments.`],
  [/^Group Anda sudah aktif\. Undang anggota lewat QR \/ kode group\.$/, () => 'Your group is now active. Invite members with the group QR / code.'],
  [/^Grup Anda sudah tidak aktif\. Untuk info lebih lanjut, hubungi PIC atau admin\.$/, () => 'Your group is no longer active. Contact the PIC or admin for more info.'],
  [/^PIC atau admin menambahkan Anda sebagai member group "(.+)"\.$/s, (m) => `A PIC or admin added you as a member of "${m[1]}".`],
  [/^Kalau ini kekeliruan, hubungi PIC group\.$/, () => 'If this is a mistake, contact the group PIC.'],
  [/^Alasan: (.+)$/s, (m) => `Reason: ${m[1]}`],
  // Doa, konseling, kabar
  [/^Pokok doa Anda \((.+)\) sudah didoakan oleh tim ECC\.$/s, (m) => `Your prayer request (${m[1]}) has been prayed for by the ECC team.`],
  [/^Dengarkan voice note doa untuk pokok doa Anda \((.+)\) di Els App\.$/s, (m) => `Listen to the prayer voice note for your request (${m[1]}) in Els App.`],
  [/^Anda ditugaskan mendampingi (.+)\. Buka untuk melihat pokok masalah & kontaknya\.$/s, (m) =>
    `You're assigned to counsel ${m[1]}. Open to see the topic & contact.`],
  [/^Permintaan konseling yang ditugaskan kepada Anda dialihkan ke konselor lain\.$/, () => 'A counseling request assigned to you was moved to another counselor.'],
  [/^(.+) akan menghubungi Anda untuk menentukan jadwal\.$/s, (m) => `${m[1]} will contact you to set a schedule.`],
  [/^(.+) menjadwalkan konseling (.+?)\.(?: (.+))?$/s, (m) => `${m[1]} scheduled your counseling on ${d(m[2])}.${m[3] ? ` ${m[3]}` : ''}`],
  [/^Konseling Anda ditandai selesai oleh konselor\. Tuhan memberkati\.$/, () => 'Your counseling was marked completed by the counselor. God bless.'],
  [/^Permintaan konseling Anda akan ditugaskan ke konselor lain\. Mohon menunggu\.$/, () => 'Your counseling request will be assigned to another counselor. Please wait.'],
  [/^Jemaat membatalkan permintaan konseling yang ditugaskan kepada Anda\.$/, () => 'The member cancelled the counseling request assigned to you.'],
  [/^Permintaan konseling Anda dibatalkan admin\.$/, () => 'Your counseling request was cancelled by an admin.'],
  [/^Dibatalkan admin: (.+)$/s, (m) => `Cancelled by an admin: ${m[1]}`],
  [/^Permintaan konseling yang ditugaskan kepada Anda dibatalkan admin\.$/, () => 'A counseling request assigned to you was cancelled by an admin.'],
  [/^(.+) mengabarkan: (.+) — (.+)\. Buka untuk detail & tindak lanjut\.$/s, (m) => `${m[1]} shared news: ${m[2]} — ${kj(m[3])}. Open for details & follow-up.`],
  [/^Keluarga (.+): (.+)\. Mari mendoakan\.$/s, (m) => `The family of ${m[1]}: ${kj(m[2])}. Let's pray for them.`],
  [/^Admin gereja meneruskan kabar jemaat kepada Anda\. Buka untuk detail & tindak lanjut\.$/, () =>
    'A church admin forwarded church news to you. Open for details & follow-up.'],
  [/^(.+) sudah mendoakan\.(.*)$/s, (m) => `${m[1]} has prayed.${m[2]}`],
  [/^(.+) sudah berkunjung\.(.*)$/s, (m) => `${m[1]} has visited.${m[2]}`],
  [/^(.+) menulis catatan\.(.*)$/s, (m) => `${m[1]} wrote a note.${m[2]}`],
  [/^Kabar ditutup oleh pendamping\. Tuhan memberkati keluarga Anda\.$/, () => 'The news was closed by the follow-up team. God bless your family.'],
  [/^Kabar (.+) Anda akan ditutup otomatis (.+)\. Buka kabar & tekan Perpanjang bila masih perlu didampingi\.$/s, (m) =>
    `Your ${kj(m[1])} news will close automatically on ${d(m[2])}. Open it & tap Extend if you still need support.`],
  [/^Kabar (.+) yang Anda dampingi ditutup otomatis (.+) bila tidak ada tindak lanjut\. Tekan Perpanjang bila masih perlu\.$/s, (m) =>
    `The ${kj(m[1])} news you follow up will close automatically on ${d(m[2])} without follow-up. Tap Extend if still needed.`],
  [/^Kabar (.+) ditutup otomatis karena (\d+) hari tanpa tindak lanjut\. Kirim kabar baru bila masih perlu didoakan\. Tuhan memberkati keluarga Anda\.$/s, (m) =>
    `Your ${kj(m[1])} news closed automatically after ${m[2]} days without follow-up. Send new news if you still need prayer. God bless your family.`],
  [/^Kabar (.+) yang Anda dampingi ditutup otomatis \((\d+) hari tanpa tindak lanjut\)\.$/s, (m) =>
    `The ${kj(m[1])} news you follow up closed automatically (${m[2]} days without follow-up).`],
  // Keluarga, keuangan, lainnya
  [/^(.+) menambahkan Anda sebagai "(.+)" di daftar keluarganya\. Kalau ini bukan Anda \/ tidak benar, hubungi admin untuk hapus\.$/s, (m) =>
    `${m[1]} added you as "${m[2]}" in their family. If this isn't you / is wrong, contact an admin to remove it.`],
  [/^(.+) ingin menambahkan (.+) \(tanggungan Anda\) sebagai "(.+)" di keluarganya\. Setujui atau tolak di menu Keluarga\.$/s, (m) =>
    `${m[1]} wants to add ${m[2]} (your dependent) as "${m[3]}" in their family. Approve or decline in Family.`],
  [/^(.+) ingin menambahkan Anda sebagai "(.+)" di keluarganya\. Setujui atau tolak di menu Keluarga\.$/s, (m) =>
    `${m[1]} wants to add you as "${m[2]}" in their family. Approve or decline in Family.`],
  [/^(.+) kini ada di Keluarga Anda sebagai "(.+)"\.$/s, (m) => `${m[1]} is now in your Family as "${m[2]}".`],
  [/^Permintaan menambahkan (.+) sebagai "(.+)" tidak disetujui\.(.*)$/s, (m) =>
    `Your request to add ${m[1]} as "${m[2]}" was not approved.${m[3] ? m[3].replace(/Alasan:/g, 'Reason:') : ''}`],
  [/^(.+) mengajak Anda mengelola catatan keuangan bersama di "(.+)"\. Buka Catatan Keuangan di Els App versi terbaru untuk menerima\.$/s, (m) =>
    `${m[1]} invited you to manage finance notes together in "${m[2]}". Open Finance Notes in the latest Els App to accept.`],
  [/^Puji Tuhan! Tujuan menabung "(.+)" di "(.+)" sudah tercapai\.$/s, (m) => `Praise God! The savings goal "${m[1]}" in "${m[2]}" has been reached.`],
  [/^Pengeluaran (.+) di "(.+)" sudah (\d+)% dari anggaran bulan ini\.$/s, (m) => `${m[1]} spending in "${m[2]}" is at ${m[3]}% of this month's budget.`],
  [/^Permohonan pindah cabang Anda sudah disetujui\. Cabang aktif Anda sudah diperbarui\.(?: Catatan admin: (.+))?$/s, (m) =>
    `Your branch change request was approved. Your active branch has been updated.${m[1] ? ` Admin note: ${m[1]}` : ''}`],
  [/^Permohonan Anda tidak disetujui\.(?: Catatan admin: (.+))?$/s, (m) => `Your request was not approved.${m[1] ? ` Admin note: ${m[1]}` : ''}`],
  [/^Request Anda disetujui\. Tahap "(.+)" sudah tercatat di Spiritual Journey Anda\.$/s, (m) => `Your request was approved. "${m[1]}" is now recorded in your Spiritual Journey.`],
  [/^Request tahap "(.+)" belum disetujui: (.+)$/s, (m) => `Your request for "${m[1]}" was not approved yet: ${m[2]}`],
  [/^Jawaban untuk (.+) ditolak: (.+)$/s, (m) => `The answer for ${m[1]} was rejected: ${m[2]}`],
  [/^Jawaban untuk (.+): (.+)\. Perbaiki sebelum (.+)\.$/s, (m) => `The answer for ${m[1]}: ${m[2]}. Correct it before ${d(m[3])}.`],
  [/^(.+) untuk (.+) \((.+)\) belum (diisi|diperbaiki)\. Batas (.+?)\.( Lewat batas, pendaftaran dibatalkan otomatis\.)?$/s, (m) =>
    `${m[1]} for ${m[2]} (${m[3]}) is not ${m[4] === 'diisi' ? 'filled in' : 'corrected'} yet. Deadline ${d(m[5])}.${m[6] ? ' After the deadline the registration is cancelled automatically.' : ''}`],
  [/^Anda ditugaskan menindaklanjuti (.+)\. Buka Tamu Saya → Untuk di-follow-up untuk menghubunginya\.$/s, (m) =>
    `You're assigned to follow up ${m[1]}. Open My Guests → To follow up to contact them.`],
  [/^(.+) mengundang Anda menjadi partner usaha "(.+)" di Local Market\. Terima atau tolak di Usaha Saya\.$/s, (m) =>
    `${m[1]} invited you to be a partner of "${m[2]}" in Local Market. Accept or decline in My Business.`],
  [/^(.+) keluar sebagai partner usaha "(.+)"\.$/s, (m) => `${m[1]} left as a partner of "${m[2]}".`],
  [/^Anda tidak lagi menjadi partner usaha "(.+)"\.$/s, (m) => `You're no longer a partner of "${m[1]}".`],
  [/^(.+) menambahkan Anda ke chat keluarga\.$/s, (m) => `${m[1]} added you to a family chat.`],
  [/^Anda dikeluarkan dari ruang "(.+)"\. Mari menjaga percakapan tetap saling membangun\.(?: Catatan admin: (.+))?$/s, (m) =>
    `You were removed from "${m[1]}". Let's keep conversations encouraging.${m[2] ? ` Admin note: ${m[2]}` : ''}`],
  [/^Pesan Anda di "(.+)" dilaporkan\. Mari menjaga percakapan tetap saling membangun\.(?: Catatan admin: (.+))?$/s, (m) =>
    `Your message in "${m[1]}" was reported. Let's keep conversations encouraging.${m[2] ? ` Admin note: ${m[2]}` : ''}`],
  // Teks umum layar kunci (lib/push.ts GENERIC)
  [/^Ada kabar jemaat untuk Anda\. Buka Els App untuk melihat\.$/, () => 'There is church news for you. Open Els App to see it.'],
];

/** Judul / isi umum layar kunci untuk jenis sensitif (pasangan GENERIC di lib/push.ts). */
export const GENERIC_EN: Record<string, { title: string; body: string }> = {
  KABAR_JEMAAT: { title: 'Church news', body: 'There is church news for you. Open Els App to see it.' },
  KONSELING_ASSIGNED: { title: 'Counseling', body: 'There is a counseling request for you. Open Els App to see it.' },
  KONSELING_SCHEDULED: { title: 'Counseling', body: 'There is an update on your counseling. Open Els App to see it.' },
  KONSELING_UPDATED: { title: 'Counseling', body: 'There is an update on your counseling. Open Els App to see it.' },
  KONSELING_REMINDER: { title: 'Counseling', body: 'Your counseling session is coming up. Open Els App to see it.' },
  KEUANGAN_INVITED: { title: 'Finance Notes', body: 'You have a family wallet invitation. Open Els App to see it.' },
  KEUANGAN_INFO: { title: 'Finance Notes', body: 'There is new info in your Finance Notes.' },
  PRAYER_ASSIGNED: { title: 'Prayer request', body: 'There is a new prayer request for you to pray for. Open Els App to see it.' },
  PRAYER_PRAYED: { title: 'Prayer request', body: 'Your prayer request has been prayed for. Open Els App to see it.' },
  TAMU_FOLLOWUP_ASSIGNED: { title: 'Guests', body: 'A guest has been assigned to you to follow up.' },
};

function apply(rules: Rule[], s: string): string {
  for (const [re, fn] of rules) {
    const m = s.match(re);
    if (m) return fn(m);
  }
  return s;
}

/** Isi berupa data jadwal saja (tanpa kalimat) → cukup nama hari / bulan / zona yang diterjemahkan. */
const DATA_BODY = new Set(['MINISTRY_DUTY_REMINDER', 'HOMECELL_MEETING_REMINDER']);

/** Judul & isi notifikasi untuk bahasa `lang` (Indonesia = apa adanya). `type` = jenis notifikasi (opsional). */
export function localizeNotif(lang: NotifLang, title: string, body: string, type?: string): { title: string; body: string } {
  if (lang !== 'en') return { title, body };
  const b = apply(BODY, body);
  return { title: apply(TITLE, title), body: b === body && type && DATA_BODY.has(type) ? d(body) : b };
}
