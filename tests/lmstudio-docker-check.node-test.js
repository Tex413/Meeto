'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  appUrlFromDockerPort,
  buildDockerRunArgs,
  isUnreachableFromRemoteDocker,
  planDockerRun,
  publishSpec,
} = require('../scripts/lmstudio-capture');

test('local Docker defaults stay on 127.0.0.1 and host.docker.internal', () => {
  const plan = planDockerRun({ env: {}, standIn: false, lmModel: 'qwen/qwen3.8-27b' });
  assert.deepEqual(plan, {
    remoteHost: '',
    lmModel: 'qwen/qwen3.8-27b',
    probeUrl: 'http://localhost:1234/v1',
    containerLmUrl: null,
    lmHost: 'host.docker.internal',
  });
  assert.equal(publishSpec(plan.remoteHost), '127.0.0.1::7432');
  assert.equal(appUrlFromDockerPort('127.0.0.1:49153\n', plan.remoteHost), 'http://127.0.0.1:49153');
  const args = buildDockerRunArgs({
    name: 'meeteor-lmstudio-check-1',
    remoteHost: plan.remoteHost,
    lmModel: plan.lmModel,
    containerLmUrl: plan.containerLmUrl,
  });
  assert.deepEqual(args, [
    'run', '-d', '--name', 'meeteor-lmstudio-check-1',
    '-p', '127.0.0.1::7432',
    '--add-host', 'host.docker.internal:host-gateway',
    '--env-file', 'docker-defaults.env',
    '-e', 'LM_STUDIO_MODEL=qwen/qwen3.8-27b',
    'meeteor-lmstudio-check',
  ]);
});

test('local Docker with explicit LM_STUDIO_URL passes it through and reports its host', () => {
  const plan = planDockerRun({
    env: { LM_STUDIO_URL: 'http://192.168.50.33:1234/v1' },
    standIn: false,
    lmModel: 'qwen/qwen3.8-27b',
  });
  assert.equal(plan.probeUrl, 'http://192.168.50.33:1234/v1');
  assert.equal(plan.containerLmUrl, 'http://192.168.50.33:1234/v1');
  assert.equal(plan.lmHost, '192.168.50.33');
  const args = buildDockerRunArgs({
    name: 'meeteor-lmstudio-check-2',
    remoteHost: plan.remoteHost,
    lmModel: plan.lmModel,
    containerLmUrl: plan.containerLmUrl,
  });
  assert.ok(args.includes('LM_STUDIO_URL=http://192.168.50.33:1234/v1'));
});

test('remote Docker publishes on TESTCONTAINERS_HOST_OVERRIDE and connects through it', () => {
  const env = {
    TESTCONTAINERS_HOST_OVERRIDE: '100.95.164.53',
    LM_STUDIO_URL: 'http://192.168.50.33:1234/v1',
  };
  const plan = planDockerRun({ env, standIn: false, lmModel: 'qwen/qwen3.8-27b' });
  assert.deepEqual(plan, {
    remoteHost: '100.95.164.53',
    lmModel: 'qwen/qwen3.8-27b',
    probeUrl: 'http://192.168.50.33:1234/v1',
    containerLmUrl: 'http://192.168.50.33:1234/v1',
    lmHost: '192.168.50.33',
  });
  assert.equal(publishSpec(plan.remoteHost), '100.95.164.53::7432');
  assert.equal(appUrlFromDockerPort('100.95.164.53:55123\n', plan.remoteHost), 'http://100.95.164.53:55123');
  assert.equal(appUrlFromDockerPort('0.0.0.0:55123\n[::]:55123\n', plan.remoteHost), 'http://100.95.164.53:55123');
  const args = buildDockerRunArgs({
    name: 'meeteor-lmstudio-check-3',
    remoteHost: plan.remoteHost,
    lmModel: plan.lmModel,
    containerLmUrl: plan.containerLmUrl,
  });
  assert.deepEqual(args, [
    'run', '-d', '--name', 'meeteor-lmstudio-check-3',
    '-p', '100.95.164.53::7432',
    '--add-host', 'host.docker.internal:host-gateway',
    '--env-file', 'docker-defaults.env',
    '-e', 'LM_STUDIO_MODEL=qwen/qwen3.8-27b',
    '-e', 'LM_STUDIO_URL=http://192.168.50.33:1234/v1',
    'meeteor-lmstudio-check',
  ]);
});

test('remote Docker fails fast without an explicit reachable LM_STUDIO_URL', () => {
  const remote = { TESTCONTAINERS_HOST_OVERRIDE: '100.95.164.53' };
  assert.throws(
    () => planDockerRun({ env: remote, standIn: false }),
    /requires an explicit LM_STUDIO_URL/,
  );
  for (const badUrl of [
    'http://localhost:1234/v1',
    'http://127.0.0.1:1234/v1',
    'http://[::1]:1234/v1',
    'http://0.0.0.0:1234/v1',
    'http://host.docker.internal:1234/v1',
  ]) {
    assert.throws(
      () => planDockerRun({ env: { ...remote, LM_STUDIO_URL: badUrl }, standIn: false }),
      /cannot reach LM_STUDIO_URL/,
      badUrl,
    );
  }
  assert.equal(isUnreachableFromRemoteDocker('192.168.50.33'), false);
  assert.equal(isUnreachableFromRemoteDocker('lmstudio.lan'), false);
  assert.equal(isUnreachableFromRemoteDocker('127.0.0.5'), true);
});

test('remote Docker refuses --stand-in instead of hanging on host.docker.internal', () => {
  assert.throws(
    () => planDockerRun({
      env: { TESTCONTAINERS_HOST_OVERRIDE: '100.95.164.53', LM_STUDIO_URL: 'http://192.168.50.33:1234/v1' },
      standIn: true,
    }),
    /Cannot run --docker --stand-in with remote Docker host 100\.95\.164\.53/,
  );
});

test('appUrlFromDockerPort rejects malformed docker port output', () => {
  assert.throws(() => appUrlFromDockerPort('', '100.95.164.53'), /Unexpected docker port output/);
  assert.throws(() => appUrlFromDockerPort('no-port-here', ''), /Unexpected docker port output/);
});
