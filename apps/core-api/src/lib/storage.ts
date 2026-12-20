/**
 * Local filesystem storage untuk foto profil & hero image konten.
 *
 * Layout di VPS:
 *   {UPLOADS_DIR}/
 *     profiles/
 *       jemaat/{jemaat-uuid}.webp
 *       user/{user-uuid}.webp
 *     content/
 *       hero/
 *         news/{konten-uuid}.webp
 *         renungan/{konten-uuid}.webp
 *
 * Default `UPLOADS_DIR` = `./uploads` (relatif terhadap apps/core-api).
 * Untuk production, set ke path persisten di VPS, mis. `/var/lib/ecc/uploads`.
 *
 * File di-serve via static route `/uploads/*` (lihat app.ts).
 */
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import sharp from 'sharp';
import { assertRasterImage } from './image-sniff.js';

export const UPLOADS_DIR = path.resolve(process.env.UPLOADS_DIR ?? './uploads');
export const PUBLIC_UPLOADS_PREFIX = '/uploads';

export type ProfileKind = 'jemaat' | 'user';
export type ContentKind = 'news' | 'renungan' | 'event';

const MAX_DIM_PROFILE = 1024;
const MAX_DIM_HERO = 1600; // hero image lebih besar untuk display utama di mobile
const MAX_DIM_BUKTI = 2000; // bukti transfer perlu cukup tajam untuk verifikasi
const MAX_DIM_LOGO = 512;  // logo square — cukup tajam utk display medium tanpa overkill
const QUALITY = 82;

export async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

// =====================================================
//  Foto profil (jemaat & user avatar)
// =====================================================

export async function saveProfilePhoto(
  kind: ProfileKind,
  ownerId: string,
  buffer: Buffer,
): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'profiles', kind);
  await ensureDir(dir);
  const filename = `${ownerId}.webp`;
  const absPath = path.join(dir, filename);

  await sharp(assertRasterImage(buffer))
    .rotate()
    .resize({ width: MAX_DIM_PROFILE, height: MAX_DIM_PROFILE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toFile(absPath);

  const v = Date.now();
  return `${PUBLIC_UPLOADS_PREFIX}/profiles/${kind}/${filename}?v=${v}`;
}

export async function deleteProfilePhoto(kind: ProfileKind, ownerId: string): Promise<void> {
  const absPath = path.join(UPLOADS_DIR, 'profiles', kind, `${ownerId}.webp`);
  try {
    await fs.unlink(absPath);
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

// =====================================================
//  Hero image konten (news & renungan)
// =====================================================

/**
 * Simpan hero image konten ke /content/hero/{kind}/{kontenId}.webp
 * Resize max 1600px (untuk hero display di mobile + web tetap tajam).
 */
export async function saveContentHero(
  kind: ContentKind,
  kontenId: string,
  buffer: Buffer,
): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'content', 'hero', kind);
  await ensureDir(dir);
  const filename = `${kontenId}.webp`;
  const absPath = path.join(dir, filename);

  await sharp(assertRasterImage(buffer))
    .rotate()
    .resize({ width: MAX_DIM_HERO, height: MAX_DIM_HERO, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toFile(absPath);

  const v = Date.now();
  return `${PUBLIC_UPLOADS_PREFIX}/content/hero/${kind}/${filename}?v=${v}`;
}

export async function deleteContentHero(kind: ContentKind, kontenId: string): Promise<void> {
  const absPath = path.join(UPLOADS_DIR, 'content', 'hero', kind, `${kontenId}.webp`);
  try {
    await fs.unlink(absPath);
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

// =====================================================
//  Hadiah katalog photo (Modul 28)
// =====================================================
//
// Layout: /uploads/hadiah/{hadiahId}.webp
// Resize max 800px (square-ish di grid, cukup HD kalau di-zoom).

export async function saveHadiahPhoto(hadiahId: string, buffer: Buffer): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'hadiah');
  await ensureDir(dir);
  const filename = `${hadiahId}.webp`;
  const absPath = path.join(dir, filename);

  await sharp(assertRasterImage(buffer))
    .rotate()
    .resize({ width: 800, height: 800, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toFile(absPath);

  const v = Date.now();
  return `${PUBLIC_UPLOADS_PREFIX}/hadiah/${filename}?v=${v}`;
}

export async function deleteHadiahPhoto(hadiahId: string): Promise<void> {
  const absPath = path.join(UPLOADS_DIR, 'hadiah', `${hadiahId}.webp`);
  try {
    await fs.unlink(absPath);
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

// =====================================================
//  Event-spesifik: QRIS image (per event) + bukti transfer (per partisipasi)
// =====================================================
//
// Layout tambahan:
//   content/event/qris/{event-uuid}.webp
//   content/event/bukti/{participation-uuid}.webp

export async function saveEventQris(eventId: string, buffer: Buffer): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'content', 'event', 'qris');
  await ensureDir(dir);
  const filename = `${eventId}.webp`;
  const absPath = path.join(dir, filename);

  await sharp(assertRasterImage(buffer))
    .rotate()
    .resize({ width: MAX_DIM_HERO, height: MAX_DIM_HERO, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toFile(absPath);

  const v = Date.now();
  return `${PUBLIC_UPLOADS_PREFIX}/content/event/qris/${filename}?v=${v}`;
}

export async function deleteEventQris(eventId: string): Promise<void> {
  const absPath = path.join(UPLOADS_DIR, 'content', 'event', 'qris', `${eventId}.webp`);
  try {
    await fs.unlink(absPath);
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

export async function saveEventBuktiTransfer(
  participationId: string,
  buffer: Buffer,
): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'content', 'event', 'bukti');
  await ensureDir(dir);
  const filename = `${participationId}.webp`;
  const absPath = path.join(dir, filename);

  await sharp(assertRasterImage(buffer))
    .rotate()
    .resize({ width: MAX_DIM_BUKTI, height: MAX_DIM_BUKTI, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toFile(absPath);

  const v = Date.now();
  return `${PUBLIC_UPLOADS_PREFIX}/content/event/bukti/${filename}?v=${v}`;
}

export async function deleteEventBuktiTransfer(participationId: string): Promise<void> {
  const absPath = path.join(
    UPLOADS_DIR,
    'content',
    'event',
    'bukti',
    `${participationId}.webp`,
  );
  try {
    await fs.unlink(absPath);
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

// =====================================================
//  Event Donation bukti — per-donation file (multi-donation support)
// =====================================================
//
// Layout: content/event/donation-bukti/{donationId}.webp
//
// Berbeda dengan saveEventBuktiTransfer (1 file per participationId), donation
// bukti pakai donationId — setiap donation row punya bukti sendiri. Diperlukan
// untuk multi-donation flow (event fundraising) per patch 2026-05-21l.

export async function saveEventDonationBukti(
  donationId: string,
  buffer: Buffer,
): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'content', 'event', 'donation-bukti');
  await ensureDir(dir);
  const filename = `${donationId}.webp`;
  const absPath = path.join(dir, filename);

  await sharp(assertRasterImage(buffer))
    .rotate()
    .resize({ width: MAX_DIM_BUKTI, height: MAX_DIM_BUKTI, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toFile(absPath);

  const v = Date.now();
  return `${PUBLIC_UPLOADS_PREFIX}/content/event/donation-bukti/${filename}?v=${v}`;
}

export async function deleteEventDonationBukti(donationId: string): Promise<void> {
  const absPath = path.join(
    UPLOADS_DIR,
    'content',
    'event',
    'donation-bukti',
    `${donationId}.webp`,
  );
  try {
    await fs.unlink(absPath);
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

// =====================================================
//  Cabang rekening QRIS (per rekening, multi per cabang)
// =====================================================
//
// Layout: content/cabang/qris/{rekening-uuid}.webp

export async function saveCabangRekeningQris(
  rekeningId: string,
  buffer: Buffer,
): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'content', 'cabang', 'qris');
  await ensureDir(dir);
  const filename = `${rekeningId}.webp`;
  const absPath = path.join(dir, filename);

  await sharp(assertRasterImage(buffer))
    .rotate()
    .resize({ width: MAX_DIM_HERO, height: MAX_DIM_HERO, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toFile(absPath);

  const v = Date.now();
  return `${PUBLIC_UPLOADS_PREFIX}/content/cabang/qris/${filename}?v=${v}`;
}

export async function deleteCabangRekeningQris(rekeningId: string): Promise<void> {
  const absPath = path.join(UPLOADS_DIR, 'content', 'cabang', 'qris', `${rekeningId}.webp`);
  try {
    await fs.unlink(absPath);
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

// =====================================================
//  Local Business — hero image (webp) + company profile (PDF passthrough)
// =====================================================
//
// Layout:
//   content/local-business/hero/{business-uuid}.webp
//   content/local-business/profile/{business-uuid}.pdf
//
// Hero image follow standard hero treatment (resize + webp). Profile PDF
// disimpan apa adanya (passthrough; PDF tidak di-resize, hanya dicek size
// di multer).

export async function saveBusinessHero(businessId: string, buffer: Buffer): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'content', 'local-business', 'hero');
  await ensureDir(dir);
  const filename = `${businessId}.webp`;
  const absPath = path.join(dir, filename);

  await sharp(assertRasterImage(buffer))
    .rotate()
    .resize({ width: MAX_DIM_HERO, height: MAX_DIM_HERO, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toFile(absPath);

  const v = Date.now();
  return `${PUBLIC_UPLOADS_PREFIX}/content/local-business/hero/${filename}?v=${v}`;
}

/**
 * Banner Announcement — rasio 16:9 seperti sampul Local Market (crop tengah,
 * 1280×720, webp). Nama file unik per unggahan supaya cache/OG ikut berganti.
 */
export async function saveAnnouncementBanner(announcementId: string, buffer: Buffer): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'content', 'announcement');
  await ensureDir(dir);
  const filename = `${announcementId}-${Date.now()}.webp`;
  await sharp(assertRasterImage(buffer))
    .rotate()
    .resize({ width: 1280, height: 720, fit: 'cover', position: 'centre', withoutEnlargement: false })
    .webp({ quality: QUALITY })
    .toFile(path.join(dir, filename));
  return `${PUBLIC_UPLOADS_PREFIX}/content/announcement/${filename}`;
}

export async function deleteAnnouncementBanner(url: string | null | undefined): Promise<void> {
  const m = /\/content\/announcement\/([A-Za-z0-9._-]+\.webp)/.exec(url ?? '');
  if (!m) return;
  try {
    await fs.unlink(path.join(UPLOADS_DIR, 'content', 'announcement', m[1]!));
  } catch {
    /* sudah tidak ada */
  }
}

/**
 * Foto item katalog Local Market (2.4.7) — diseragamkan rasio 3:2
 * (crop tengah, 1200×800, webp). Nama file unik per unggahan.
 */
export async function saveLocalItemPhoto(itemId: string, buffer: Buffer): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'content', 'local-business', 'items');
  await ensureDir(dir);
  const filename = `${itemId}-${Date.now()}.webp`;
  await sharp(assertRasterImage(buffer))
    .rotate()
    .resize({ width: 1200, height: 800, fit: 'cover', position: 'centre', withoutEnlargement: false })
    .webp({ quality: QUALITY })
    .toFile(path.join(dir, filename));
  return `${PUBLIC_UPLOADS_PREFIX}/content/local-business/items/${filename}`;
}

export async function deleteLocalItemPhoto(url: string): Promise<void> {
  const m = /\/content\/local-business\/items\/([A-Za-z0-9._-]+\.webp)/.exec(url);
  if (!m) return;
  try {
    await fs.unlink(path.join(UPLOADS_DIR, 'content', 'local-business', 'items', m[1]!));
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

export async function deleteBusinessHero(businessId: string): Promise<void> {
  const absPath = path.join(UPLOADS_DIR, 'content', 'local-business', 'hero', `${businessId}.webp`);
  try {
    await fs.unlink(absPath);
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

/**
 * Logo bisnis — force square via sharp fit:'cover'. Source image bebas
 * aspect ratio, di-crop center jadi square 512x512.
 */
export async function saveBusinessLogo(businessId: string, buffer: Buffer): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'content', 'local-business', 'logo');
  await ensureDir(dir);
  const filename = `${businessId}.webp`;
  const absPath = path.join(dir, filename);

  await sharp(assertRasterImage(buffer))
    .rotate()
    .resize({
      width: MAX_DIM_LOGO,
      height: MAX_DIM_LOGO,
      fit: 'cover',           // crop ke square (bukan letterbox)
      position: 'centre',
      withoutEnlargement: false,
    })
    .webp({ quality: QUALITY })
    .toFile(absPath);

  const v = Date.now();
  return `${PUBLIC_UPLOADS_PREFIX}/content/local-business/logo/${filename}?v=${v}`;
}

export async function deleteBusinessLogo(businessId: string): Promise<void> {
  const absPath = path.join(UPLOADS_DIR, 'content', 'local-business', 'logo', `${businessId}.webp`);
  try {
    await fs.unlink(absPath);
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

export async function saveBusinessProfilePdf(
  businessId: string,
  buffer: Buffer,
): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'content', 'local-business', 'profile');
  await ensureDir(dir);
  const filename = `${businessId}.pdf`;
  const absPath = path.join(dir, filename);
  // PDF passthrough — tidak ada konversi.
  await fs.writeFile(absPath, buffer);
  const v = Date.now();
  return `${PUBLIC_UPLOADS_PREFIX}/content/local-business/profile/${filename}?v=${v}`;
}

export async function deleteBusinessProfilePdf(businessId: string): Promise<void> {
  const absPath = path.join(
    UPLOADS_DIR,
    'content',
    'local-business',
    'profile',
    `${businessId}.pdf`,
  );
  try {
    await fs.unlink(absPath);
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

// =====================================================
//  Sertifikat jemaat — gambar (→ webp) atau PDF (passthrough)
// =====================================================
// Layout: sertifikat/{jemaat-uuid}/{sertifikat-uuid}.{webp|pdf}

export async function saveSertifikatFile(
  jemaatId: string,
  sertifikatId: string,
  buffer: Buffer,
  kind: 'image' | 'pdf',
): Promise<{ url: string; mime: string }> {
  const dir = path.join(UPLOADS_DIR, 'sertifikat', jemaatId);
  await ensureDir(dir);
  await deleteSertifikatFile(jemaatId, sertifikatId);
  const v = Date.now();
  if (kind === 'pdf') {
    const filename = `${sertifikatId}.pdf`;
    await fs.writeFile(path.join(dir, filename), buffer);
    return { url: `${PUBLIC_UPLOADS_PREFIX}/sertifikat/${jemaatId}/${filename}?v=${v}`, mime: 'application/pdf' };
  }
  const filename = `${sertifikatId}.webp`;
  await sharp(assertRasterImage(buffer))
    .rotate()
    .resize({ width: MAX_DIM_BUKTI, height: MAX_DIM_BUKTI, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toFile(path.join(dir, filename));
  return { url: `${PUBLIC_UPLOADS_PREFIX}/sertifikat/${jemaatId}/${filename}?v=${v}`, mime: 'image/webp' };
}

export async function deleteSertifikatFile(jemaatId: string, sertifikatId: string): Promise<void> {
  for (const ext of ['webp', 'pdf']) {
    try {
      await fs.unlink(path.join(UPLOADS_DIR, 'sertifikat', jemaatId, `${sertifikatId}.${ext}`));
    } catch (err: any) {
      if (err.code !== 'ENOENT') throw err;
    }
  }
}

// =====================================================
//  Materi pertemuan homecell — file apa adanya (passthrough)
// =====================================================
// Layout: homecell-materi/{homecell-uuid}/{file-uuid}.{ext}

export async function saveHomecellMaterial(
  homecellId: string,
  fileId: string,
  ext: string,
  buffer: Buffer,
): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'homecell-materi', homecellId);
  await ensureDir(dir);
  const filename = `${fileId}.${ext}`;
  await fs.writeFile(path.join(dir, filename), buffer);
  return `${PUBLIC_UPLOADS_PREFIX}/homecell-materi/${homecellId}/${filename}`;
}

export async function deleteHomecellMaterial(fileUrl: string): Promise<void> {
  const rel = fileUrl.replace(/\?.*$/, '').replace(new RegExp(`^${PUBLIC_UPLOADS_PREFIX}/`), '');
  if (!rel.startsWith('homecell-materi/')) return;
  try {
    await fs.unlink(path.join(UPLOADS_DIR, rel));
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

/** Homecell Material (Portal) → /uploads/homecell-material/{id}-{rand}.{ext} (nama tak tertebak). */
export async function saveHomecellMaterialFile(id: string, ext: string, buffer: Buffer): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'homecell-material');
  await ensureDir(dir);
  const filename = `${id}-${crypto.randomBytes(8).toString('hex')}.${ext}`;
  await fs.writeFile(path.join(dir, filename), buffer);
  return `${PUBLIC_UPLOADS_PREFIX}/homecell-material/${filename}`;
}

export async function deleteHomecellMaterialFile(fileUrl: string): Promise<void> {
  const rel = fileUrl.replace(/\?.*$/, '').replace(new RegExp(`^${PUBLIC_UPLOADS_PREFIX}/`), '');
  if (!rel.startsWith('homecell-material/') || rel.includes('..')) return;
  try {
    await fs.unlink(path.join(UPLOADS_DIR, rel));
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

/** File group (materi/dokumen) → /uploads/group-file/{groupId}/{fileId}.{ext} */
export async function saveGroupFile(
  groupId: string,
  fileId: string,
  ext: string,
  buffer: Buffer,
): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'group-file', groupId);
  await ensureDir(dir);
  const filename = `${fileId}.${ext}`;
  await fs.writeFile(path.join(dir, filename), buffer);
  return `${PUBLIC_UPLOADS_PREFIX}/group-file/${groupId}/${filename}`;
}

export async function deleteGroupFile(fileUrl: string): Promise<void> {
  const rel = fileUrl.replace(/\?.*$/, '').replace(new RegExp(`^${PUBLIC_UPLOADS_PREFIX}/`), '');
  if (!rel.startsWith('group-file/')) return;
  try {
    await fs.unlink(path.join(UPLOADS_DIR, rel));
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

/** Hero/banner group → /uploads/group-hero/{groupId}.webp?v=… */
export async function saveGroupHero(groupId: string, buffer: Buffer): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'group-hero');
  await ensureDir(dir);
  const filename = `${groupId}.webp`;
  await sharp(assertRasterImage(buffer))
    .rotate()
    .resize({ width: MAX_DIM_HERO, height: MAX_DIM_HERO, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toFile(path.join(dir, filename));
  return `${PUBLIC_UPLOADS_PREFIX}/group-hero/${filename}?v=${Date.now()}`;
}

export async function deleteGroupHero(groupId: string): Promise<void> {
  try {
    await fs.unlink(path.join(UPLOADS_DIR, 'group-hero', `${groupId}.webp`));
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

// =====================================================
//  Website: foto tim pastoral (Portal → Konten Website → about.pastors)
// =====================================================
//   website/pastors/{uuid}.webp — persegi (sudah di-crop di Portal), maks 800×800.
export async function saveWebsitePastorPhoto(buffer: Buffer): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'website', 'pastors');
  await ensureDir(dir);
  const filename = `${crypto.randomUUID()}.webp`;
  await sharp(assertRasterImage(buffer))
    .rotate()
    .resize({ width: 800, height: 800, fit: 'cover', position: 'centre', withoutEnlargement: false })
    .webp({ quality: QUALITY })
    .toFile(path.join(dir, filename));
  return `${PUBLIC_UPLOADS_PREFIX}/website/pastors/${filename}`;
}

// =====================================================
//  Gambar Catatan saya (2.4.9) — pribadi, nama file acak 128-bit (tidak
//  bisa ditebak) di folder per jemaat. Layout: catatan/{jemaat-uuid}/{hex32}.webp
// =====================================================

export const CATATAN_IMG_RE = /\/uploads\/catatan\/([0-9a-f-]{36})\/([0-9a-f]{32})\.webp/;

export async function saveCatatanImage(jemaatId: string, buffer: Buffer): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'catatan', jemaatId);
  await ensureDir(dir);
  const filename = `${crypto.randomBytes(16).toString('hex')}.webp`;
  await sharp(assertRasterImage(buffer))
    .rotate()
    .resize({ width: MAX_DIM_HERO, height: MAX_DIM_HERO, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toFile(path.join(dir, filename));
  return `${PUBLIC_UPLOADS_PREFIX}/catatan/${jemaatId}/${filename}`;
}

/** Jumlah gambar catatan milik jemaat (batas penyimpanan). */
export async function countCatatanImages(jemaatId: string): Promise<number> {
  try {
    return (await fs.readdir(path.join(UPLOADS_DIR, 'catatan', jemaatId))).length;
  } catch {
    return 0;
  }
}

/** Hapus satu gambar catatan — hanya bila URL milik jemaat ini. */
export async function deleteCatatanImage(jemaatId: string, url: string): Promise<void> {
  const m = CATATAN_IMG_RE.exec(url);
  if (!m || m[1] !== jemaatId) return;
  try {
    await fs.unlink(path.join(UPLOADS_DIR, 'catatan', jemaatId, `${m[2]}.webp`));
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

// =====================================================
//  Lampiran event (2026-12) — file apa adanya, nama acak
// =====================================================
// Layout: event-lampiran/{event-uuid}/{file-uuid}-{rand}.{ext}

export async function saveEventLampiran(eventId: string, fileId: string, ext: string, buffer: Buffer): Promise<string> {
  const dir = path.join(UPLOADS_DIR, 'event-lampiran', eventId);
  await ensureDir(dir);
  const filename = `${fileId}-${crypto.randomBytes(8).toString('hex')}.${ext}`;
  await fs.writeFile(path.join(dir, filename), buffer);
  return `${PUBLIC_UPLOADS_PREFIX}/event-lampiran/${eventId}/${filename}`;
}

export async function deleteEventLampiran(fileUrl: string): Promise<void> {
  const rel = fileUrl.replace(/\?.*$/, '').replace(new RegExp(`^${PUBLIC_UPLOADS_PREFIX}/`), '');
  if (!rel.startsWith('event-lampiran/') || rel.includes('..')) return;
  try {
    await fs.unlink(path.join(UPLOADS_DIR, rel));
  } catch (err: any) {
    if (err.code !== 'ENOENT') throw err;
  }
}

/** Hapus seluruh folder lampiran satu event (event dihapus). */
export async function deleteEventLampiranDir(eventId: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return;
  await fs.rm(path.join(UPLOADS_DIR, 'event-lampiran', eventId), { recursive: true, force: true });
}
