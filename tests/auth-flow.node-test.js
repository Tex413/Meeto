'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('./fixtures/flow-harness');

test('fresh web account, sign-in, one-time password reset and sign-out protect private surfaces', async t => {
  const app = await server(t, { MINUTESBOSS_ADMIN_EMAIL: 'admin@example.invalid' });
  assert.equal((await app.request('GET', '/auth/status')).body.authenticated, false);
  for (const url of ['/', '/landing', '/reset?token=invalid']) {
    const page = await app.request('GET', url);
    assert.equal(page.status, 200, url);
    assert.match(page.headers.get('content-type'), /text\/html/);
  }
  for (const url of ['/admin', '/meetings', '/documents', '/user/settings', '/export/csv', '/meeting/1']) {
    assert.equal((await app.request('GET', url)).status, 401, url);
  }
  assert.equal((await app.request('POST', '/auth/register', { email: 'bad', password: 'long-enough' })).status, 400);
  assert.equal((await app.request('POST', '/auth/register', { email: 'valid@example.invalid', password: 'short' })).status, 400);
  const cookie = await app.register('Flow@Example.invalid');
  assert.equal((await app.request('GET', '/auth/status', undefined, cookie)).body.authenticated, true);
  const appPage = await app.request('GET', '/', undefined, cookie);
  assert.match(appPage.body, /id="startMeetingBtn"/);
  assert.equal((await app.request('GET', '/admin', undefined, cookie)).status, 403);
  assert.equal((await app.request('POST', '/auth/register', { email: 'flow@example.invalid', password: 'long-enough' })).status, 409);
  assert.equal((await app.request('POST', '/auth/login', { email: 'flow@example.invalid', password: 'wrong' })).status, 401);
  const forgot = await app.request('POST', '/auth/forgot', { email: 'flow@example.invalid' });
  const unknown = await app.request('POST', '/auth/forgot', { email: 'nobody@example.invalid' });
  assert.deepEqual(forgot.body, unknown.body, 'reset does not reveal whether an email exists');
  assert.equal(forgot.status, 200);
  const admin = await app.register('admin@example.invalid');
  const links = (await app.request('GET', '/admin/reset-links', undefined, admin)).body;
  const token = new URL(links[0].url).searchParams.get('token');
  assert.ok(!app.output().includes(token), 'the reset token is not logged');
  assert.equal((await app.request('POST', '/auth/reset-password', { token: 'invalid', password: 'new-flow-password' })).status, 400);
  assert.equal((await app.request('POST', '/auth/reset-password', { token, password: 'new-flow-password' })).status, 200);
  assert.equal((await app.request('POST', '/auth/reset-password', { token, password: 'another-password' })).status, 400, 'reset link is single use');
  assert.equal((await app.request('GET', '/auth/status', undefined, cookie)).body.authenticated, false, 'reset revokes sessions issued before password change');
  assert.equal((await app.request('POST', '/auth/login', { email: 'flow@example.invalid', password: 'flow-password' })).status, 401);
  const login = await app.request('POST', '/auth/login', { email: 'flow@example.invalid', password: 'new-flow-password' });
  assert.equal(login.status, 200);
  const current = login.headers.get('set-cookie').split(';')[0];
  assert.match(login.headers.get('set-cookie'), /HttpOnly/);
  assert.match(login.headers.get('set-cookie'), /SameSite=Strict/);
  assert.equal((await app.request('POST', '/auth/logout', {}, current)).status, 200);
  assert.equal((await app.request('GET', '/auth/status', undefined, current)).body.authenticated, false);
  assert.equal((await app.request('GET', '/meetings', undefined, current)).status, 401);
  assert.doesNotMatch((await app.request('GET', '/', undefined, current)).body, /id="startMeetingBtn"/);
});
