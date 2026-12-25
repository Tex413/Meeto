'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { startServer, tempDataDir } = require('./fixtures/server-harness');

<<<<<<< HEAD
function listenOn(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(port, '0.0.0.0', () => resolve(server));
  });
}

test('a port taken before the server binds it is replaced with another', async t => {
  const blocker = await listenOn(0);
  t.after(() => blocker.close());
  const taken = blocker.address().port;
  const spare = await listenOn(0);
  const free = spare.address().port;
  await new Promise(resolve => spare.close(resolve));
  const picks = [taken, free];

  const server = await startServer(t, { dataDir: tempDataDir(t), pickPort: async () => picks.shift() });

  assert.equal(server.port, free);
  assert.equal((await server.send('GET', '/auth/status')).status, 200);
=======
test('the harness starts the server on another port when the one it picked is taken', async t => {
  const blocker = net.createServer();
  await new Promise(resolve => blocker.listen(0, '0.0.0.0', resolve));
  t.after(() => new Promise(resolve => blocker.close(resolve)));
  const takenPort = blocker.address().port;
  const spare = net.createServer();
  await new Promise(resolve => spare.listen(0, '0.0.0.0', resolve));
  const picks = [takenPort, spare.address().port];
  await new Promise(resolve => spare.close(resolve));
  const server = await startServer(t, { dataDir: tempDataDir(t), pickPort: async () => picks.shift() });
  assert.notEqual(server.port, takenPort);
  assert.equal((await server.send('GET', '/version')).status, 200);
>>>>>>> origin/main
});
