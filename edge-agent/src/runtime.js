'use strict';

/**
 * Agent çalışma döngüsü.
 *
 *  - Her `pollIntervalMs`'de (yerel ağ, ücretsiz): cihaz logları okunup yerel
 *    kuyruğa alınır.
 *  - MainApi'den iş + cihaz listesi, sunucunun `pollAfterMs` önerisiyle alınır
 *    (boştayken 30 sn, iş geldikçe hemen tekrar).
 *  - Yeni geçiş olunca `eventFlushDelayMs` (varsayılan 5 sn) toplanıp tek pakette gönderilir;
 *    olay yoksa MainApi'ye istek atılmaz.
 *  - Her `heartbeatIntervalMs`'de: cihaz erişilebilirliği MainApi'ye bildirilir.
 *
 * MainApi'ye ulaşılamazsa son bilinen cihaz listesiyle log okumaya devam edilir;
 * olaylar SQLite kuyruğunda bekler.
 */

const { createAdapter } = require('./adapters');
const { istanbulDay } = require('./time');
const { asDeviceError } = require('./adapters/errors');

/** MainApi her olayı ayrı yazar; büyük paket 15 sn zaman aşımına düşüp kuyruğu kilitliyordu. */
const EVENT_BATCH_SIZE = 25;
/** Arayüzde gösterilen son geçiş sayısı. */
const RECENT_PASSES = 200;
/** Sunucu önerisinin sınırları; öneri yoksa (eski MainApi) her turda sorulur. */
const MIN_WORK_POLL_MS = 2000;
const MAX_WORK_POLL_MS = 60000;
/**
 * MainApi'ye ulaşılamazsa (ağ hatası, 503 / kota dolu) iş sorgusu üssel aralıkla tekrarlanır:
 * her başarısız deneme MainApi'de okuma harcar, 10 sn'de bir sormak kesintiyi uzatır.
 * İlk başarılı yanıt aralığı sıfırlar. Yerel cihaz okuma ve kuyruk bundan etkilenmez.
 */
const WORK_RETRY_MS = [30000, 60000, 120000, 300000];

class AgentRuntime {
  constructor({
    client,
    store,
    credentials = {},
    logger = console,
    agentVersion,
    adapterFactory = createAdapter,
    flushOnTick = true,
    eventFlushDelayMs = 5000,
    now = () => Date.now(),
    onRevoked = null,
  }) {
    this.client = client;
    this.store = store;
    this.credentials = credentials;
    this.log = logger;
    this.agentVersion = agentVersion;
    this.adapterFactory = adapterFactory;
    this.flushOnTick = flushOnTick;
    this.pendingImmediateFlush = false;
    this.eventFlushDelayMs = eventFlushDelayMs;
    this.now = now;
    this.flushDueAt = null;
    this.nextWorkAt = 0;
    this.workFailures = 0;
    this.onRevoked = onRevoked;
    this.devices = new Map(); // gateId → { config, adapter, reachable, lastError, lastEventAt, deviceTime, lock }
    this.stopped = false;
    this.revoked = false;
    this.recentPasses = [];
    this.lastWorkAt = null;
    this.lastWorkError = null;
    this.lastFlushAt = null;
    this.setDevices(store.loadDevices());
  }

  setDevices(configs) {
    const next = new Map();
    for (const config of configs) {
      const prev = this.devices.get(config.gateId);
      const unchanged =
        prev &&
        prev.config.protocol === config.protocol &&
        prev.config.host === config.host &&
        prev.config.port === config.port;
      if (unchanged) {
        prev.config = config;
        next.set(config.gateId, prev);
        continue;
      }
      prev?.adapter.close();
      next.set(config.gateId, {
        config,
        adapter: this.adapterFactory(config, this.credentials[config.host]),
        reachable: false,
        lastError: null,
        lastEventAt: null,
        deviceTime: null,
        lock: Promise.resolve(),
      });
    }
    for (const [gateId, device] of this.devices) {
      if (!next.has(gateId)) device.adapter.close();
    }
    this.devices = next;
  }

  /** Arayüzden ayar değişince: tüm cihaz bağlantıları yeni ayarlarla yeniden kurulur. */
  updateCredentials(credentials) {
    this.credentials = credentials ?? {};
    for (const device of this.devices.values()) device.adapter.close();
    this.devices = new Map();
    this.setDevices(this.store.loadDevices());
  }

  /** Arayüz için anlık durum. */
  snapshot() {
    return {
      revoked: this.revoked,
      queueDepth: this.store.queueDepth(),
      lastWorkAt: this.lastWorkAt,
      lastWorkError: this.lastWorkError,
      lastFlushAt: this.lastFlushAt,
      devices: [...this.devices.values()].map((device) => ({
        gateId: device.config.gateId,
        name: device.config.name,
        protocol: device.config.protocol,
        host: device.config.host,
        port: device.config.port ?? null,
        direction: device.config.direction ?? null,
        capabilities: device.config.capabilities ?? {},
        reachable: device.reachable,
        lastError: device.lastError,
        lastEventAt: device.lastEventAt,
        deviceTime: device.deviceTime,
        hasCredentials: Boolean(this.credentials[device.config.host]),
      })),
      recentPasses: this.recentPasses.slice(-50).reverse(),
    };
  }

  /** Aynı cihaza eşzamanlı istek gitmesin diye cihaz başına sıralı çalıştırır. */
  withDevice(device, fn) {
    const run = device.lock.then(fn, fn);
    device.lock = run.catch(() => undefined);
    return run;
  }

  async tick() {
    if (this.revoked) return;
    let items = [];
    if (this.now() >= this.nextWorkAt) {
      try {
        const work = await this.client.getWork();
        this.setDevices(work.devices ?? []);
        this.store.saveDevices(work.devices ?? []);
        items = work.items ?? [];
        this.lastWorkAt = new Date(this.now()).toISOString();
        this.lastWorkError = null;
        this.workFailures = 0;
        this.nextWorkAt = this.now() + workPollDelay(work.pollAfterMs);
      } catch (err) {
        if (this.handleAuthError(err)) return;
        this.lastWorkError = err.message;
        const delay = workRetryDelay(this.workFailures);
        this.workFailures += 1;
        this.log.warn(`⚠️ MainApi'ye ulaşılamadı (iş alınamadı, ${delay / 1000} sn sonra tekrar): ${err.message}`);
        this.nextWorkAt = this.now() + delay;
      }
    }

    await Promise.all([...this.devices.values()].map((device) => this.pollDevice(device, items)));
    const flushDue = this.flushDueAt !== null && this.now() >= this.flushDueAt;
    if (this.flushOnTick || this.pendingImmediateFlush || flushDue || this.store.queueDepth() >= EVENT_BATCH_SIZE) {
      this.pendingImmediateFlush = false;
      await this.flushEvents();
    }
  }

  async pollDevice(device, allItems) {
    const items = allItems.filter((item) => item.gateId === device.config.gateId);
    await this.withDevice(device, async () => {
      for (const item of items) await this.applyItem(device, item);
      if (device.config.capabilities?.events) await this.readEvents(device);
    });
  }

  async applyItem(device, item) {
    const label = `${item.name || item.userId} (${device.config.name}, v${item.version})`;
    let ack;
    try {
      const { verified, detail } = await device.adapter.applyUser(item);
      this.markReachable(device);
      ack = verified
        ? { version: item.version, result: 'applied', verified: true }
        : {
            version: item.version,
            result: 'error',
            verified: false,
            error: `Cihazdan geri okuma doğrulanamadı${detail ? ` (${detail})` : ''}.`.slice(0, 500),
          };
    } catch (raw) {
      const err = asDeviceError(raw);
      if (err.transient) {
        // Onaylanmaz: MainApi kiralaması dolunca öğe yeniden teslim edilir.
        this.markUnreachable(device, err);
        this.log.warn(`⏳ Cihaza ulaşılamadı, tekrar denenecek (${label}): ${err.message}`);
        return;
      }
      this.markReachable(device);
      ack = { version: item.version, result: 'error', verified: false, error: err.message.slice(0, 500) };
    }

    try {
      await this.client.ack(item.id, ack);
    } catch (err) {
      if (this.handleAuthError(err)) return;
      // Cihaz işlemi idempotent; kiralama dolunca öğe tekrar gelir ve yeniden onaylanır.
      this.log.warn(`⚠️ Onay gönderilemedi (${label}): ${err.message}`);
      return;
    }
    if (ack.result === 'applied') {
      if (device.adapter.localExpiry) this.rememberValidity(device, item);
      this.log.info(`✅ ${item.enabled ? 'Yetki güncellendi' : 'Yetki kaldırıldı'}: ${label}`);
    } else {
      this.log.error(`❌ Cihaz işlemi başarısız (${label}): ${ack.error}`);
    }
  }

  async readEvents(device) {
    const gateId = device.config.gateId;
    try {
      const cursor = this.store.getCursor(gateId);
      const { events, cursor: nextCursor, deviceTime } = await device.adapter.readEvents(cursor);
      this.markReachable(device);
      if (deviceTime) device.deviceTime = deviceTime;
      const added = this.store.enqueueEvents(gateId, events, nextCursor);
      if (events.length > 0) device.lastEventAt = events[events.length - 1].time;
      if (added > 0) {
        this.log.info(`📥 ${device.config.name}: ${added} yeni geçiş kaydı kuyruğa alındı.`);
        this.rememberPasses(device, events.slice(-Math.min(added, RECENT_PASSES)));
        if (this.flushDueAt === null) this.flushDueAt = this.now() + this.eventFlushDelayMs;
        // Cihaz ayrı kart numarası bildirdiyse ilgili olayı hemen gönder.
        const unassignedCard = events.find((e) => e.card && (!e.userId || e.userId === '0'));
        if (unassignedCard) {
          this.log.info(`⚡ ${device.config.name}: Tanımsız kart okutuldu (${unassignedCard.card}), hemen gönderiliyor.`);
          this.pendingImmediateFlush = true;
        }
      }
    } catch (raw) {
      const err = asDeviceError(raw);
      this.markUnreachable(device, err);
      this.log.warn(`⚠️ ${device.config.name} logları okunamadı: ${err.message}`);
    }
  }

  rememberValidity(device, item) {
    const validEnd = item.validEnd ? String(item.validEnd).replace(/\D/g, '').slice(0, 8) : null;
    this.store.setValidity(device.config.gateId, item.userId, { name: item.name ?? null, validEnd, enabled: Boolean(item.enabled) });
    if (item.replacesUserId && item.replacesUserId !== item.userId) {
      this.store.setValidity(device.config.gateId, item.replacesUserId, { validEnd: null, enabled: false });
    }
  }

  /**
   * Bitiş gününü tutamayan cihazlarda (ZK) süresi dolan üyeleri cihazda pasif yapar.
   * Bitiş günü "o günün sonuna kadar" geçerlidir: 20261103 bitişli üye 4 Kasım 00:00'da kapanır.
   */
  async enforceExpiry() {
    if (this.revoked) return;
    const today = istanbulDay(new Date(this.now()));
    for (const row of this.store.expiredUsers(today)) {
      const device = this.devices.get(row.gateId);
      if (!device || !device.adapter.localExpiry) continue;
      await this.withDevice(device, async () => {
        try {
          const { verified, detail } = await device.adapter.applyUser({ userId: row.userId, enabled: false });
          if (!verified) throw new Error(detail || 'geri okuma doğrulanamadı');
          this.markReachable(device);
          this.store.setValidity(row.gateId, row.userId, { name: row.name, validEnd: row.validEnd, enabled: false });
          this.log.info(`⌛ Üyelik süresi doldu, cihazda kapatıldı: ${row.name || row.userId} (${device.config.name}, bitiş ${row.validEnd})`);
        } catch (err) {
          this.log.warn(`⚠️ Süresi dolan üye kapatılamadı, tekrar denenecek (${row.userId}, ${device.config.name}): ${err.message}`);
        }
      });
    }
  }

  /** Arayüzden elle işlem: cihazdaki kullanıcıyı oku / yaz / pasif yap / sil / listele. */
  async manualUser(gateId, op, payload = {}) {
    const device = this.devices.get(gateId);
    if (!device) throw Object.assign(new Error('Cihaz bulunamadı.'), { status: 404 });
    const adapter = device.adapter;
    const need = (fn) => {
      if (typeof adapter[fn] !== 'function') throw Object.assign(new Error('Bu cihaz türü bu işlemi desteklemiyor.'), { status: 400 });
    };
    return this.withDevice(device, async () => {
      if (op === 'get') {
        need('getUser');
        const user = await adapter.getUser(payload.userId);
        const local = this.store.validityFor(gateId).find((row) => row.userId === String(payload.userId)) ?? null;
        return { user, validity: local };
      }
      if (op === 'tracked') return { validity: this.store.validityFor(gateId) };
      if (op === 'access') {
        need('accessInfo');
        return adapter.accessInfo();
      }
      if (op === 'list') {
        need('listUsers');
        return { users: await adapter.listUsers(), validity: this.store.validityFor(gateId) };
      }
      if (op === 'delete') {
        need('deleteUser');
        const result = await adapter.deleteUser(payload.userId);
        if (adapter.localExpiry) this.store.setValidity(gateId, payload.userId, { validEnd: null, enabled: false });
        this.log.info(`🗑️ Elle silindi: ${payload.userId} (${device.config.name})`);
        return result;
      }
      if (op === 'set') {
        const userId = String(payload.userId ?? '').trim();
        if (!/^\d{1,9}$/.test(userId)) throw Object.assign(new Error('Üye numarası 1-9 haneli sayı olmalı.'), { status: 400 });
        const validEnd = payload.validEnd ? String(payload.validEnd).replace(/\D/g, '').slice(0, 8) : null;
        if (validEnd && !/^\d{8}$/.test(validEnd)) throw Object.assign(new Error('Bitiş günü YYYY-AA-GG olmalı.'), { status: 400 });
        const today = istanbulDay(new Date(this.now()));
        const enabled = payload.enabled !== false && (!validEnd || validEnd >= today);
        const item = { userId, name: payload.name ?? null, card: payload.card || null, validEnd, enabled };
        const result = await adapter.applyUser(item);
        if (result.verified) {
          if (adapter.localExpiry) this.rememberValidity(device, item);
          this.log.info(`✍️ Elle ${enabled ? 'yazıldı' : 'pasif yapıldı'}: ${item.name || userId} (${device.config.name}${validEnd ? `, bitiş ${validEnd}` : ''})`);
        } else {
          this.log.warn(`⚠️ Elle yazma doğrulanamadı (${userId}, ${device.config.name}): ${result.detail ?? ''}`);
        }
        return { ...result, enabled };
      }
      throw Object.assign(new Error('Bilinmeyen işlem.'), { status: 400 });
    });
  }

  rememberPasses(device, events) {
    const many = events.length > 20;
    for (const event of events) {
      const pass = {
        gateName: device.config.name,
        userId: event.userId,
        card: event.card,
        direction: event.direction,
        result: event.result,
        time: event.time,
      };
      this.recentPasses.push(pass);
      if (!many && typeof this.log.event === 'function') {
        const who = [event.userId ? `üye ${event.userId}` : 'üye ?', event.card ? `kart ${event.card}` : null].filter(Boolean).join(' | ');
        this.log.event('pass', `🪪 ${device.config.name}: ${who} | ${event.direction ?? '-'} | ${event.time}`, { gateId: device.config.gateId, pass });
      }
    }
    if (this.recentPasses.length > RECENT_PASSES) this.recentPasses.splice(0, this.recentPasses.length - RECENT_PASSES);
  }

  /** Aynı anda tek gönderim: iki zamanlayıcı aynı paketi iki kez göndermesin. */
  flushEvents() {
    this.flushing ??= this.flushQueue().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  async flushQueue() {
    for (;;) {
      const batch = this.store.peekEvents(EVENT_BATCH_SIZE);
      if (batch.length === 0) {
        this.flushDueAt = null;
        return;
      }
      try {
        const result = await this.client.sendEvents(batch.map((row) => row.event));
        const accepted = Number(result?.accepted ?? 0);
        const duplicates = Number(result?.duplicates ?? 0);
        if (accepted > 0 || duplicates > 0) {
          this.log.info(
            `📤 MainApi: ${accepted} geçiş kaydı gönderildi${duplicates > 0 ? `, ${duplicates} kayıt zaten vardı` : ''}.`,
          );
        }
        // Reddedilenler de silinir: sunucu kalıcı olarak kabul etmiyor (ör. cihaz agent'tan alındı).
        for (const rejected of result?.rejected ?? []) {
          this.log.warn(`⚠️ Olay reddedildi (${rejected.eventId}): ${rejected.reason}`);
        }
        this.store.deleteEvents(batch.map((row) => row.rowId));
        this.lastFlushAt = new Date(this.now()).toISOString();
      } catch (err) {
        if (this.handleAuthError(err)) return;
        this.log.warn(`⚠️ Olaylar gönderilemedi, kuyrukta bekliyor (${this.store.queueDepth()}): ${err.message}`);
        // Hemen her turda tekrar denenmez; bir sonraki deneme gecikmeyle ya da periyodik gönderimle.
        this.flushDueAt = this.now() + Math.max(this.eventFlushDelayMs, 60000);
        return;
      }
      if (batch.length < EVENT_BATCH_SIZE) {
        this.flushDueAt = null;
        return;
      }
    }
  }

  async heartbeat() {
    if (this.revoked) return;
    const devices = [...this.devices.values()];
    // Olay okumayan cihazlar (ör. yalnızca kullanıcı senkronu) için erişilebilirliği ping ile ölç.
    await Promise.all(
      devices
        .filter((device) => !device.config.capabilities?.events)
        .map((device) =>
          this.withDevice(device, async () => {
            try {
              const { deviceTime } = (await device.adapter.ping()) ?? {};
              this.markReachable(device);
              if (deviceTime) device.deviceTime = deviceTime;
            } catch (raw) {
              this.markUnreachable(device, asDeviceError(raw));
            }
          }),
        ),
    );
    try {
      await this.client.heartbeat({
        agentVersion: this.agentVersion,
        queueDepth: this.store.queueDepth(),
        devices: devices.map((device) => ({
          gateId: device.config.gateId,
          reachable: device.reachable,
          lastError: device.lastError,
          lastEventAt: device.lastEventAt,
          deviceTime: device.deviceTime,
        })),
      });
    } catch (err) {
      if (this.handleAuthError(err)) return;
      this.log.warn(`⚠️ Heartbeat gönderilemedi: ${err.message}`);
    }
  }

  markReachable(device) {
    if (!device.reachable) {
      this.log.info(`🔌 ${device.config.name}: cihaz bağlantısı kuruldu.`);
    }
    device.reachable = true;
    device.lastError = null;
  }

  markUnreachable(device, err) {
    device.reachable = false;
    device.lastError = err.message.slice(0, 300);
  }

  handleAuthError(err) {
    if (!err?.isAuthError) return false;
    if (!this.revoked) {
      this.revoked = true;
      this.log.error('⛔ MainApi bu agent kimliğini kabul etmiyor (iptal edilmiş ya da başka bir kopya yeniden eşleştirilmiş olabilir).');
      if (this.onRevoked) {
        // Cihaz logları kuyrukta beklemeye devam eder; yeni kimlikle gönderilir.
        Promise.resolve()
          .then(() => this.onRevoked())
          .catch((error) => this.log.error(`❌ Yeniden eşleştirme başarısız: ${error.message}`));
      } else {
        this.log.error('Admin panelinden yeni eşleştirme kodu alıp `npm run enroll -- KOD` ile yeniden eşleştirin.');
      }
    }
    return true;
  }

  /** Yeni kimlikle çalışmaya devam eder (yeniden eşleştirme sonrası). */
  resume(client) {
    this.client = client;
    this.revoked = false;
    this.nextWorkAt = 0;
    this.workFailures = 0;
    this.pendingImmediateFlush = this.store.queueDepth() > 0;
  }

  stop() {
    this.stopped = true;
    for (const device of this.devices.values()) device.adapter.close();
  }
}

/** 0. hata → 30 sn, 1. → 60 sn, 2. → 120 sn, sonrası 300 sn. */
function workRetryDelay(failures) {
  return WORK_RETRY_MS[Math.min(failures, WORK_RETRY_MS.length - 1)];
}

function workPollDelay(pollAfterMs) {
  const ms = Number(pollAfterMs);
  if (!Number.isFinite(ms) || pollAfterMs == null) return 0;
  if (ms <= 0) return 0;
  return Math.min(MAX_WORK_POLL_MS, Math.max(MIN_WORK_POLL_MS, ms));
}

module.exports = { AgentRuntime, workRetryDelay };
