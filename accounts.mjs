import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const sessionSeconds = 30 * 24 * 60 * 60;
const cookieName = 'ora_account';
const usernamePattern = /^[a-z0-9._-]{3,32}$/;
const devicePattern = /^[a-f0-9]{32}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export function createAccountApi(database, { body, json, RequestError, randomId, hash }) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      username TEXT PRIMARY KEY, salt TEXT NOT NULL, password TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS account_sessions (
      secret TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES accounts(username),
      expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS account_sessions_expires ON account_sessions(expires);
    CREATE TABLE IF NOT EXISTS account_days (
      username TEXT NOT NULL REFERENCES accounts(username), device TEXT NOT NULL, day TEXT NOT NULL,
      sessions INTEGER NOT NULL, minutes INTEGER NOT NULL, breaks INTEGER NOT NULL,
      PRIMARY KEY (username, device, day)
    );
  `);
  const register = database.prepare('INSERT OR IGNORE INTO accounts VALUES (?, ?, ?)');
  const account = database.prepare('SELECT * FROM accounts WHERE username = ?');
  const newSession = database.prepare('INSERT INTO account_sessions VALUES (?, ?, ?)');
  const sessionByToken = database.prepare('SELECT username FROM account_sessions WHERE secret = ? AND expires > ?');
  const endSession = database.prepare('DELETE FROM account_sessions WHERE secret = ?');
  const expireSessions = database.prepare('DELETE FROM account_sessions WHERE expires <= ?');
  const saveDay = database.prepare(`
    INSERT INTO account_days VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(username, device, day) DO UPDATE SET
      sessions = MAX(sessions, excluded.sessions), minutes = MAX(minutes, excluded.minutes),
      breaks = MAX(breaks, excluded.breaks)
  `);
  const otherDevices = database.prepare(`
    SELECT day, SUM(sessions) AS sessions, SUM(minutes) AS minutes, SUM(breaks) AS breaks
    FROM account_days WHERE username = ? AND device != ? AND day >= ?
    GROUP BY day ORDER BY day
  `);

  const attempts = new Map();
  const dummySalt = randomBytes(16).toString('hex');
  let nextPrune = 0;

  function limitAttempts(request, now) {
    if (now >= nextPrune) {
      for (const [address, entry] of attempts) {
        if (entry.until <= now) attempts.delete(address);
      }
      nextPrune = now + 60_000;
    }
    const address = request.socket.remoteAddress;
    let entry = attempts.get(address);
    if (!entry || entry.until <= now) {
      entry = { count: 0, until: now + 5 * 60_000 };
      attempts.set(address, entry);
    }
    if (entry.count >= 12) throw new RequestError(429, 'Too many attempts. Try again in a few minutes.');
    entry.count += 1;
  }

  function sessionCookie(response, request, token, maxAge) {
    const secure = request.socket.encrypted || process.env.ORA_SECURE_COOKIES === '1';
    response.setHeader('Set-Cookie',
      `${cookieName}=${token}; Path=/api/account; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
  }

  function incomingToken(request) {
    const cookie = (request.headers.cookie ?? '').split(';').map((part) => part.trim())
      .find((part) => part.startsWith(`${cookieName}=`));
    const token = cookie?.slice(cookieName.length + 1);
    return /^[\w-]{24}$/.test(token ?? '') ? hash(token) : null;
  }

  function syncDays(username, input) {
    if (typeof input.device !== 'string' || !devicePattern.test(input.device) ||
        !Array.isArray(input.days) || input.days.length > 30) {
      throw new RequestError(400, 'Invalid statistics.');
    }
    for (const item of input.days) {
      if (!item || typeof item.day !== 'string' || !datePattern.test(item.day) ||
          ![item.sessions, item.minutes, item.breaks].every((n) => Number.isInteger(n) && n >= 0 && n <= 100_000)) {
        throw new RequestError(400, 'Invalid statistics.');
      }
    }
    database.exec('BEGIN IMMEDIATE');
    try {
      for (const { day, sessions, minutes, breaks } of input.days) {
        saveDay.run(username, input.device, day, sessions, minutes, breaks);
      }
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    const cutoff = new Date(Date.now() - 34 * 86_400_000).toISOString().slice(0, 10);
    return Object.fromEntries(otherDevices.all(username, input.device, cutoff)
      .map(({ day, sessions, minutes, breaks }) => [day, { sessions, minutes, breaks }]));
  }

  return async function accountApi(request, response, path) {
    const now = Date.now();
    const token = incomingToken(request);
    const user = token ? sessionByToken.get(token, now)?.username : null;
    if (path === '/api/account' && request.method === 'GET') {
      return json(response, 200, { user: user ?? null });
    }
    if (request.method !== 'POST') throw new RequestError(404, 'Page not found.');
    if (['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'])) {
      throw new RequestError(403, 'Invalid request origin.');
    }
    const input = await body(request);
    if (path === '/api/account/login' || path === '/api/account/register') {
      const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
      const password = input.password;
      if (!usernamePattern.test(username) || typeof password !== 'string' ||
          password.length < 12 || password.length > 128) {
        throw new RequestError(400, 'Use a valid username and a password between 12 and 128 characters.');
      }
      limitAttempts(request, now);
      const creating = path.endsWith('/register');
      const saved = creating ? null : account.get(username);
      const salt = creating ? randomBytes(16).toString('hex') : saved?.salt ?? dummySalt;
      const key = await derive(password, salt, 64, { N: 32_768, r: 8, p: 2, maxmem: 64 * 1024 * 1024 });
      if (creating) {
        if (!register.run(username, salt, key.toString('hex')).changes) {
          throw new RequestError(409, 'That username is already taken.');
        }
      } else if (!saved || !timingSafeEqual(key, Buffer.from(saved.password, 'hex'))) {
        throw new RequestError(401, 'Incorrect username or password.');
      }
      if (token) endSession.run(token);
      expireSessions.run(now);
      const nextToken = randomId();
      newSession.run(hash(nextToken), username, now + sessionSeconds * 1000);
      sessionCookie(response, request, nextToken, sessionSeconds);
      return json(response, creating ? 201 : 200, { user: username });
    }
    if (path === '/api/account/logout') {
      if (token) endSession.run(token);
      sessionCookie(response, request, '', 0);
      return json(response, 200, { user: null });
    }
    if (path === '/api/account/stats') {
      if (!user || input.user !== user) throw new RequestError(401, 'Sign in again to sync your statistics.');
      return json(response, 200, { days: syncDays(user, input) });
    }
    throw new RequestError(404, 'Page not found.');
  };
}
