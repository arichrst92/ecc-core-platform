/**
 * Admin Diagnostics — dashboard untuk pilot rollout observability.
 *
 * Endpoints:
 *   - GET    /admin/diagnostics/app-config              — read current config
 *   - PATCH  /admin/diagnostics/app-config              — update tune-able fields
 *   - GET    /admin/diagnostics/face-telemetry          — aggregate funnel + latency
 *   - GET    /admin/diagnostics/error-events            — aggregate by fingerprint
 *   - GET    /admin/diagnostics/error-events/:fingerprint — detail (events + breadcrumbs)
 *
 * Auth: requireAuth via parent adminRouter + requireMenu('diagnostics')
 * (fulltimer / Role Access). PATCH app-config butuh canWrite.
 *
 * Filter waktu error-events memakai received_at (jam server), bukan
 * timestamp dari HP yang bisa salah jam.
 */
import { Router } from 'express';
import { Prisma, prisma } from '@ecc/database';
import {
  appConfigUpdateSchema,
  faceTelemetryQuerySchema,
  errorEventQuerySchema,
} from '@ecc/shared-types';
import { BadRequest, NotFound } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { requireMenu } from '../../middleware/require-menu.js';
import { appRules, ruleTexts } from '../../lib/app-rules.js';

export const diagnosticsAdminRouter = Router();
// Hanya fulltimer / role dengan akses menu "diagnostics" (data berisi no HP,
// stack trace, dan kill switch / threshold face login).
diagnosticsAdminRouter.use(requireMenu('diagnostics'));

// ============================================================
//  GET /admin/diagnostics/app-config
// ============================================================
diagnosticsAdminRouter.get('/app-config', async (_req, res) => {
  const row = await prisma.appConfig.findUnique({ where: { id: 'global' } });
  if (!row) throw NotFound('App config singleton tidak ditemukan (run migration).');
  // + aturan & teks bawaan dari server (referensi editor "Teks app" di Portal).
  res.json({ success: true, data: { ...row, appRules: appRules(), ruleTexts: ruleTexts() } });
});

// ============================================================
//  PATCH /admin/diagnostics/app-config
// ============================================================
diagnosticsAdminRouter.patch('/app-config', requireMenu('diagnostics', 'write'), async (req, res) => {
  const input = appConfigUpdateSchema.parse(req.body);
  if (Object.keys(input).length === 0) {
    throw BadRequest('Minimal satu field harus diisi untuk update.');
  }
  const userId = req.user?.sub ?? null;
  const { appTextOverrides, ...rest } = input;
  const updated = await prisma.appConfig.update({
    where: { id: 'global' },
    data: {
      ...rest,
      ...(appTextOverrides !== undefined
        ? { appTextOverrides: appTextOverrides === null ? Prisma.DbNull : (appTextOverrides as Prisma.InputJsonValue) }
        : {}),
      updatedByUserId: userId,
    },
  });

  audit(req, {
    action: 'UPDATE',
    resource: 'app_config',
    resourceId: 'global',
    resourceLabel: 'App Config (singleton)',
    metadata: { changes: input },
  });

  res.json({ success: true, data: updated });
});

// ============================================================
//  GET /admin/diagnostics/face-telemetry
//  Aggregate funnel + latency p50/p95. Filter via query.
// ============================================================
diagnosticsAdminRouter.get('/face-telemetry', async (req, res) => {
  const q = faceTelemetryQuerySchema.parse(req.query);
  const from = q.from ?? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000); // default 7d
  const to = q.to ?? new Date();

  // WHERE clause builder.
  const where: Prisma.FaceTelemetryEventWhereInput = {
    timestamp: { gte: from, lte: to },
  };
  // platform & appVersion di JSONB device — digabung dengan AND (sebelumnya
  // filter release menimpa filter platform).
  const deviceFilters: Prisma.FaceTelemetryEventWhereInput[] = [];
  if (q.platform !== 'all') deviceFilters.push({ device: { path: ['platform'], equals: q.platform } });
  if (q.release) deviceFilters.push({ device: { path: ['appVersion'], equals: q.release } });
  if (deviceFilters.length) where.AND = deviceFilters;
  if (q.flow !== 'all') {
    where.flow = q.flow;
  }
  if (q.noHp) {
    where.noHp = q.noHp;
  }

  // Funnel aggregate — count per event type.
  const eventCounts = await prisma.faceTelemetryEvent.groupBy({
    by: ['event', 'outcome'],
    where,
    _count: { _all: true },
  });

  // Failure breakdown — by failureReason di event yang outcome=failure.
  const failureBreakdown = await prisma.faceTelemetryEvent.groupBy({
    by: ['failureReason'],
    where: { ...where, outcome: 'failure', failureReason: { not: null } },
    _count: { _all: true },
    orderBy: { _count: { failureReason: 'desc' } },
    take: 10,
  });

  // Latency stats — pakai raw SQL untuk percentile (Prisma tidak support
  // built-in). PostgreSQL `percentile_cont` cocok untuk continuous data.
  const latencyRows = await prisma.$queryRaw<
    Array<{
      step: string;
      p50: number | null;
      p95: number | null;
      avg: number | null;
      samples: bigint;
    }>
  >`
    SELECT step, p50::float8 AS p50, p95::float8 AS p95, avg::float8 AS avg, samples
    FROM (
      SELECT
        'livenessTotal' AS step,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY (duration_ms->>'livenessTotal')::int) AS p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY (duration_ms->>'livenessTotal')::int) AS p95,
        AVG((duration_ms->>'livenessTotal')::int) AS avg,
        COUNT(*) AS samples
      FROM face_telemetry_event
      WHERE timestamp BETWEEN ${from} AND ${to}
        AND duration_ms ? 'livenessTotal'
      UNION ALL
      SELECT
        'descriptorCompute' AS step,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY (duration_ms->>'descriptorCompute')::int) AS p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY (duration_ms->>'descriptorCompute')::int) AS p95,
        AVG((duration_ms->>'descriptorCompute')::int) AS avg,
        COUNT(*) AS samples
      FROM face_telemetry_event
      WHERE timestamp BETWEEN ${from} AND ${to}
        AND duration_ms ? 'descriptorCompute'
      UNION ALL
      SELECT
        'serverRoundtrip' AS step,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY (duration_ms->>'serverRoundtrip')::int) AS p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY (duration_ms->>'serverRoundtrip')::int) AS p95,
        AVG((duration_ms->>'serverRoundtrip')::int) AS avg,
        COUNT(*) AS samples
      FROM face_telemetry_event
      WHERE timestamp BETWEEN ${from} AND ${to}
        AND duration_ms ? 'serverRoundtrip'
    ) sub
  `;

  // Confidence distribution — successful login.
  const confidenceStats = await prisma.$queryRaw<
    Array<{ avg: number | null; p50: number | null; p95: number | null; samples: bigint }>
  >`
    SELECT
      AVG(confidence)::float8 AS avg,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY confidence)::float8 AS p50,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY confidence)::float8 AS p95,
      COUNT(*) AS samples
    FROM face_telemetry_event
    WHERE timestamp BETWEEN ${from} AND ${to}
      AND event = 'face_login_server_response'
      AND outcome = 'success'
      AND confidence IS NOT NULL
  `;

  const totalEvents = await prisma.faceTelemetryEvent.count({ where });

  res.json({
    success: true,
    data: {
      filter: { from, to, platform: q.platform, flow: q.flow, release: q.release ?? null },
      totalEvents,
      eventCounts: eventCounts.map((e) => ({
        event: e.event,
        outcome: e.outcome,
        count: e._count._all,
      })),
      failureBreakdown: failureBreakdown.map((f) => ({
        reason: f.failureReason,
        count: f._count._all,
      })),
      latency: latencyRows.map((l) => ({
        step: l.step,
        p50: l.p50,
        p95: l.p95,
        avg: l.avg,
        samples: Number(l.samples),
      })),
      confidence: confidenceStats[0]
        ? {
            avg: confidenceStats[0].avg,
            p50: confidenceStats[0].p50,
            p95: confidenceStats[0].p95,
            samples: Number(confidenceStats[0].samples),
          }
        : null,
    },
  });
});

// ============================================================
//  Pengelompokan error (2026-12)
//  Kolom `fingerprint` = md5(error_name:message) mentah → pesan yang hanya beda
//  angka / id / URL (mis. "Request failed 404 /event/abc…") menjadi banyak grup.
//  Grup sekarang memakai pesan yang dinormalkan: UUID → <id>, URL → <url>,
//  hex panjang → <hex>, angka → <n>. Kunci grup = md5(error_name:pesan-normal).
// ============================================================
const NORM_MSG = Prisma.sql`left(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(message,
  '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', '<id>', 'g'),
  'https?://[^[:space:]]+', '<url>', 'g'),
  '[0-9a-fA-F]{16,}', '<hex>', 'g'),
  '[0-9]+', '<n>', 'g'),
  '[[:space:]]+', ' ', 'g'), 300)`;
const GROUP_KEY = Prisma.sql`md5(coalesce(error_name, '') || ':' || ${NORM_MSG})`;

type ErrFilter = { from: Date; to: Date; platform: string; release?: string; search?: string; noHp?: string; type: string | null };
function errFilter(req: import('express').Request): ErrFilter {
  const q = errorEventQuerySchema.parse(req.query);
  const type = req.query.type === 'error' || req.query.type === 'message' ? String(req.query.type) : null;
  return { from: q.from ?? new Date(Date.now() - 7 * 86_400_000), to: q.to ?? new Date(), platform: q.platform, release: q.release, search: q.search, noHp: q.noHp, type };
}
function errWhere(f: ErrFilter) {
  return Prisma.sql`received_at BETWEEN ${f.from} AND ${f.to}
    ${f.platform !== 'all' ? Prisma.sql`AND platform = ${f.platform}` : Prisma.empty}
    ${f.release ? Prisma.sql`AND release = ${f.release}` : Prisma.empty}
    ${f.search ? Prisma.sql`AND (message ILIKE ${'%' + f.search + '%'} OR error_name ILIKE ${'%' + f.search + '%'})` : Prisma.empty}
    ${f.noHp ? Prisma.sql`AND user_no_hp = ${f.noHp}` : Prisma.empty}
    ${f.type ? Prisma.sql`AND type = ${f.type}` : Prisma.empty}`;
}

type GroupRow = {
  key: string;
  total: bigint;
  first_seen: Date;
  last_seen: Date;
  first_ever: Date;
  user_count: bigint;
  anon: bigint;
  sample_message: string;
  norm_message: string;
  sample_error_name: string | null;
  sample_type: string;
  platforms: string[];
  releases: string[];
};
async function groupRows(f: ErrFilter, limit: number, offset: number): Promise<GroupRow[]> {
  return prisma.$queryRaw<GroupRow[]>`
    WITH e AS (
      SELECT *, ${GROUP_KEY} AS gkey, ${NORM_MSG} AS nmsg FROM diagnostics_error_event WHERE ${errWhere(f)}
    )
    SELECT
      e.gkey AS key,
      COUNT(*)::bigint AS total,
      MIN(e.received_at) AS first_seen,
      MAX(e.received_at) AS last_seen,
      MIN(e.received_at) AS first_ever,
      COUNT(DISTINCT e.user_no_hp)::bigint AS user_count,
      COUNT(*) FILTER (WHERE e.user_no_hp IS NULL)::bigint AS anon,
      (array_agg(e.message ORDER BY e.received_at DESC))[1] AS sample_message,
      (array_agg(e.nmsg ORDER BY e.received_at DESC))[1] AS norm_message,
      (array_agg(e.error_name ORDER BY e.received_at DESC))[1] AS sample_error_name,
      (array_agg(e.type ORDER BY e.received_at DESC))[1] AS sample_type,
      array_agg(DISTINCT e.platform) AS platforms,
      array_agg(DISTINCT e.release) AS releases
    FROM e
    GROUP BY e.gkey
    ORDER BY total DESC, last_seen DESC
    LIMIT ${limit} OFFSET ${offset}
  `;
}
const groupOut = (g: GroupRow) => ({
  fingerprint: g.key,
  total: Number(g.total),
  firstSeen: g.first_seen,
  lastSeen: g.last_seen,
  userCount: Number(g.user_count),
  anonCount: Number(g.anon),
  sampleMessage: g.sample_message,
  normMessage: g.norm_message,
  sampleErrorName: g.sample_error_name,
  type: g.sample_type,
  platforms: g.platforms,
  releases: g.releases,
});

// ============================================================
//  GET /admin/diagnostics/error-events — daftar grup (pagination)
// ============================================================
diagnosticsAdminRouter.get('/error-events', async (req, res) => {
  const f = errFilter(req);
  const q = errorEventQuerySchema.parse(req.query);
  const [groups, totalGroups] = await Promise.all([
    groupRows(f, q.limit, (q.page - 1) * q.limit),
    prisma.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(DISTINCT ${GROUP_KEY})::bigint AS count FROM diagnostics_error_event WHERE ${errWhere(f)}`,
  ]);
  // "Baru" = grup yang belum pernah muncul sebelum periode ini (dalam masa simpan 30 hari).
  const keys = groups.map((g) => g.key);
  const older = keys.length
    ? await prisma.$queryRaw<Array<{ key: string }>>`
        SELECT DISTINCT ${GROUP_KEY} AS key FROM diagnostics_error_event
        WHERE received_at < ${f.from} AND ${GROUP_KEY} IN (${Prisma.join(keys)})`
    : [];
  const olderSet = new Set(older.map((o) => o.key));
  res.json({
    success: true,
    data: {
      filter: { from: f.from, to: f.to, platform: f.platform, release: f.release ?? null, search: f.search ?? null, type: f.type },
      pagination: { page: q.page, limit: q.limit, totalGroups: Number(totalGroups[0]?.count ?? 0) },
      groups: groups.map((g) => ({ ...groupOut(g), isNew: !olderSet.has(g.key) })),
    },
  });
});

// ============================================================
//  GET /admin/diagnostics/error-events/summary — kartu ringkasan + tren harian
// ============================================================
diagnosticsAdminRouter.get('/error-events/summary', async (req, res) => {
  const f = errFilter(req);
  const w = errWhere(f);
  const [tot, byPlatform, byRelease, trend, newGroups] = await Promise.all([
    prisma.$queryRaw<Array<{ events: bigint; groups: bigint; users: bigint; anon: bigint }>>`
      SELECT COUNT(*)::bigint AS events, COUNT(DISTINCT ${GROUP_KEY})::bigint AS groups,
             COUNT(DISTINCT user_no_hp)::bigint AS users, COUNT(*) FILTER (WHERE user_no_hp IS NULL)::bigint AS anon
      FROM diagnostics_error_event WHERE ${w}`,
    prisma.$queryRaw<Array<{ k: string; n: bigint }>>`SELECT platform AS k, COUNT(*)::bigint AS n FROM diagnostics_error_event WHERE ${w} GROUP BY platform ORDER BY n DESC`,
    prisma.$queryRaw<Array<{ k: string; n: bigint }>>`SELECT release AS k, COUNT(*)::bigint AS n FROM diagnostics_error_event WHERE ${w} GROUP BY release ORDER BY n DESC LIMIT 6`,
    prisma.$queryRaw<Array<{ day: string; n: bigint }>>`
      SELECT to_char(received_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS day, COUNT(*)::bigint AS n
      FROM diagnostics_error_event WHERE ${w} GROUP BY day ORDER BY day`,
    prisma.$queryRaw<Array<{ n: bigint }>>`
      SELECT COUNT(*)::bigint AS n FROM (
        SELECT ${GROUP_KEY} AS k FROM diagnostics_error_event WHERE ${w}
        EXCEPT
        SELECT ${GROUP_KEY} AS k FROM diagnostics_error_event WHERE received_at < ${f.from}
      ) x`,
  ]);
  // Hari tanpa error tetap tampil (batang kosong).
  const map = new Map(trend.map((t) => [t.day, Number(t.n)]));
  const days: { day: string; count: number }[] = [];
  const fmt = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  for (let t = new Date(f.from); t <= f.to; t = new Date(t.getTime() + 86_400_000)) {
    const k = fmt(t);
    if (!days.some((d) => d.day === k)) days.push({ day: k, count: map.get(k) ?? 0 });
  }
  const last = fmt(f.to);
  if (!days.some((d) => d.day === last)) days.push({ day: last, count: map.get(last) ?? 0 });
  const t0 = tot[0];
  res.json({
    success: true,
    data: {
      events: Number(t0?.events ?? 0),
      groups: Number(t0?.groups ?? 0),
      users: Number(t0?.users ?? 0),
      anonEvents: Number(t0?.anon ?? 0),
      newGroups: Number(newGroups[0]?.n ?? 0),
      byPlatform: byPlatform.map((r) => ({ key: r.k, count: Number(r.n) })),
      byRelease: byRelease.map((r) => ({ key: r.k, count: Number(r.n) })),
      trend: days,
    },
  });
});

// ============================================================
//  GET /admin/diagnostics/error-events/export?format=md|csv
//  Unduhan ringkas: satu baris / bagian per GRUP error (bukan per kejadian), maks 200 grup.
//  Tanpa no HP pengguna (privasi) — cukup jumlah pengguna.
// ============================================================
diagnosticsAdminRouter.get('/error-events/export', async (req, res) => {
  const f = errFilter(req);
  const format = req.query.format === 'csv' ? 'csv' : 'md';
  const groups = await groupRows(f, 200, 0);
  const keys = groups.map((g) => g.key);
  // Contoh kejadian terbaru per grup: stack, konteks, breadcrumbs terakhir.
  const samples = keys.length
    ? await prisma.$queryRaw<Array<{ key: string; stack: string | null; context: unknown; breadcrumbs: unknown; os_version: string | null }>>`
        SELECT DISTINCT ON (k) k AS key, stack, context, breadcrumbs, os_version
        FROM (SELECT ${GROUP_KEY} AS k, stack, context, breadcrumbs, os_version, received_at FROM diagnostics_error_event WHERE ${errWhere(f)}) x
        WHERE k IN (${Prisma.join(keys)})
        ORDER BY k, received_at DESC`
    : [];
  const sampleBy = new Map(samples.map((s) => [s.key, s]));
  const scrub = (v: unknown): unknown => {
    if (v == null) return v;
    const s = JSON.stringify(v).replace(/(\+?62|0)8\d{7,12}/g, '<noHp>');
    try {
      return JSON.parse(s);
    } catch {
      return s;
    }
  };
  const fmt = (d: Date) => d.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' });
  const stamp = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  audit(req, { action: 'CREATE', resource: 'diagnostics_error_export', resourceLabel: `Unduh ringkasan error (${groups.length} grup, ${format})`, metadata: { from: f.from, to: f.to, platform: f.platform } });

  if (format === 'csv') {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""').replace(/\r?\n/g, ' ⏎ ')}"`;
    const head = ['kunci', 'jenis', 'nama_error', 'pesan_normal', 'contoh_pesan', 'jumlah', 'pengguna', 'tanpa_login', 'platform', 'versi', 'pertama', 'terakhir', 'stack_ringkas'];
    const lines = [head.join(',')];
    for (const g of groups) {
      const sm = sampleBy.get(g.key);
      lines.push(
        [g.key.slice(0, 8), g.sample_type, g.sample_error_name, g.norm_message, g.sample_message, Number(g.total), Number(g.user_count), Number(g.anon), g.platforms.join(' '), g.releases.join(' '), fmt(g.first_seen), fmt(g.last_seen), (sm?.stack ?? '').split('\n').slice(0, 6).join(' | ')]
          .map(esc)
          .join(','),
      );
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="els-app-error-${stamp}.csv"`);
    res.send('\uFEFF' + lines.join('\n'));
    return;
  }

  const total = groups.reduce((a, g) => a + Number(g.total), 0);
  const out: string[] = [
    `# Ringkasan error Els App`,
    ``,
    `- Periode: ${fmt(f.from)} – ${fmt(f.to)} (WIB, waktu diterima server)`,
    `- Saringan: platform ${f.platform}${f.type ? `, jenis ${f.type}` : ''}${f.release ? `, versi ${f.release}` : ''}${f.search ? `, cari "${f.search}"` : ''}`,
    `- ${groups.length} grup error, ${total.toLocaleString('id-ID')} kejadian. Kejadian yang sama (beda angka / id / URL saja) digabung jadi satu grup.`,
    ``,
  ];
  groups.forEach((g, i) => {
    const sm = sampleBy.get(g.key);
    out.push(`## ${i + 1}. ${g.sample_error_name ? `${g.sample_error_name}: ` : ''}${g.norm_message.slice(0, 140)}`);
    out.push('');
    out.push(`| | |`, `|---|---|`);
    out.push(`| Kejadian | ${Number(g.total).toLocaleString('id-ID')}× |`);
    out.push(`| Pengguna | ${Number(g.user_count)} login${Number(g.anon) ? ` · ${Number(g.anon)} kejadian tanpa login` : ''} |`);
    out.push(`| Platform | ${g.platforms.join(', ')}${sm?.os_version ? ` (contoh OS ${sm.os_version})` : ''} |`);
    out.push(`| Versi app | ${g.releases.slice(0, 8).join(', ')}${g.releases.length > 8 ? ' …' : ''} |`);
    out.push(`| Pertama / terakhir | ${fmt(g.first_seen)} / ${fmt(g.last_seen)} |`);
    out.push(`| Jenis | ${g.sample_type} · kunci ${g.key.slice(0, 8)} |`);
    out.push('');
    out.push('Contoh pesan:', '```', g.sample_message.slice(0, 600), '```');
    if (sm?.stack) out.push('Stack (12 baris pertama):', '```', sm.stack.split('\n').slice(0, 12).join('\n'), '```');
    if (sm?.context && typeof sm.context === 'object' && Object.keys(sm.context as object).length) out.push('Konteks:', '```json', JSON.stringify(scrub(sm.context), null, 2).slice(0, 1500), '```');
    if (Array.isArray(sm?.breadcrumbs) && sm!.breadcrumbs.length) out.push('Langkah terakhir (5):', '```json', JSON.stringify(scrub((sm!.breadcrumbs as unknown[]).slice(-5)), null, 2).slice(0, 1500), '```');
    out.push('');
  });
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="els-app-error-${stamp}.md"`);
  res.send(out.join('\n'));
});

// ============================================================
//  GET /admin/diagnostics/error-events/:key — detail grup (kunci grup baru;
//  kunci lama md5(error_name:message) tetap diterima)
// ============================================================
diagnosticsAdminRouter.get('/error-events/:fingerprint', async (req, res) => {
  const key = req.params.fingerprint;
  if (!key || !/^[a-f0-9]{32}$/i.test(key)) {
    throw BadRequest('Kunci grup tidak valid.');
  }
  const ids = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM diagnostics_error_event WHERE ${GROUP_KEY} = ${key} OR fingerprint = ${key}
    ORDER BY received_at DESC LIMIT 5000`;
  if (!ids.length) throw NotFound('Error tidak ditemukan (mungkin sudah lewat masa simpan 30 hari).');
  const idList = ids.map((r) => r.id);
  const recent = await prisma.diagnosticsErrorEvent.findMany({ where: { id: { in: idList.slice(0, 50) } }, orderBy: { receivedAt: 'desc' } });
  const trend = await prisma.$queryRaw<Array<{ day: string; count: bigint }>>`
    SELECT to_char(received_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS day, COUNT(*)::bigint AS count
    FROM diagnostics_error_event WHERE id IN (${Prisma.join(idList.map((i) => Prisma.sql`${i}::uuid`))})
    GROUP BY day ORDER BY day ASC`;
  const breakdown = await prisma.diagnosticsErrorEvent.groupBy({ by: ['platform', 'release'], where: { id: { in: idList } }, _count: { _all: true }, orderBy: { _count: { id: 'desc' } } });
  // 30 hari terakhir, hari kosong tetap tampil.
  const tmap = new Map(trend.map((t) => [t.day, Number(t.count)]));
  const days: { day: string; count: number }[] = [];
  for (let i = 29; i >= 0; i--) {
    const k = new Date(Date.now() - i * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
    days.push({ day: k, count: tmap.get(k) ?? 0 });
  }
  res.json({
    success: true,
    data: {
      fingerprint: key,
      total: idList.length,
      shown: recent.length,
      users: new Set(recent.map((e) => e.userNoHp).filter(Boolean)).size,
      recent: recent.map((e) => ({
        id: e.id,
        timestamp: e.timestamp,
        receivedAt: e.receivedAt,
        type: e.type,
        release: e.release,
        platform: e.platform,
        osVersion: e.osVersion,
        appVersion: e.appVersion,
        userNoHp: e.userNoHp,
        message: e.message,
        stack: e.stack,
        errorName: e.errorName,
        context: e.context,
        breadcrumbs: e.breadcrumbs,
      })),
      trend: days,
      breakdown: breakdown.map((b) => ({ platform: b.platform, release: b.release, count: b._count._all })),
    },
  });
});
