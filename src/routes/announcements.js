const express = require('express');
const rateLimit = require('express-rate-limit');
const announcementService = require('../services/announcementService');
const { authRequired, requireRoles } = require('../middleware/auth');
const config = require('../config');

const router = express.Router();

const replyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Muitas respostas enviadas em sequência. Aguarde um momento.' }
});

router.use(authRequired);

router.get('/active', async (req, res) => {
  try {
    const announcements = await announcementService.getActiveForUser(req.user);
    return res.json({ announcements });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/:id/reply', replyLimiter, async (req, res) => {
  try {
    const reply = await announcementService.submitReply({
      announcementId: parseInt(req.params.id, 10),
      replyText: req.body?.reply_text,
      user: req.user
    });
    return res.status(201).json({ reply, message: 'Resposta enviada com sucesso!' });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.get('/', requireRoles(config.roles.OWNER, config.roles.ADMIN), async (req, res) => {
  try {
    const announcements = await announcementService.listAllAnnouncements();
    return res.json({ announcements });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/', requireRoles(config.roles.OWNER, config.roles.ADMIN), async (req, res) => {
  try {
    const {
      title,
      message,
      target_audience,
      target_user_ids,
      style,
      display_mode,
      allow_replies,
      duration_minutes
    } = req.body || {};

    const announcement = await announcementService.createAnnouncement({
      title,
      message,
      targetAudience: target_audience,
      targetUserIds: target_user_ids,
      style,
      displayMode: display_mode,
      allowReplies: Boolean(allow_replies),
      durationMinutes: duration_minutes,
      actor: req.user
    });

    return res.status(201).json({ announcement });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.patch('/:id/replies-toggle', requireRoles(config.roles.OWNER, config.roles.ADMIN), async (req, res) => {
  try {
    await announcementService.toggleReplies(parseInt(req.params.id, 10), Boolean(req.body?.allow_replies), req.user);
    return res.json({ message: 'Configuração de respostas atualizada.' });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.get('/:id/replies', requireRoles(config.roles.OWNER, config.roles.ADMIN), async (req, res) => {
  try {
    const replies = await announcementService.listReplies(parseInt(req.params.id, 10));
    return res.json({ replies });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.delete('/replies/:replyId', requireRoles(config.roles.OWNER, config.roles.ADMIN), async (req, res) => {
  try {
    await announcementService.deleteReply(parseInt(req.params.replyId, 10));
    return res.json({ message: 'Resposta removida.' });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.post('/:id/cancel', requireRoles(config.roles.OWNER, config.roles.ADMIN), async (req, res) => {
  try {
    await announcementService.cancelAnnouncement(parseInt(req.params.id, 10), req.user);
    return res.json({ message: 'Mensagem retirada do ar com sucesso.' });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

router.delete('/:id', requireRoles(config.roles.OWNER, config.roles.ADMIN), async (req, res) => {
  try {
    await announcementService.deleteAnnouncement(parseInt(req.params.id, 10), req.user);
    return res.json({ message: 'Mensagem excluída com sucesso.' });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

module.exports = router;
