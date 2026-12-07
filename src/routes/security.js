const express = require('express');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const config = require('../config');
const securityService = require('../services/securityService');
const { authRequired, requireRoles } = require('../middleware/auth');
const { getClientIp } = require('../utils/helpers');

const router = express.Router();

const tamperReportLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Muitas requisições.' }
});

// Relatório de anti-engenharia reversa / adulteração vindo do frontend
router.post('/report-tamper', tamperReportLimiter, async (req, res) => {
  try {
    const ip = getClientIp(req);
    const ua = String(req.headers['user-agent'] || '');
    const { reason, details, page } = req.body || {};

    let userId = null;
    let username = null;
    let role = null;

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const payload = jwt.verify(authHeader.slice(7), config.jwt.secret);
        userId = payload.id || null;
        username = payload.username || null;
        role = payload.role || null;
      } catch (_) {}
    }

    // Não gera alerta se for o próprio Owner testando algo
    if (role === config.roles.OWNER) {
      return res.json({ ok: true, ignored: true });
    }

    const cleanReason = String(reason || 'reverse_engineering').slice(0, 80);
    const cleanDetails = String(details || 'Tentativa de inspeção / engenharia reversa / adulteração no navegador').slice(0, 500);

    await securityService.createAlert({
      severity: 'high',
      category: cleanReason,
      title: 'Tentativa de Engenharia Reversa / Adulteração Detectada',
      details: `${cleanDetails}${page ? ` (Página: ${String(page).slice(0, 100)})` : ''}`,
      ipAddress: ip,
      userId,
      username,
      path: '/api/security/report-tamper',
      method: 'POST',
      userAgent: ua
    });

    return res.json({ ok: true });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.use(authRequired);
router.use(requireRoles(config.roles.OWNER, config.roles.ADMIN));

router.get('/alerts', async (req, res) => {
  try {
    const unreadOnly = req.query.unread_only === '1' || req.query.unread_only === 'true';
    const limit = Math.min(parseInt(req.query.limit || '50', 10), 200);
    const offset = parseInt(req.query.offset || '0', 10);
    const data = await securityService.listAlerts({ unreadOnly, limit, offset });
    return res.json(data);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/alerts/ack-all', async (req, res) => {
  try {
    await securityService.ackAllAlerts();
    return res.json({ message: 'Todos os alertas marcados como lidos.' });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/alerts/:id/ack', async (req, res) => {
  try {
    await securityService.ackAlert(parseInt(req.params.id, 10));
    return res.json({ message: 'Alerta marcado como lido.' });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.delete('/alerts/:id', requireRoles(config.roles.OWNER), async (req, res) => {
  try {
    await securityService.deleteAlert(parseInt(req.params.id, 10));
    return res.json({ message: 'Alerta removido.' });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.get('/blocked-ips', async (req, res) => {
  try {
    const ips = await securityService.listBlockedIps();
    return res.json({ blocked_ips: ips });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/block-ip', async (req, res) => {
  try {
    const { ip_address, reason } = req.body || {};
    if (!ip_address) return res.status(400).json({ error: 'IP não informado.' });
    const record = await securityService.blockIp({
      ipAddress: ip_address,
      reason: reason || 'Bloqueado manualmente pelo painel',
      blockedBy: req.user.username
    });
    return res.json({ message: 'IP bloqueado com sucesso.', blocked: record });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.delete('/block-ip/:ip', requireRoles(config.roles.OWNER), async (req, res) => {
  try {
    await securityService.unblockIp(decodeURIComponent(req.params.ip), req.user);
    return res.json({ message: 'IP desbloqueado.' });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

module.exports = router;
