'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      telegram_id TEXT UNIQUE NOT NULL,
      display_name TEXT,
      role TEXT NOT NULL DEFAULT 'user',
      killed INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      secret TEXT NOT NULL,
      label TEXT,
      revoked INTEGER NOT NULL DEFAULT 0,
      last_seen INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pair_codes (
      code TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      used INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS memory (
      user_id INTEGER NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (user_id, key)
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      request TEXT,
      status TEXT NOT NULL,
      total_inr INTEGER,
      cart_hash TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      user_id INTEGER,
      kind TEXT NOT NULL,
      detail TEXT
    );
    CREATE TABLE IF NOT EXISTS usage (
      day TEXT NOT NULL,
      what TEXT NOT NULL,
      n INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (day, what)
    );
    CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
  `);
  return db;
}

const now = () => Date.now();
const rid = (n = 8) => crypto.randomBytes(n).toString('hex');

function makeStore(db) {
  const q = (sql) => db.prepare(sql);
  return {
    db,
    audit(userId, kind, detail) {
      q('INSERT INTO audit(ts,user_id,kind,detail) VALUES(?,?,?,?)').run(
        now(), userId ?? null, kind, typeof detail === 'string' ? detail : JSON.stringify(detail ?? {}));
    },
    recentAudit(userId, limit = 20) {
      return q('SELECT ts,kind,detail FROM audit WHERE user_id=? ORDER BY id DESC LIMIT ?').all(userId, limit);
    },
    getUserByTelegram(tid) { return q('SELECT * FROM users WHERE telegram_id=?').get(String(tid)); },
    getUser(id) { return q('SELECT * FROM users WHERE id=?').get(id); },
    ownerExists() { return !!q("SELECT 1 FROM users WHERE role='owner'").get(); },
    addUser(tid, name, role = 'user') {
      q('INSERT OR IGNORE INTO users(telegram_id,display_name,role,created_at) VALUES(?,?,?,?)').run(String(tid), name || '', role, now());
      return this.getUserByTelegram(tid);
    },
    setKilled(userId, v) { q('UPDATE users SET killed=? WHERE id=?').run(v ? 1 : 0, userId); },
    createPairCode(userId, ttlSec) {
      const code = String(crypto.randomInt(100000, 1000000));
      q('INSERT INTO pair_codes(code,user_id,expires_at) VALUES(?,?,?)').run(code, userId, now() + ttlSec * 1000);
      return code;
    },
    // returns {deviceId, secret, userId} or null
    redeemPairCode(code, label) {
      const row = q('SELECT * FROM pair_codes WHERE code=? AND used=0').get(String(code));
      if (!row || row.expires_at < now()) return null;
      q('UPDATE pair_codes SET used=1 WHERE code=?').run(String(code));
      const deviceId = 'dev_' + rid(6);
      const secret = rid(32);
      q('INSERT INTO devices(id,user_id,secret,label,created_at) VALUES(?,?,?,?,?)').run(deviceId, row.user_id, secret, label || '', now());
      return { deviceId, secret, userId: row.user_id };
    },
    getDevice(id) { return q('SELECT * FROM devices WHERE id=?').get(id); },
    userDevices(userId) { return q('SELECT * FROM devices WHERE user_id=? AND revoked=0').all(userId); },
    touchDevice(id) { q('UPDATE devices SET last_seen=? WHERE id=?').run(now(), id); },
    revokeDevices(userId) { q('UPDATE devices SET revoked=1 WHERE user_id=?').run(userId); },
    setMemory(userId, key, value) {
      q('INSERT INTO memory(user_id,key,value) VALUES(?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value').run(userId, key, value);
    },
    delMemory(userId, key) { q('DELETE FROM memory WHERE user_id=? AND key=?').run(userId, key); },
    allMemory(userId) { return q('SELECT key,value FROM memory WHERE user_id=? ORDER BY key').all(userId); },
    createOrder(userId, request) {
      const id = 'ord_' + rid(5);
      q('INSERT INTO orders(id,user_id,request,status,created_at,updated_at) VALUES(?,?,?,?,?,?)').run(id, userId, request, 'started', now(), now());
      return id;
    },
    updateOrder(id, fields) {
      const keys = Object.keys(fields);
      q(`UPDATE orders SET ${keys.map((k) => k + '=?').join(',')}, updated_at=? WHERE id=?`).run(...keys.map((k) => fields[k]), now(), id);
    },
    getOrder(id) { return q('SELECT * FROM orders WHERE id=?').get(id); },
    // Rupees committed today (IST) by orders the user approved.
    spentToday(userId, tzOffsetMin = 330) {
      const shifted = new Date(now() + tzOffsetMin * 60000);
      const startUtc = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - tzOffsetMin * 60000;
      const r = q("SELECT COALESCE(SUM(total_inr),0) s FROM orders WHERE user_id=? AND status IN ('approved','payment_opened') AND updated_at>=?").get(userId, startUtc);
      return r.s;
    },
    bumpUsage(what, tzOffsetMin = 330) {
      const day = new Date(now() + tzOffsetMin * 60000).toISOString().slice(0, 10);
      q('INSERT INTO usage(day,what,n) VALUES(?,?,1) ON CONFLICT(day,what) DO UPDATE SET n=n+1').run(day, what);
      return q('SELECT n FROM usage WHERE day=? AND what=?').get(day, what).n;
    },
    kvGet(k) { const r = q('SELECT v FROM kv WHERE k=?').get(k); return r ? r.v : null; },
    kvSet(k, v) { q('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, String(v)); },
  };
}

module.exports = { openDb, makeStore, rid };
