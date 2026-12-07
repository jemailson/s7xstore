const db = require('../database/db');
const { nowLocal } = require('../utils/helpers');
const logService = require('./logService');

const VALID_AUDIENCES = new Set(['all', 'reseller', 'member', 'reseller_and_member', 'admin', 'selected']);
const VALID_STYLES = new Set(['info', 'success', 'warning', 'danger']);
const VALID_MODES = new Set(['banner', 'modal', 'both']);

function addMinutesLocal(minutes) {
  const d = new Date(Date.now() + minutes * 60 * 1000);
  return nowLocal(d);
}

async function createAnnouncement({
  title,
  message,
  targetAudience = 'all',
  targetUserIds = [],
  style = 'info',
  displayMode = 'both',
  durationMinutes = null,
  actor
}) {
  const cleanTitle = String(title || '').trim();
  const cleanMessage = String(message || '').trim();
  if (!cleanTitle) throw new Error('Título da mensagem é obrigatório.');
  if (!cleanMessage) throw new Error('Conteúdo da mensagem é obrigatório.');

  const audience = VALID_AUDIENCES.has(targetAudience) ? targetAudience : 'all';
  const cleanStyle = VALID_STYLES.has(style) ? style : 'info';
  const cleanMode = VALID_MODES.has(displayMode) ? displayMode : 'both';

  let cleanIds = null;
  if (audience === 'selected') {
    const parsedIds = Array.isArray(targetUserIds)
      ? targetUserIds.map(id => parseInt(id, 10)).filter(id => !isNaN(id) && id > 0)
      : [];
    if (parsedIds.length === 0) {
      throw new Error('Selecione pelo menos 1 usuário para envio direcionado.');
    }
    cleanIds = JSON.stringify(Array.from(new Set(parsedIds)));
  }

  let mins = null;
  let expiresAt = null;
  if (durationMinutes !== null && durationMinutes !== '' && durationMinutes !== undefined) {
    const parsed = parseInt(durationMinutes, 10);
    if (!isNaN(parsed) && parsed > 0) {
      mins = Math.min(parsed, 525600); // máx 1 ano
      expiresAt = addMinutesLocal(mins);
    }
  }

  const now = nowLocal();
  const activeVal = db.isPg ? true : 1;

  const res = await db.run(`
    INSERT INTO announcements (
      title, message, target_audience, target_user_ids, style, display_mode,
      duration_minutes, expires_at, active, created_by, created_by_name, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [
    cleanTitle,
    cleanMessage,
    audience,
    cleanIds,
    cleanStyle,
    cleanMode,
    mins,
    expiresAt,
    activeVal,
    actor?.id || null,
    actor?.username || 'admin',
    now
  ]);

  await logService.createLog({
    userId: actor?.id,
    username: actor?.username,
    action: 'announcement_created',
    details: {
      id: res.lastInsertRowid,
      title: cleanTitle,
      target_audience: audience,
      duration_minutes: mins,
      expires_at: expiresAt
    }
  });

  return db.queryOne('SELECT * FROM announcements WHERE id = ?', [res.lastInsertRowid]);
}

function doesUserMatchAnnouncement(user, row) {
  if (!user || !row) return false;
  const audience = row.target_audience || 'all';
  if (audience === 'all') return true;
  if (audience === 'reseller') return user.role === 'reseller';
  if (audience === 'member') return user.role === 'member';
  if (audience === 'admin') return user.role === 'admin' || user.role === 'owner';
  if (audience === 'reseller_and_member') return user.role === 'reseller' || user.role === 'member';
  if (audience === 'selected') {
    try {
      const ids = JSON.parse(row.target_user_ids || '[]');
      return Array.isArray(ids) && ids.includes(user.id);
    } catch {
      return false;
    }
  }
  return false;
}

async function getActiveForUser(user) {
  const now = nowLocal();
  const activeTrue = db.isPg ? 'true' : '1';
  const rows = await db.query(`
    SELECT * FROM announcements
    WHERE active = ${activeTrue}
      AND (expires_at IS NULL OR expires_at > ?)
    ORDER BY id DESC
    LIMIT 50
  `, [now]);

  return rows.filter(r => doesUserMatchAnnouncement(user, r)).map(r => ({
    ...r,
    active: r.active === true || r.active === 1
  }));
}

async function listAllAnnouncements() {
  const now = nowLocal();
  const rows = await db.query('SELECT * FROM announcements ORDER BY id DESC LIMIT 200');
  return rows.map(r => {
    const isActiveFlag = r.active === true || r.active === 1;
    const isExpired = Boolean(r.expires_at && r.expires_at <= now);
    let targetIds = [];
    if (r.target_user_ids) {
      try {
        targetIds = JSON.parse(r.target_user_ids);
      } catch {}
    }
    return {
      ...r,
      active: isActiveFlag,
      is_expired: isExpired,
      is_live: isActiveFlag && !isExpired,
      target_user_ids_list: targetIds
    };
  });
}

async function cancelAnnouncement(id, actor) {
  const row = await db.queryOne('SELECT * FROM announcements WHERE id = ?', [id]);
  if (!row) throw new Error('Mensagem não encontrada.');
  const activeFalse = db.isPg ? false : 0;
  await db.run('UPDATE announcements SET active = ? WHERE id = ?', [activeFalse, id]);

  await logService.createLog({
    userId: actor?.id,
    username: actor?.username,
    action: 'announcement_cancelled',
    details: { id, title: row.title }
  });
  return true;
}

async function deleteAnnouncement(id, actor) {
  const row = await db.queryOne('SELECT * FROM announcements WHERE id = ?', [id]);
  if (!row) throw new Error('Mensagem não encontrada.');
  await db.run('DELETE FROM announcements WHERE id = ?', [id]);

  await logService.createLog({
    userId: actor?.id,
    username: actor?.username,
    action: 'announcement_deleted',
    details: { id, title: row.title }
  });
  return true;
}

module.exports = {
  createAnnouncement,
  getActiveForUser,
  listAllAnnouncements,
  cancelAnnouncement,
  deleteAnnouncement
};
