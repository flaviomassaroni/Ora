import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createAccountApi } from './accounts.mjs';

test('daily statistics can be retried without duplication and stay private to the account', async (t) => {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());

  class RequestError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }

  const accountApi = createAccountApi(database, {
    body: async (request) => request.data,
    json: (_response, _status, result) => result,
    RequestError,
    randomId: () => randomBytes(18).toString('base64url'),
    hash: (text) => createHash('sha256').update(text).digest('hex'),
  });

  async function post(path, data, cookie) {
    const request = { method: 'POST', data, headers: { cookie }, socket: { remoteAddress: '127.0.0.1' } };
    let nextCookie;
    const response = { setHeader: (_name, value) => { nextCookie = value.split(';')[0]; } };
    const result = await accountApi(request, response, `/api/account/${path}`);
    return { result, cookie: nextCookie };
  }

  const first = await post('register', { username: 'alice', password: 'passphrase prima prova' });
  const second = await post('register', { username: 'bruno', password: 'passphrase seconda prova' });
  const day = new Date().toISOString().slice(0, 10);
  const stats = { sessions: 1, minutes: 25, breaks: 5 };
  const upload = { user: 'alice', device: '11'.repeat(16), days: [{ day, ...stats }] };

  await post('stats', upload, first.cookie);
  await post('stats', upload, first.cookie);
  await assert.rejects(post('stats', upload, second.cookie), { status: 401 });
  const download = { user: 'alice', device: '22'.repeat(16), days: [] };
  assert.deepEqual((await post('stats', download, first.cookie)).result.days, { [day]: stats });
  assert.deepEqual((await post('stats', { ...download, user: 'bruno' }, second.cookie)).result.days, {});
  await post('logout', {}, first.cookie);
  await assert.rejects(post('stats', download, first.cookie), { status: 401 });
});
