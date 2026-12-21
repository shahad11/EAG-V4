// Local stand-in for the Supabase project, used only for the demo video.
//  - Runs the REAL migrations (001-006) and seed on PGlite (PostgreSQL in WASM), so every booking
//    rule is enforced by the same SQL as in production.
//  - Answers the same REST, RPC and realtime calls the extension makes.
//  - Serves the built extension pages (site/) on the same port, so no CORS setup is needed.
//  - Uses the browser's fake clock (sent in the x-demo-now header) as "now" for every booking.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { WebSocketServer } from 'ws';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SQL_DIR = path.join(HERE, '..', 'supabase');
const SITE_DIR = path.join(HERE, 'site');
export const ROOM_ID = '6f1c0a52-8d7e-4b1e-9a3c-2f5d7e9b0001';
export const DEMO_DATE = '2026-12-16';

// Demo employees. Device ids and secrets are fixed so the recording script can use them.
export const PEOPLE = {
  tester: { name: 'Tester 1', deviceId: '11111111-1111-4111-8111-111111111101', secret: 'a1'.repeat(32) },
  shahad: { name: 'Shahad', deviceId: '11111111-1111-4111-8111-111111111102', secret: 'b2'.repeat(32) },
  omar: { name: 'Omar', deviceId: '11111111-1111-4111-8111-111111111103', secret: 'c3'.repeat(32) },
  lina: { name: 'Lina', deviceId: '11111111-1111-4111-8111-111111111104', secret: 'd4'.repeat(32) },
  faris: { name: 'Faris', deviceId: '11111111-1111-4111-8111-111111111105', secret: 'e5'.repeat(32) },
  sara: { name: 'Sara', deviceId: '11111111-1111-4111-8111-111111111106', secret: 'f6'.repeat(32) },
};

const read = (p) => fs.readFileSync(path.join(SQL_DIR, p), 'utf8');
let db;
const userIds = {};

async function openDatabase() {
  const pg = new PGlite();
  // Supabase provides these roles; plain PostgreSQL does not.
  await pg.exec('create role anon nologin; create role authenticated nologin;');
  for (const f of [
    '001_schema.sql', '002_security.sql', '003_booking_functions.sql',
    '004_realtime.sql', '005_rules_v2.sql', '006_cooldown_last_user.sql',
  ]) {
    let src = read(path.join('migrations', f));
    if (f.startsWith('001')) {
      // PGlite has no btree_gist, so the exclusion constraint is skipped here.
      // The booking functions still enforce every rule under an advisory lock.
      src = src
        .replace(/create extension if not exists btree_gist;/, '')
        .replace(/alter table public\.bookings\n\s+add constraint bookings_no_overlap[\s\S]*?where \(status = .booked.\);/, '');
    }
    await pg.exec(src);
  }
  await pg.exec(read('seed.sql'));
  return pg;
}

async function q(sql, params = []) {
  const res = await db.query(sql, params);
  return res.rows;
}

// Rebuilds the demo data: 5 employees and a morning of bookings, all created through the real rules.
async function reset() {
  await q('delete from bookings');
  await q('delete from users');

  for (const [key, p] of Object.entries(PEOPLE)) {
    const [row] = await q('select public.register_user($1, $2::uuid, $3) as r', [p.name, p.deviceId, p.secret]);
    userIds[key] = row.r.user_id;
  }

  // Seed bookings: [person, start (Saudi), minutes, "now" when it was made].
  const seeds = [
    ['omar', '08:00', 20, '2026-12-16T07:50:00+03:00'],
    ['lina', '08:30', 15, '2026-12-16T08:00:00+03:00'],
    ['sara', '08:50', 10, '2026-12-16T08:40:00+03:00'],
    ['shahad', '09:30', 20, '2026-12-16T08:10:00+03:00'],
    ['faris', '10:30', 10, '2026-12-16T08:55:00+03:00'],
  ];
  for (const [who, start, mins, now] of seeds) {
    await q(
      `select public._book_core($1::timestamptz, $2::uuid, $3::uuid, 'normal', $4::date, $5::time, $6::int)`,
      [now, userIds[who], ROOM_ID, DEMO_DATE, start, mins],
    );
  }
  return Object.fromEntries(
    Object.entries(PEOPLE).map(([key, p]) => [key, { userId: userIds[key], displayName: p.name, deviceId: p.deviceId, deviceSecret: p.secret }]),
  );
}

const BOOKING_COLUMNS = new Set([
  'id', 'room_id', 'user_id', 'display_name_snapshot', 'booking_date', 'scheduled_start_at', 'scheduled_end_at',
  'duration_minutes', 'booking_type', 'status', 'actual_end_at', 'cancelled_at', 'released_at', 'created_at', 'updated_at',
]);

// GET /rest/v1/bookings?...  (only the filters the extension uses: eq, gte, lte)
async function selectBookings(url) {
  const where = [];
  const params = [];
  for (const [col, raw] of url.searchParams) {
    if (['select', 'order', 'limit'].includes(col)) continue;
    if (!BOOKING_COLUMNS.has(col)) throw new Error(`unsupported column ${col}`);
    const dot = raw.indexOf('.');
    const op = raw.slice(0, dot);
    const value = raw.slice(dot + 1);
    const sqlOp = { eq: '=', gte: '>=', lte: '<=' }[op];
    if (!sqlOp) throw new Error(`unsupported operator ${op}`);
    params.push(value);
    const cast = col === 'booking_date' ? '::date' : '';
    where.push(`b.${col} ${sqlOp} $${params.length}${cast}`);
  }
  const clause = where.length ? `where ${where.join(' and ')}` : '';
  const rows = await q(
    `select coalesce(jsonb_agg(to_jsonb(b) order by b.scheduled_start_at), '[]'::jsonb) as r from bookings b ${clause}`,
    params,
  );
  return rows[0].r;
}

// POST /rest/v1/rpc/<name>: the same public functions the extension calls. "now" is the browser's clock.
async function rpc(name, body, now) {
  const verify = (b) => q('select public._verify_device($1::uuid, $2::uuid, $3::text)', [b.p_user_id, b.p_device_id, b.p_device_secret]);
  switch (name) {
    case 'register_user': {
      const [row] = await q('select public.register_user($1, $2::uuid, $3) as r', [body.p_display_name, body.p_device_id, body.p_device_secret]);
      return row.r;
    }
    case 'create_booking': {
      await verify(body);
      const [row] = await q(
        `select to_jsonb(public._book_core($1::timestamptz, $2::uuid, $3::uuid, 'normal', $4::date, $5::time, $6::int)) as r`,
        [now, body.p_user_id, body.p_room_id, body.p_booking_date, body.p_start_time, body.p_duration_minutes],
      );
      return row.r;
    }
    case 'quick_book': {
      await verify(body);
      const [row] = await q(
        `select to_jsonb(public._book_core($1::timestamptz, $2::uuid, $3::uuid, 'quick', null::date, null::time, 3)) as r`,
        [now, body.p_user_id, body.p_room_id],
      );
      return row.r;
    }
    case 'cancel_booking': {
      await verify(body);
      const [row] = await q(`select to_jsonb(public._cancel_core($1::timestamptz, $2::uuid, $3::uuid)) as r`, [now, body.p_user_id, body.p_booking_id]);
      return row.r;
    }
    case 'release_booking': {
      await verify(body);
      const [row] = await q(`select to_jsonb(public._release_core($1::timestamptz, $2::uuid, $3::uuid)) as r`, [now, body.p_user_id, body.p_booking_id]);
      return row.r;
    }
    default:
      throw Object.assign(new Error(`function ${name} not found`), { code: '42883' });
  }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml' };

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data ? JSON.parse(data) : {}));
    req.on('error', reject);
  });
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') return sendJson(res, 204, {});
  const now = req.headers['x-demo-now'] ?? null;

  try {
    if (url.pathname === '/demo/reset' && req.method === 'POST') {
      return sendJson(res, 200, await reset());
    }
    if (url.pathname.startsWith('/rest/v1/rpc/') && req.method === 'POST') {
      const name = url.pathname.slice('/rest/v1/rpc/'.length);
      const body = await readBody(req);
      return sendJson(res, 200, await rpc(name, body, now));
    }
    if (url.pathname === '/rest/v1/bookings' && req.method === 'GET') {
      return sendJson(res, 200, await selectBookings(url));
    }
  } catch (err) {
    return sendJson(res, 400, { message: err.message, code: err.code ?? 'P0001', details: null, hint: null });
  }

  // Static extension pages (popup.html, dashboard.html, stage.html, assets).
  const file = path.join(SITE_DIR, url.pathname === '/' ? 'dashboard.html' : url.pathname);
  if (file.startsWith(SITE_DIR) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    return fs.createReadStream(file).pipe(res);
  }
  res.writeHead(404);
  res.end('not found');
}

// Realtime: answers the Phoenix-style join so the dashboard shows "Live" and refetches on changes.
function attachRealtime(server) {
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    if (!req.url.startsWith('/realtime/v1/websocket')) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
  });
  // Protocol 2.0.0 sends arrays: [join_ref, ref, topic, event, payload]. Replies use the same shape.
  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      const [joinRef, ref, topic, event, payload] = JSON.parse(raw.toString());
      const reply = (replyPayload, replyTopic = topic) =>
        ws.send(JSON.stringify([joinRef, ref, replyTopic, 'phx_reply', replyPayload]));
      if (event === 'heartbeat') return reply({ status: 'ok', response: {} }, 'phoenix');
      if (event === 'phx_join') {
        const changes = (payload?.config?.postgres_changes ?? []).map((c, i) => ({ id: i + 1, ...c }));
        return reply({ status: 'ok', response: { postgres_changes: changes } });
      }
    });
  });
}

export async function start(port = 54399) {
  db = await openDatabase();
  await reset();
  const server = http.createServer((req, res) => void handle(req, res));
  attachRealtime(server);
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { server, port, close: () => new Promise((r) => server.close(r)) };
}

// Run directly: node server.mjs
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { port } = await start();
  console.log(`demo backend + site on http://127.0.0.1:${port}`);
}
