import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createAccountApi } from './accounts.mjs';
import { changeTimer, newTimer, settleTimer, validDurations } from './public/timer.mjs';

const databasePath = resolve(process.env.ORA_DATABASE ?? 'data/ora.sqlite');
mkdirSync(dirname(databasePath), { recursive: true });
const database = new DatabaseSync(databasePath);
database.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, durations TEXT NOT NULL,
    timer TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS members (
    secret TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(id),
    name TEXT NOT NULL, host INTEGER NOT NULL, seen INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS members_by_room ON members(room, seen);
`);

const addRoom = database.prepare('INSERT INTO rooms (id, title, durations, timer) VALUES (?, ?, ?, ?)');
const roomById = database.prepare('SELECT * FROM rooms WHERE id = ?');
const updateTimer = database.prepare('UPDATE rooms SET timer = ?, revision = ? WHERE id = ? AND revision = ?');
const addMember = database.prepare('INSERT INTO members VALUES (?, ?, ?, ?, ?)');
const memberBySecret = database.prepare('SELECT * FROM members WHERE secret = ? AND room = ?');
const touchMember = database.prepare('UPDATE members SET seen = ? WHERE secret = ?');
const activeMembers = database.prepare(
  'SELECT name, host, secret FROM members WHERE room = ? AND seen > ? ORDER BY host DESC, name'
);
const STATIC = new Set([
  'index.html', 'focus-ui.mjs', 'timer.mjs', 'styles.css', 'sw.js', 'manifest.webmanifest',
  'account-ui.mjs', 'tools-ui.mjs', 'workspace-ui.mjs', 'dashboard-tools.css',
  'montagne.webp', 'icon-192.png', 'icon-512.png',
]);
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.png': 'image/png',
};

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

function randomId() {
  return randomBytes(18).toString('base64url');
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

function requiredText(value, limit, error) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) {
    throw new RequestError(400, error);
  }
  return value.trim();
}

async function body(request) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new RequestError(415, 'Unsupported request format.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 4096) throw new RequestError(413, 'Request is too large.');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString());
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw new RequestError(400, 'Invalid request.');
  }
}

const accountApi = createAccountApi(database, { body, json, RequestError, randomId, hash });

function snapshot(room, member, now) {
  return {
    id: room.id,
    title: room.title,
    durations: JSON.parse(room.durations),
    timer: settleTimer(JSON.parse(room.timer), now),
    revision: room.revision,
    serverTime: now,
    host: Boolean(member.host),
    people: activeMembers.all(room.id, now - 60_000).map(({ name, host, secret }) => ({
      name, host: Boolean(host), self: secret === member.secret,
    })),
  };
}

function join(room, name, host, now) {
  const token = randomId();
  const secret = hash(token);
  addMember.run(secret, room.id, name, Number(host), now);
  return { token, ...snapshot(room, { host, secret }, now) };
}

async function api(request, response, path) {
  if (request.method === 'POST' && path === '/api/rooms') {
    const input = await body(request);
    const title = requiredText(input.title, 60, 'Enter a room name.');
    const name = requiredText(input.name, 32, 'Enter your name.');
    if (!validDurations(input.durations)) throw new RequestError(400, 'Invalid timer durations.');
    const id = randomId();
    const now = Date.now();
    database.exec('BEGIN IMMEDIATE');
    let result;
    try {
      addRoom.run(id, title, JSON.stringify(input.durations), JSON.stringify(newTimer(input.durations)));
      result = join(roomById.get(id), name, true, now);
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    return json(response, 201, result);
  }

  const match = /^\/api\/rooms\/([\w-]{24})(?:\/(join|timer|leave))?$/.exec(path);
  if (!match) throw new RequestError(404, 'Page not found.');
  const [, id, operation] = match;
  const input = request.method === 'POST' ? await body(request) : null;
  let room = roomById.get(id);
  if (!room) throw new RequestError(404, 'Room not found.');
  const now = Date.now();
  if (request.method === 'POST' && operation === 'join') {
    return json(response, 201, join(room, requiredText(input.name, 32, 'Enter your name.'), false, now));
  }

  const token = /^Bearer ([\w-]{24})$/.exec(request.headers.authorization ?? '')?.[1];
  const member = token && memberBySecret.get(hash(token), id);
  if (!member) throw new RequestError(401, 'Join the room using its invite link.');

  if (request.method === 'POST' && operation === 'leave') {
    touchMember.run(0, member.secret);
    return json(response, 200, {});
  }
  if (request.method === 'POST' && operation === 'timer') {
    if (!member.host) throw new RequestError(403, 'Only the host can control the timer.');
    if (input.revision !== room.revision) throw new RequestError(409, 'The timer has already been updated.');
    let next;
    try {
      next = changeTimer(JSON.parse(room.timer), JSON.parse(room.durations), input.command, now);
    } catch {
      throw new RequestError(400, 'Invalid command.');
    }
    if (!updateTimer.run(JSON.stringify(next), room.revision + 1, id, room.revision).changes) {
      throw new RequestError(409, 'The timer has already been updated.');
    }
    room = roomById.get(id);
  } else if (request.method !== 'GET' || operation) {
    throw new RequestError(404, 'Page not found.');
  }
  touchMember.run(now, member.secret);
  return json(response, 200, snapshot(room, member, now));
}

const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  try {
    const { pathname } = new URL(request.url, 'http://localhost');
    if (pathname === '/api/account' || pathname.startsWith('/api/account/')) {
      return await accountApi(request, response, pathname);
    }
    if (pathname.startsWith('/api/')) return await api(request, response, pathname);
    const file = pathname === '/' ? 'index.html' : pathname.replace(/^\/(?:assets\/[4-9]\/)?/, '');
    if (!STATIC.has(file) || !['GET', 'HEAD'].includes(request.method)) {
      throw new RequestError(404, 'Page not found.');
    }
    const content = readFileSync(new URL(`./public/${file}`, import.meta.url));
    response.writeHead(200, {
      'Content-Type': contentTypes[extname(file)],
      'Content-Length': content.length,
      'Cache-Control': 'no-cache',
    });
    response.end(request.method === 'HEAD' ? undefined : content);
  } catch (error) {
    if (!(error instanceof RequestError)) console.error(error);
    json(response, error.status ?? 500, { error: error.status ? error.message : 'Server error.' });
  }
});
server.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '127.0.0.1', () => {
  const { address, port } = server.address();
  console.log(`Ora is listening at http://${address}:${port}`);
});
