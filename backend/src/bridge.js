'use strict';
// WebSocket bridge to the Android app.
// Device -> server first message: {type:"hello", deviceId, secret}  (or {type:"pair", code, label})
// Server -> device: {type:"command", id, action, args, exp, sig}
// Device -> server: {type:"result", id, ok, data?, error?}  and {type:"log", level, msg}
const { WebSocketServer } = require('ws');
const crypto = require('node:crypto');
const { signCommand } = require('./safety');
const { rid } = require('./db');

function makeBridge(server, store, config) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2 * 1024 * 1024 });
  const online = new Map(); // deviceId -> ws
  const pending = new Map(); // cmdId -> {resolve,reject,timer}
  const listeners = { onPaired: null, onDeviceLog: null };

  const safeEq = (a, b) => {
    const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
  };

  wss.on('connection', (ws) => {
    let deviceId = null;
    const authTimer = setTimeout(() => ws.close(4001, 'auth timeout'), 10000);
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      if (!deviceId) {
        if (m.type === 'pair') {
          const r = store.redeemPairCode(m.code, String(m.label || '').slice(0, 60));
          if (!r) { ws.send(JSON.stringify({ type: 'pair_failed' })); return ws.close(4003, 'bad code'); }
          store.audit(r.userId, 'device_paired', { deviceId: r.deviceId, label: m.label });
          ws.send(JSON.stringify({ type: 'paired', deviceId: r.deviceId, secret: r.secret }));
          if (listeners.onPaired) listeners.onPaired(r.userId, r.deviceId);
          return ws.close(1000, 'paired, reconnect with credentials');
        }
        if (m.type === 'hello') {
          const d = store.getDevice(String(m.deviceId));
          if (!d || d.revoked || !safeEq(d.secret, m.secret)) { ws.send(JSON.stringify({ type: 'auth_failed' })); return ws.close(4003, 'auth'); }
          clearTimeout(authTimer);
          deviceId = d.id;
          const old = online.get(deviceId);
          if (old && old !== ws) old.close(4000, 'replaced');
          online.set(deviceId, ws);
          store.touchDevice(deviceId);
          ws.send(JSON.stringify({ type: 'ready', killed: !!store.getUser(d.user_id).killed }));
          return;
        }
        return;
      }
      store.touchDevice(deviceId);
      if (m.type === 'result' && pending.has(m.id)) {
        const p = pending.get(m.id);
        // result must come from the device the command was sent to
        if (p.deviceId !== deviceId) return;
        clearTimeout(p.timer); pending.delete(m.id);
        return m.ok ? p.resolve(m.data) : p.reject(new Error(m.error || 'device error'));
      }
      if (m.type === 'log') {
        const d = store.getDevice(deviceId);
        store.audit(d.user_id, 'device_log', { deviceId, level: m.level, msg: String(m.msg || '').slice(0, 500) });
        if (listeners.onDeviceLog) listeners.onDeviceLog(d.user_id, m);
      }
    });
    ws.on('close', () => {
      clearTimeout(authTimer);
      if (deviceId && online.get(deviceId) === ws) online.delete(deviceId);
    });
    ws.on('error', () => {});
  });

  // Ping so dead connections (phone asleep, network change) are dropped.
  const hb = setInterval(() => {
    for (const ws of online.values()) { try { ws.ping(); } catch { /* ignore */ } }
  }, 25000);
  hb.unref();

  function sendRaw(deviceId, obj) {
    const ws = online.get(deviceId);
    if (!ws || ws.readyState !== 1) return false;
    ws.send(JSON.stringify(obj));
    return true;
  }

  function execOn(deviceId, action, args = {}, timeoutMs = config.deviceReplyTimeoutMs) {
    const d = store.getDevice(deviceId);
    if (!d || d.revoked) return Promise.reject(new Error('Unknown device'));
    if (store.getUser(d.user_id).killed) return Promise.reject(new Error('Kill switch is on'));
    const cmd = { id: rid(6), action, argsRaw: JSON.stringify(args), exp: Math.floor(Date.now() / 1000) + config.commandTtlSec };
    cmd.sig = signCommand(d.secret, cmd);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(cmd.id); reject(new Error(`Phone did not answer ${action} in time`)); }, timeoutMs);
      pending.set(cmd.id, { resolve, reject, timer, deviceId });
      if (!sendRaw(deviceId, { type: 'command', ...cmd })) {
        clearTimeout(timer); pending.delete(cmd.id);
        reject(new Error('Phone is offline'));
      }
    });
  }

  return {
    execOn,
    isOnline: (id) => online.has(id),
    onlineDeviceFor(userId) { return store.userDevices(userId).find((d) => online.has(d.id)) || null; },
    // Kill switch: tell the phone to stop and drop pending work.
    kill(userId) {
      for (const d of store.userDevices(userId)) {
        sendRaw(d.id, { type: 'kill' });
      }
      for (const [id, p] of pending) {
        if (store.getDevice(p.deviceId)?.user_id === userId) { clearTimeout(p.timer); pending.delete(id); p.reject(new Error('Stopped by kill switch')); }
      }
    },
    disconnectUser(userId) {
      for (const d of store.userDevices(userId)) { const ws = online.get(d.id); if (ws) ws.close(4004, 'revoked'); }
    },
    listeners,
    close() { clearInterval(hb); wss.close(); },
  };
}

module.exports = { makeBridge };
