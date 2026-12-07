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
  allowReplies = false,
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
  const allowRepliesVal = db.isPg ? Boolean(allowReplies) : (allowReplies ? 1 : 0);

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
      mins = Math.min(parsed, 525600);
      expiresAt = addMinutesLocal(mins);
    }
  }

  const now = nowLocal();
  const activeVal = db.isPg ? true : 1;

  const res = await db.run(`
    INSERT INTO announcements (
      title, message, target_audience, target_user_ids, style, display_mode,
      allow_replies, duration_minutes, expires_at, active, created_by, created_by_name, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [
    cleanTitle,
    cleanMessage,
    audience,
    cleanIds,
    cleanStyle,
    cleanMode,
    allowRepliesVal,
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
      allow_replies: Boolean(allowReplies),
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

  const matching = rows.filter(r => doesUserMatchAnnouncement(user, r));
  if (matching.length === 0) return [];

  const myReplies = await db.query(
    'SELECT announcement_id, reply_text, created_at FROM announcement_replies WHERE user_id = ? ORDER BY id DESC',
    [user.id]
  );
  const repliedMap = new Map();
  for (const rep of myReplies) {
    if (!repliedMap.has(rep.announcement_id)) {
      repliedMap.set(rep.announcement_id, rep);
    }
  }

  return matching.map(r => {
    const myReply = repliedMap.get(r.id) || null;
    return {
      ...r,
      active: r.active === true || r.active === 1,
      allow_replies: r.allow_replies === true || r.allow_replies === 1,
      my_reply: myReply
    };
  });
}

async function listAllAnnouncements() {
  const now = nowLocal();
  const rows = await db.query('SELECT * FROM announcements ORDER BY id DESC LIMIT 200');
  const countRows = await db.query(
    'SELECT announcement_id, COUNT(*) as total FROM announcement_replies GROUP BY announcement_id'
  );
  const countMap = new Map();
  for (const c of countRows) {
    countMap.set(c.announcement_id, parseInt(c.total || c.count || 0, 10));
  }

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
      allow_replies: r.allow_replies === true || r.allow_replies === 1,
      reply_count: countMap.get(r.id) || 0,
      is_expired: isExpired,
      is_live: isActiveFlag && !isExpired,
      target_user_ids_list: targetIds
    };
  });
}

async function toggleReplies(id, allowReplies, actor) {
  const row = await db.queryOne('SELECT * FROM announcements WHERE id = ?', [id]);
  if (!row) throw new Error('Mensagem não encontrada.');
  const val = db.isPg ? Boolean(allowReplies) : (allowReplies ? 1 : 0);
  await db.run('UPDATE announcements SET allow_replies = ? WHERE id = ?', [val, id]);

  await logService.createLog({
    userId: actor?.id,
    username: actor?.username,
    action: 'announcement_replies_toggled',
    details: { id, allow_replies: Boolean(allowReplies) }
  });
  return true;
}

async function submitReply({ announcementId, replyText, user }) {
  const cleanReply = String(replyText || '').trim();
  if (!cleanReply) throw new Error('Digite sua resposta antes de enviar.');
  if (cleanReply.length > 1500) throw new Error('Resposta muito longa (máximo 1500 caracteres).');

  const row = await db.queryOne('SELECT * FROM announcements WHERE id = ?', [announcementId]);
  if (!row) throw new Error('Mensagem não encontrada.');

  const isActive = row.active === true || row.active === 1;
  const now = nowLocal();
  if (!isActive || (row.expires_at && row.expires_at <= now)) {
    throw new Error('Esta mensagem já expirou ou foi encerrada.');
  }

  const repliesAllowed = row.allow_replies === true || row.allow_replies === 1;
  if (!repliesAllowed) {
    throw new Error('Respostas não estão habilitadas para esta mensagem.');
  }

  if (!doesUserMatchAnnouncement(user, row)) {
    throw new Error('Sem permissão para responder esta mensagem.');
  }

  const res = await db.run(`
    INSERT INTO announcement_replies (announcement_id, user_id, username, user_role, reply_text, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `, [announcementId, user.id, user.username, user.role, cleanReply, now]);

  await logService.createLog({
    userId: user.id,
    username: user.username,
    action: 'announcement_replied',
    details: { announcement_id: announcementId, title: row.title }
  });

  return db.queryOne('SELECT * FROM announcement_replies WHERE id = ?', [res.lastInsertRowid]);
}

async function listReplies(announcementId) {
  return db.query(
    'SELECT * FROM announcement_replies WHERE announcement_id = ? ORDER BY id DESC LIMIT 500',
    [announcementId]
  );
}

async function deleteReply(replyId) {
  await db.run('DELETE FROM announcement_replies WHERE id = ?', [replyId]);
  return true;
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
  toggleReplies,
  submitReply,
  listReplies,
  deleteReply,
  cancelAnnouncement,
  deleteAnnouncement
};
