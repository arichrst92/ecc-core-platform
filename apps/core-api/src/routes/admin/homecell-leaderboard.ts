/**
 * GET /admin/homecell-leaderboard?type=homecell|zona&cabangId=&kategori=&bulan=3[&format=pdf|csv]
 * Top 10 homecell / zona (2026-12). Akses: Role Access Homecell atau Zona (baca).
 */
import { Router } from 'express';
import { requireAnyMenuP } from '../../middleware/require-menu.js';
import { buildLeaderboard } from '../../lib/homecell-leaderboard.js';
import { sendLeaderboardExport } from '../../lib/homecell-leaderboard-pdf.js';

export const homecellLeaderboardRouter = Router();

homecellLeaderboardRouter.get('/', async (req, res) => {
  await requireAnyMenuP(req, ['homecell', 'homecell-area'], 'read');
  const q = (k: string) => (typeof req.query[k] === 'string' ? (req.query[k] as string) : undefined);
  const cabangId = q('cabangId');
  const d = await buildLeaderboard({
    type: q('type') === 'zona' ? 'zona' : 'homecell',
    cabangId: cabangId && /^[0-9a-f-]{36}$/i.test(cabangId) ? cabangId : undefined,
    kategori: q('kategori'),
    bulan: Number(q('bulan') ?? 3),
  });
  const format = q('format');
  if (format) return sendLeaderboardExport(req, res, d, format.toLowerCase());
  res.json({ success: true, data: d });
});
