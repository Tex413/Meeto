'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { server } = require('./fixtures/flow-harness');

test('a server whose probed port was taken before it started comes up on another port', async t => {
  const holder = net.createServer();
  await new Promise(resolve => holder.listen(0, '0.0.0.0', resolve));
  t.after(() => holder.close());
  const taken = holder.address().port;
  let picks = 0;
  const pickPort = async () => {
    picks += 1;
    if (picks === 1) return taken;
    const probe = net.createServer();
    await new Promise(resolve => probe.listen(0, '0.0.0.0', resolve));
    const { port } = probe.address();
    await new Promise(resolve => probe.close(resolve));
    return port;
  };

  const app = await server(t, {}, { pickPort });

  assert.equal(picks, 2);
  await app.register();
});
