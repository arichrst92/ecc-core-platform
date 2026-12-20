/**
 * GET /public/ckids-book/:token — print view (Simpan sebagai PDF) Buku Hadir CKids.
 * Token bertanda tangan 10 menit dari POST /admin/me/children-attendance-book/link;
 * hubungan orang tua / wali dengan anak diperiksa ulang saat dibuka.
 */
import { Router } from 'express';
import { prisma } from '@ecc/database';
import { Forbidden, NotFound } from '../lib/errors.js';
import { computeCkidsBook, renderCkidsBookHtml, verifyCkidsBookToken } from '../lib/ckids-book.js';
import { getMyChildrenIds } from './admin/me.js';
import { absUrl } from '../lib/worship.js';

export const ckidsBookPublicRouter = Router();

ckidsBookPublicRouter.get('/:token', async (req, res) => {
  const p = verifyCkidsBookToken(req.params.token);
  if (!p) throw Forbidden('Link buku hadir sudah kedaluwarsa / Link expired. Buka ulang dari Els App.');
  if (!(await getMyChildrenIds(p.j)).includes(p.a)) throw Forbidden('Anda bukan lagi orang tua / wali anak ini.');
  const book = await computeCkidsBook(p.a, p.y);
  if (!book) throw NotFound('Anak tidak ditemukan');
  const saya = await prisma.jemaat.findUnique({ where: { id: p.j }, select: { namaLengkap: true } });
  const ua = (req.get('user-agent') ?? '').toLowerCase();
  const html = renderCkidsBookHtml({
    lang: p.l === 'en' ? 'en' : 'id',
    isMobileUa: /mobi|android|iphone|ipad|ipod/.test(ua),
    book,
    fotoAbs: absUrl(req, book.anak.fotoUrl),
    dicetakOleh: saya?.namaLengkap ?? '—',
  });
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src https: data:; base-uri 'none'; form-action 'none'",
  );
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
});
