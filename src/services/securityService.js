const db = require('../database/db');
const { nowLocal } = require('../utils/helpers');
const logService = require('./logService');

const recentAlertsMap = new Map();
let blockedIpsCache = new Map();
let lastCacheRefresh = 0;
const CACHE_TTL_MS = 30000;

async function refreshBlockedIpsCache(force = false) {
  const now = Date.now();
  if (!force && now - lastCacheRefresh < CACHE_TTL_MS) {
    return blockedIpsCache;
  }
  try {
    const rows = await db.query('SELECT ip_address, reason, expires_at FROM blocked_ips');
    const nextMap = new Map();
    const nowStr = nowLocal();
    for (const r of rows) {
      if (r.expires_at && r.expires_at < nowStr) {
        continue;
      }
      nextMap.set(String(r.ip_address).trim(), r);
    }
    blockedIpsCache = nextMap;
    lastCacheRefresh = now;
  } catch (_) {
    // Tabela pode ainda estar inicializando
  }
  return blockedIpsCache;
}

async function isIpBlocked(ipAddress) {
  if (!ipAddress || ipAddress === 'unknown') return null;
  const cache = await refreshBlockedIpsCache();
  const hit = cache.get(String(ipAddress).trim());
  if (!hit) return null;
  if (hit.expires_at && hit.expires_at < nowLocal()) {
    cache.delete(String(ipAddress).trim());
    return null;
  }
  return hit;
}

async function blockIp({ ipAddress, reason = 'Atividade suspeita / tentativa de invasão', blockedBy = 'system', expiresAt = null }) {
  const cleanIp = String(ipAddress || '').trim();
  if (!cleanIp || cleanIp === 'unknown' || cleanIp === '::1' || cleanIp === '127.0.0.1') {
    throw new Error('IP inválido para bloqueio.');
  }

  const now = nowLocal();
  if (db.isPg) {
    await db.run(`
      INSERT INTO blocked_ips (ip_address, reason, blocked_by, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (ip_address) DO UPDATE
        SET reason = EXCLUDED.reason,
            blocked_by = EXCLUDED.blocked_by,
            expires_at = EXCLUDED.expires_at,
            created_at = EXCLUDED.created_at
    `, [cleanIp, reason, blockedBy, expiresAt, now]);
  } else {
    await db.run(`
      INSERT INTO blocked_ips (ip_address, reason, blocked_by, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(ip_address) DO UPDATE SET
        reason = excluded.reason,
        blocked_by = excluded.blocked_by,
        expires_at = excluded.expires_at,
        created_at = excluded.created_at
    `, [cleanIp, reason, blockedBy, expiresAt, now]);
  }

  await refreshBlockedIpsCache(true);

  await logService.createLog({
    username: blockedBy,
    action: 'ip_blocked',
    ipAddress: cleanIp,
    details: { reason, expires_at: expiresAt }
  });

  return { ip_address: cleanIp, reason, blocked_by: blockedBy, expires_at: expiresAt };
}

async function unblockIp(ipAddress, actor = null) {
  const cleanIp = String(ipAddress || '').trim();
  await db.run('DELETE FROM blocked_ips WHERE ip_address = ?', [cleanIp]);
  await refreshBlockedIpsCache(true);

  await logService.createLog({
    userId: actor?.id || null,
    username: actor?.username || 'owner',
    action: 'ip_unblocked',
    ipAddress: cleanIp
  });
  return true;
}

async function listBlockedIps() {
  return db.query('SELECT * FROM blocked_ips ORDER BY id DESC LIMIT 200');
}

async function createAlert({
  severity = 'high',
  category = 'tamper',
  title,
  details = '',
  ipAddress = null,
  userId = null,
  username = null,
  path = null,
  method = null,
  userAgent = null
}) {
  const dedupKey = `${ipAddress || 'noip'}|${category}|${path || ''}`;
  const now = Date.now();
  const lastTime = recentAlertsMap.get(dedupKey);
  if (lastTime && now - lastTime < 30000) {
    return null;
  }
  recentAlertsMap.set(dedupKey, now);
  if (recentAlertsMap.size > 500) {
    const oldestKey = recentAlertsMap.keys().next().value;
    recentAlertsMap.delete(oldestKey);
  }

  const safeDetails = typeof details === 'string' ? details.slice(0, 1500) : JSON.stringify(details).slice(0, 1500);
  const safeUa = userAgent ? String(userAgent).slice(0, 400) : null;
  const ackFalse = db.isPg ? false : 0;

  const res = await db.run(`
    INSERT INTO security_alerts (severity, category, title, details, ip_address, user_id, username, path, method, user_agent, acknowledged, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [
    severity,
    category,
    String(title || 'Alerta de Segurança').slice(0, 250),
    safeDetails,
    ipAddress,
    userId,
    username,
    path ? String(path).slice(0, 250) : null,
    method ? String(method).slice(0, 20) : null,
    safeUa,
    ackFalse,
    nowLocal()
  ]);

  await logService.createLog({
    userId,
    username: username || 'sistema_seguranca',
    action: 'security_alert',
    ipAddress,
    details: { severity, category, title, path, details: safeDetails }
  });

  if (process.env.DISCORD_SECURITY_WEBHOOK) {
    try {
      fetch(process.env.DISCORD_SECURITY_WEBHOOK, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: `🚨 **[${severity.toUpperCase()}] ${title}**\nCategoria: \`${category}\` | IP: \`${ipAddress || '—'}\` | Usuário: \`${username || 'Visitante'}\` | Rota: \`${path || '—'}\`\nDetalhes: ${safeDetails.slice(0, 400)}`
        })
      }).catch(() => {});
    } catch (_) {}
  }

  return res.lastInsertRowid;
}

async function listAlerts({ unreadOnly = false, limit = 50, offset = 0 } = {}) {
  const ackFalse = db.isPg ? 'false' : '0';
  const where = unreadOnly ? `WHERE acknowledged = ${ackFalse}` : '';
  const alerts = await db.query(`SELECT * FROM security_alerts ${where} ORDER BY id DESC LIMIT ? OFFSET ?`, [limit, offset]);
  const unreadRow = await db.queryOne(`SELECT COUNT(*) as total FROM security_alerts WHERE acknowledged = ${ackFalse}`);
  return {
    alerts: alerts.map(a => ({
      ...a,
      acknowledged: a.acknowledged === true || a.acknowledged === 1
    })),
    unreadCount: parseInt(unreadRow?.total || unreadRow?.count || 0, 10)
  };
}

async function ackAlert(id) {
  const ackTrue = db.isPg ? true : 1;
  await db.run('UPDATE security_alerts SET acknowledged = ? WHERE id = ?', [ackTrue, id]);
  return true;
}

async function ackAllAlerts() {
  const ackTrue = db.isPg ? true : 1;
  const ackFalse = db.isPg ? false : 0;
  await db.run('UPDATE security_alerts SET acknowledged = ? WHERE acknowledged = ?', [ackTrue, ackFalse]);
  return true;
}

async function deleteAlert(id) {
  await db.run('DELETE FROM security_alerts WHERE id = ?', [id]);
  return true;
}

module.exports = {
  isIpBlocked,
  blockIp,
  unblockIp,
  listBlockedIps,
  createAlert,
  listAlerts,
  ackAlert,
  ackAllAlerts,
  deleteAlert
};
