'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { startServer, tempDataDir } = require('./fixtures/server-harness');

test('the harness starts the server on another port when the one it picked is taken', async t => {
  const blocker = net.createServer();
  await new Promise(resolve => blocker.listen(0, '0.0.0.0', resolve));
  t.after(() => new Promise(resolve => blocker.close(resolve)));
  const takenPort = blocker.address().port;
  const picks = [takenPort, 0]; // 0 lets the system choose a free port on the second attempt.
  const server = await startServer(t, { dataDir: tempDataDir(t), pickPort: async () => picks.shift() });
  assert.notEqual(server.port, takenPort);
  assert.equal((await server.send('GET', '/version')).status, 200);
});
