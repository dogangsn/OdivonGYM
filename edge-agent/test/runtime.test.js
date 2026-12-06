'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startFakeYtDevice } = require('./fake-yt-device');
const { Store } = require('../src/store');
const { AgentRuntime } = require('../src/runtime');
const { MainApiError } = require('../src/mainapi-client');

const { istanbulDay } = require('../src/time');

const silent = { info() {}, warn() {}, error() {} };
const istanbulToday = () => istanbulDay();

/** Bellek içi MainApi taklidi: sözleşmedeki kiralama / ack / olay kurallarını uygular. */
function fakeMainApi(devices) {
  const api = {
    devices,
    items: new Map(),
    logs: new Map(),
    acks: [],
    online: true,
    revoked: false,
    heartbeats: [],
    guard() {
      if (api.revoked) throw new MainApiError(401, 'UNAUTHORIZED', 'revoked');
      if (!api.online) throw new TypeError('fetch failed');
    },
    async getWork() {
      api.guard();
      const now = Date.now();
      const out = [];
      for (const item of api.items.values()) {
        if (item.status === 'pending' || (item.status === 'delivered' && item.leaseUntil < now)) {
          item.status = 'delivered';
          item.leaseUntil = now + 60_000;
          out.push({ ...item });
        }
      }
      return { devices: api.devices, items: out };
    },
    async ack(id, body) {
      api.guard();
      api.acks.push({ id, ...body });
      const item = api.items.get(id);
      if (body.version < item.version) return { status: 'superseded' };
      item.status = body.result;
      item.leaseUntil = null;
      return { status: item.status };
    },
    async sendEvents(events) {
      api.guard();
      let accepted = 0;
      for (const e of events) {
        const key = `${e.gateId}_${e.eventId}`;
        if (!api.logs.has(key)) {
          api.logs.set(key, e);
          accepted += 1;
        }
      }
      return { accepted, duplicates: events.length - accepted, rejected: [] };
    },
    async heartbeat(body) {
      api.guard();
      api.heartbeats.push(body);
    },
  };
  return api;
}

async function setup(t) {
  const dev = await startFakeYtDevice();
  const store = new Store(':memory:');
  t.after(async () => {
    store.close();
    await dev.close();
  });
  const device = {
    gateId: 'g1',
    name: 'Turnike 1',
    protocol: 'yt-http-digest',
    host: dev.host,
    port: dev.port,
    direction: 'in',
    capabilities: { events: true, userSync: true, doorOpen: false },
  };
  const api = fakeMainApi([device]);
  const runtime = new AgentRuntime({
    client: api,
    store,
    credentials: { [dev.host]: { username: 'admin', password: 'secret' } },
    agentVersion: 'test',
    logger: silent,
  });
  return { dev, store, api, runtime };
}

test('iş öğesini cihaza uygular ve doğrulanmış onay gönderir', async (t) => {
  const { dev, api, runtime } = await setup(t);
  api.items.set('g1_m1', { id: 'g1_m1', gateId: 'g1', userId: '1042', name: 'Ali', card: '55', validEnd: '20261031', enabled: true, version: 3, status: 'pending' });
  await runtime.tick();
  assert.equal(dev.state.users.get('1042').vaildEnd, '20261031');
  assert.deepEqual(api.acks, [{ id: 'g1_m1', version: 3, result: 'applied', verified: true }]);
});

test('cihaz tarihi uygulamazsa hata olarak bildirilir', async (t) => {
  const { dev, api, runtime } = await setup(t);
  dev.state.ignoreVaildEnd = true;
  api.items.set('g1_m1', { id: 'g1_m1', gateId: 'g1', userId: '1', name: 'A', card: null, validEnd: '20261031', enabled: true, version: 1, status: 'pending' });
  await runtime.tick();
  assert.equal(api.acks[0].result, 'error');
  assert.equal(api.acks[0].verified, false);
});

test('cihaza ulaşılamazsa onay gönderilmez (kiralama dolunca tekrar gelir)', async (t) => {
  const { dev, api, runtime } = await setup(t);
  dev.state.down = true;
  api.items.set('g1_m1', { id: 'g1_m1', gateId: 'g1', userId: '1', name: 'A', validEnd: '20261031', enabled: true, version: 1, status: 'pending' });
  await runtime.tick();
  assert.deepEqual(api.acks, []);
  assert.equal(api.items.get('g1_m1').status, 'delivered');

  await runtime.heartbeat();
  assert.equal(api.heartbeats[0].devices[0].reachable, false);
  assert.ok(api.heartbeats[0].devices[0].lastError);
});

test('internet yokken olaylar yerel kuyrukta bekler, gelince bir kez gönderilir', async (t) => {
  const { dev, store, api, runtime } = await setup(t);
  await runtime.tick(); // cihaz listesini öğren
  dev.addLogs(30, istanbulToday());
  api.online = false;
  await runtime.tick();
  await runtime.tick();
  assert.equal(store.queueDepth(), 30);
  assert.equal(api.logs.size, 0);

  api.online = true;
  await runtime.tick();
  assert.equal(store.queueDepth(), 0);
  assert.equal(api.logs.size, 30);

  // Aynı kayıtlar yeniden okunsa da tekrar gönderilmez.
  await runtime.tick();
  assert.equal(api.logs.size, 30);
  const first = [...api.logs.values()][0];
  assert.equal(first.userId, '1000');
  assert.equal(first.result, null);
});

test('agent iptal edilince çalışmayı durdurur', async (t) => {
  const { api, runtime } = await setup(t);
  api.revoked = true;
  await runtime.tick();
  assert.equal(runtime.revoked, true);
});

test('heartbeat cihaz erişilebilirliğini ve kuyruk derinliğini bildirir', async (t) => {
  const { api, runtime } = await setup(t);
  await runtime.tick();
  await runtime.heartbeat();
  assert.deepEqual(
    { gateId: api.heartbeats[0].devices[0].gateId, reachable: api.heartbeats[0].devices[0].reachable, queueDepth: api.heartbeats[0].queueDepth },
    { gateId: 'g1', reachable: true, queueDepth: 0 },
  );
});

test('flushOnTick false iken tick olayları göndermez, flushEvents gönderir', async (t) => {
  const { dev, store, api, runtime } = await setup(t);
  runtime.flushOnTick = false;
  await runtime.tick();
  dev.addLogs(10, istanbulToday());
  await runtime.tick();
  assert.equal(store.queueDepth(), 10);
  assert.equal(api.logs.size, 0);

  await runtime.flushEvents();
  assert.equal(store.queueDepth(), 0);
  assert.equal(api.logs.size, 10);
});

test('tanımsız kart okutulduğunda flushOnTick false olsa bile anında MainApiye gönderilir', async (t) => {
  const { dev, store, api, runtime } = await setup(t);
  runtime.flushOnTick = false;
  await runtime.tick();

  // Tanımsız bir kart kaydı ekle (userId yok, card var)
  dev.state.logs.push({
    time: `${istanbulToday()}120000`,
    userId: null,
    card: '0004928172',
    verifyMode: 'card',
    ioMode: 0,
  });

  await runtime.tick();
  assert.equal(store.queueDepth(), 0);
  assert.equal(api.logs.size, 1);
  const sent = [...api.logs.values()][0];
  assert.equal(sent.card, '0004928172');
});



test('iş sorgusu sunucunun önerdiği aralıkla yapılır, geçişler kısa beklemeyle toplu gönderilir', async (t) => {
  const { dev, store, api } = await setup(t);
  let clock = 1_000_000;
  let workCalls = 0;
  const getWork = api.getWork;
  api.getWork = async () => {
    workCalls += 1;
    return { ...(await getWork()), pollAfterMs: 30_000 };
  };
  let batches = 0;
  const sendEvents = api.sendEvents;
  api.sendEvents = async (events) => {
    batches += 1;
    return sendEvents(events);
  };
  const runtime = new AgentRuntime({
    client: api,
    store,
    credentials: { [dev.host]: { username: 'admin', password: 'secret' } },
    agentVersion: 'test',
    logger: silent,
    flushOnTick: false,
    eventFlushDelayMs: 20_000,
    now: () => clock,
  });

  await runtime.tick();
  assert.equal(workCalls, 1);
  dev.addLogs(3, istanbulToday());
  clock += 5_000;
  await runtime.tick(); // okundu, henüz gönderilmedi
  assert.equal(store.queueDepth(), 3);
  assert.equal(batches, 0);
  assert.equal(workCalls, 1);

  dev.addLogs(2, istanbulToday());
  clock += 10_000;
  await runtime.tick();
  assert.equal(batches, 0);

  clock += 10_000; // ilk geçişten 25 sn sonra
  await runtime.tick();
  assert.equal(batches, 1);
  assert.equal(api.logs.size, 5);
  assert.equal(store.queueDepth(), 0);

  clock += 10_000; // olay yok: istek yok
  await runtime.tick();
  assert.equal(batches, 1);
  assert.equal(workCalls, 2); // 30 sn doldu
});

test('MainApi hata verince iş sorgusu üssel aralıkla tekrarlanır, ilk başarıda sıfırlanır', async (t) => {
  const { store, api } = await setup(t);
  let clock = 1_000_000;
  let workCalls = 0;
  const getWork = api.getWork;
  api.getWork = async () => {
    workCalls += 1;
    return getWork();
  };
  const runtime = new AgentRuntime({ client: api, store, agentVersion: 'test', logger: silent, now: () => clock });
  api.online = false;

  // Tek bir hatalı denemeden sonra her bekleme süresinin bitmesinden hemen önce ve sonra sorar.
  const expectRetryAfter = async (ms) => {
    const calls = workCalls;
    clock += ms - 1;
    await runtime.tick();
    assert.equal(workCalls, calls, `${ms} ms dolmadan sormamalı`);
    clock += 1;
    await runtime.tick();
    assert.equal(workCalls, calls + 1, `${ms} ms sonra sormalı`);
  };
  await runtime.tick();
  assert.equal(workCalls, 1);
  await expectRetryAfter(30_000);
  await expectRetryAfter(60_000);
  await expectRetryAfter(120_000);
  await expectRetryAfter(300_000);
  await expectRetryAfter(300_000); // tavan

  api.online = true;
  clock += 300_000;
  await runtime.tick(); // başarılı: sayaç sıfırlanır
  assert.equal(runtime.workFailures, 0);
  api.online = false;
  clock += 2_000;
  await runtime.tick();
  await expectRetryAfter(30_000);
});

test('kimlik reddedilince yeni kod istenir ve yeni kimlikle kaldığı yerden devam edilir', async (t) => {
  const { dev, store, api } = await setup(t);
  let asked = 0;
  let runtime;
  runtime = new AgentRuntime({
    client: api,
    store,
    credentials: { [dev.host]: { username: 'admin', password: 'secret' } },
    agentVersion: 'test',
    logger: silent,
    onRevoked: async () => {
      asked += 1;
      api.revoked = false; // yeni kimlik kabul ediliyor
      runtime.resume(api);
    },
  });
  await runtime.tick();
  dev.addLogs(3, istanbulToday());
  api.revoked = true;
  await runtime.tick();
  await runtime.tick(); // ikinci hata yeniden sormaz
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asked, 1);
  assert.equal(runtime.revoked, false);
  await runtime.tick();
  assert.equal(api.logs.size, 3);
});

test('bitiş gününü tutamayan cihazda süresi dolan üye pasif yapılır', async (t) => {
  const os = require('node:os');
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'odivon-exp-'));
  const store = new Store(path.join(dir, 'agent.db'));
  t.after(() => store.close());
  const applied = [];
  const adapter = {
    localExpiry: true,
    async applyUser(item) {
      applied.push(item);
      return { verified: true };
    },
    async readEvents(cursor) {
      return { events: [], cursor };
    },
    close() {},
  };
  const gate = { gateId: 'zk1', name: 'ZK', protocol: 'zk-tcp-4370', host: '192.168.1.202', capabilities: { events: false, userSync: true } };
  store.saveDevices([gate]);
  const runtime = new AgentRuntime({
    client: {},
    store,
    logger: silent,
    adapterFactory: () => adapter,
    now: () => new Date('2026-11-04T09:00:00+03:00').getTime(),
  });
  store.setValidity('zk1', '14441', { name: 'A', validEnd: '20261103', enabled: true });
  store.setValidity('zk1', '200', { name: 'B', validEnd: '20261104', enabled: true });
  store.setValidity('zk1', '300', { name: 'C', validEnd: null, enabled: true });
  await runtime.enforceExpiry();
  assert.deepEqual(applied.map((i) => [i.userId, i.enabled]), [['14441', false]]);
  assert.deepEqual(store.expiredUsers('20261104'), []);
  await runtime.enforceExpiry();
  assert.equal(applied.length, 1, 'bir kez kapatılan üye tekrar yazılmaz');
});
