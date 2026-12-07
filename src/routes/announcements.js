const express = require('express');
const announcementService = require('../services/announcementService');
const { authRequired, requireRoles } = require('../middleware/auth');
const config = require('../config');

const router = express.Router();

router.use(authRequired);

router.get('/active', async (req, res) => {
  try {
    const announcements = await announcementService.getActiveForUser(req.user);
    return res.json({ announcements });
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
      duration_minutes
    } = req.body || {};

    const announcement = await announcementService.createAnnouncement({
      title,
      message,
      targetAudience: target_audience,
      targetUserIds: target_user_ids,
      style,
      displayMode: display_mode,
      durationMinutes: duration_minutes,
      actor: req.user
    });

    return res.status(201).json({ announcement });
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
