/**
 * GET /public/keuangan-report/:token — PDF (print view) laporan Catatan Keuangan.
 * Token bertanda tangan 10 menit dari POST /admin/me/keuangan/dompet/:id/laporan/link.
 * Keanggotaan dompet diperiksa ulang saat dibuka. Dokumen pribadi.
 */
import { Router } from 'express';
import { prisma } from '@ecc/database';
import { Forbidden } from '../lib/errors.js';
import {
  computeLaporan,
  keuMonthName,
  renderKeuanganReportHtml,
  reportTransactions,
  verifyKeuReportToken,
} from '../lib/keuangan-report.js';

export const keuanganReportPublicRouter = Router();

keuanganReportPublicRouter.get('/:token', async (req, res) => {
  const p = verifyKeuReportToken(req.params.token);
  if (!p) throw Forbidden('Link laporan sudah kedaluwarsa / Report link expired. Buka ulang dari Els App.');
  const d = await prisma.keuDompet.findFirst({
    where: { id: p.d, anggota: { some: { jemaatId: p.j, status: 'AKTIF' } } },
    select: { id: true, nama: true, jenis: true, mataUang: true },
  });
  if (!d) throw Forbidden('Anda bukan lagi anggota dompet ini.');
  const lang = p.l === 'en' ? 'en' : 'id';
  const { data, range } = await computeLaporan(d, { periode: p.p, bulan: p.b, tahun: p.y, oleh: p.o });
  const [transaksi, saya, oleh] = await Promise.all([
    reportTransactions(d.id, range.from, range.to, p.o),
    prisma.jemaat.findUnique({ where: { id: p.j }, select: { namaLengkap: true } }),
    p.o ? prisma.jemaat.findUnique({ where: { id: p.o }, select: { namaLengkap: true } }) : Promise.resolve(null),
  ]);
  const periodLabel = data.periode === 'BULAN' ? keuMonthName(data.bulan!, lang) : `${lang === 'en' ? 'Year' : 'Tahun'} ${data.tahun}`;
  const ua = (req.get('user-agent') ?? '').toLowerCase();
  const html = renderKeuanganReportHtml({
    lang,
    isMobileUa: /mobi|android|iphone|ipad|ipod/.test(ua),
    dompet: d,
    periodLabel,
    olehLabel: oleh?.namaLengkap ?? null,
    laporan: data,
    transaksi,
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
