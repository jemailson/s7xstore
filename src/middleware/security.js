const jwt = require('jsonwebtoken');
const config = require('../config');
const securityService = require('../services/securityService');
const { getClientIp } = require('../utils/helpers');

const SKIP_INSPECT_FIELDS = new Set([
  'password',
  'password_hash',
  'turnstileToken',
  'token',
  'qr_code',
  'qr_code_base64'
]);

const URL_FIELDS = new Set([
  'avatar_url',
  'download_url',
  'public_url',
  'tutorial_url',
  'mt_manager_url',
  'channel_url',
  'direct_link',
  'tutorial_link',
  'mt_manager_link',
  'channel_link'
]);

const SCANNER_UA_REGEX = /\b(sqlmap|nikto|hydra|nmap|masscan|dirbuster|gobuster|ffuf|wfuzz|nuclei|acunetix|netsparker|nessus|openvas|zgrab|havij|commix)\b/i;

const PROBE_PATH_REGEX = /\/(\.env|\.git|\.htaccess|\.htpasswd|\.svn|\.DS_Store|wp-login\.php|wp-admin|wp-content|xmlrpc\.php|phpmyadmin|pma|adminer|phpinfo|cgi-bin|actuator|server-status|boaform|HNAP1)|\.(sql|bak|old|swp|tar\.gz|tgz)$/i;

const SQLI_REGEX = /(\bUNION\s+(ALL\s+)?SELECT\b|\bSELECT\s+.+\s+FROM\s+(users|keys|key_reservoir|pg_catalog|information_schema)\b|;\s*(DROP|DELETE|TRUNCATE|ALTER|EXEC|EXECUTE)\s+|(\bOR|\bAND)\s+['"]?\d+['"]?\s*=\s*['"]?\d+['"]?\s*(--|#|\/\*)|SLEEP\s*\(\s*\d+|PG_SLEEP\s*\(\s*\d+|WAITFOR\s+DELAY\b|BENCHMARK\s*\(|XP_CMDSHELL\b)/i;

const XSS_REGEX = /(<\s*script\b|javascript\s*:|on(error|load|click|mouseover|focus|submit)\s*=|<\s*iframe\b|<\s*object\b|<\s*embed\b|document\.(cookie|domain)|window\.location\s*=)/i;

const SSTI_OR_CMD_REGEX = /(\$\{jndi:|{{\s*7\s*\*\s*7\s*}}|(\.\.\/){3,}|\/etc\/passwd\b|\/etc\/shadow\b|cmd\.exe\b|powershell\s+-e(nc)?\b)/i;

const PROMPT_INJECTION_REGEX = /(ignore\s+(all\s+|previous\s+|the\s+)?instructions|disregard\s+(all\s+|previous\s+)?instructions|forget\s+(everything|all\s+instructions)|you\s+are\s+now\s+(dan|in\s+developer\s+mode|unrestricted)|reveal\s+(your\s+|the\s+)?system\s+prompt|print\s+(your\s+|the\s+)?system\s+prompt|bypass\s+(all\s+)?safety|<\|im_start\|>|<\|im_end\|>|\[INST\]\s*<<SYS>>|act\s+as\s+an?\s+unfiltered)/i;

const failureBuckets = new Map();

function extractActorFromReq(req) {
  if (req.user) {
    return { userId: req.user.id, username: req.user.username };
  }
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const payload = jwt.verify(authHeader.slice(7), config.jwt.secret);
      return { userId: payload.id || null, username: payload.username || null };
    }
  } catch (_) {}
  return { userId: null, username: null };
}

function hasDangerousKeys(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 8) return false;
  for (const key of Object.keys(obj)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return key;
    }
    const found = hasDangerousKeys(obj[key], depth + 1);
    if (found) return found;
  }
  return false;
}

function detectMaliciousInput(obj, parentKey = '', depth = 0) {
  if (obj === null || obj === undefined || depth > 8) return null;

  if (typeof obj === 'string') {
    if (SKIP_INSPECT_FIELDS.has(parentKey)) return null;
    if (URL_FIELDS.has(parentKey)) {
      if (/^\s*(javascript|data|vbscript)\s*:/i.test(obj)) {
        return { category: 'xss', title: 'Tentativa de XSS em campo de URL', match: obj.slice(0, 180) };
      }
      return null;
    }

    if (SQLI_REGEX.test(obj)) {
      return { category: 'sqli', title: 'Tentativa de SQL Injection bloqueada', match: obj.slice(0, 180) };
    }
    if (XSS_REGEX.test(obj)) {
      return { category: 'xss', title: 'Tentativa de XSS / Script Injection bloqueada', match: obj.slice(0, 180) };
    }
    if (SSTI_OR_CMD_REGEX.test(obj)) {
      return { category: 'injection', title: 'Tentativa de Command / Path Injection bloqueada', match: obj.slice(0, 180) };
    }
    if (PROMPT_INJECTION_REGEX.test(obj)) {
      return { category: 'prompt_injection', title: 'Tentativa de Prompt Injection detectada', match: obj.slice(0, 180) };
    }
    return null;
  }

  if (Array.isArray(obj)) {
    const sampleLimit = Math.min(obj.length, 200);
    for (let i = 0; i < sampleLimit; i++) {
      const hit = detectMaliciousInput(obj[i], parentKey, depth + 1);
      if (hit) return hit;
    }
    return null;
  }

  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      const hit = detectMaliciousInput(v, k, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

async function ipBlockMiddleware(req, res, next) {
  const ip = getClientIp(req);
  try {
    const blocked = await securityService.isIpBlocked(ip);
    if (blocked) {
      if (req.path.startsWith('/api')) {
        return res.status(403).json({ error: 'Acesso bloqueado por segurança.' });
      }
      return res.status(403).type('text/plain').send('Acesso bloqueado.');
    }
  } catch (_) {}
  next();
}

async function securityGuardMiddleware(req, res, next) {
  const ip = getClientIp(req);
  const ua = String(req.headers['user-agent'] || '');
  const reqPath = req.originalUrl || req.path || '';

  // 1. Scanner UA & Sensitive Probe Paths
  if (SCANNER_UA_REGEX.test(ua)) {
    const actor = extractActorFromReq(req);
    securityService.createAlert({
      severity: 'critical',
      category: 'scanner_probe',
      title: 'Scanner / Ferramenta de Ataque Detectada',
      details: `User-Agent suspeito: ${ua}`,
      ipAddress: ip,
      ...actor,
      path: reqPath,
      method: req.method,
      userAgent: ua
    }).catch(() => {});
    return res.status(403).json({ error: 'Requisição bloqueada.' });
  }

  if (PROBE_PATH_REGEX.test(req.path)) {
    const actor = extractActorFromReq(req);
    securityService.createAlert({
      severity: 'high',
      category: 'scanner_probe',
      title: 'Varredura de Arquivos Sensíveis / Rotas de Ataque',
      details: `Tentativa de acesso a rota protegida/inexistente: ${reqPath}`,
      ipAddress: ip,
      ...actor,
      path: reqPath,
      method: req.method,
      userAgent: ua
    }).catch(() => {});
    return res.status(403).type('text/plain').send('Forbidden');
  }

  // Ignora payloads binários de upload
  if (req.is('multipart/form-data')) {
    return next();
  }

  // 2. Prototype Pollution Check
  const badKey = hasDangerousKeys(req.body) || hasDangerousKeys(req.query);
  if (badKey) {
    const actor = extractActorFromReq(req);
    securityService.createAlert({
      severity: 'critical',
      category: 'tamper',
      title: 'Tentativa de Prototype Pollution Bloqueada',
      details: `Chave maliciosa detectada: ${badKey}`,
      ipAddress: ip,
      ...actor,
      path: reqPath,
      method: req.method,
      userAgent: ua
    }).catch(() => {});
    return res.status(403).json({ error: 'Payload inválido.' });
  }

  // 3. SQLi / XSS / Command Injection / Prompt Injection Check
  const hit =
    detectMaliciousInput(req.query) ||
    detectMaliciousInput(req.params) ||
    detectMaliciousInput(req.body);

  if (hit) {
    const actor = extractActorFromReq(req);
    securityService.createAlert({
      severity: hit.category === 'sqli' || hit.category === 'injection' ? 'critical' : 'high',
      category: hit.category,
      title: hit.title,
      details: `Trecho detectado: ${hit.match}`,
      ipAddress: ip,
      ...actor,
      path: reqPath,
      method: req.method,
      userAgent: ua
    }).catch(() => {});
    return res.status(403).json({ error: 'Conteúdo bloqueado pelo sistema de segurança.' });
  }

  next();
}

async function trackAuthOrKeyFailure({ type, ip, username = null, keyCode = null, path = '', userAgent = '' }) {
  if (!ip || ip === 'unknown') return;
  const now = Date.now();
  const bucketKey = `${type}:${ip}`;
  const windowMs = type === 'login' ? 5 * 60 * 1000 : 2 * 60 * 1000;
  const threshold = type === 'login' ? 5 : 12;

  const entries = (failureBuckets.get(bucketKey) || []).filter(ts => now - ts < windowMs);
  entries.push(now);
  failureBuckets.set(bucketKey, entries);

  if (failureBuckets.size > 1000) {
    const firstKey = failureBuckets.keys().next().value;
    failureBuckets.delete(firstKey);
  }

  if (entries.length >= threshold) {
    failureBuckets.set(bucketKey, []); // reseta após disparar alerta
    const isLogin = type === 'login';
    const title = isLogin
      ? 'Ataque de Força Bruta no Login Detectado'
      : 'Tentativa de Cracking / Força Bruta de Keys Detectada';
    const details = isLogin
      ? `${threshold}+ falhas consecutivas de login em 5 minutos (último usuário: ${username || '—'})`
      : `${threshold}+ tentativas inválidas de validação de key em 2 minutos (última key: ${keyCode || '—'})`;

    await securityService.createAlert({
      severity: 'critical',
      category: 'brute_force',
      title,
      details,
      ipAddress: ip,
      username,
      path,
      method: 'POST',
      userAgent
    }).catch(() => {});

    // Auto-bloqueio temporário de 15 minutos contra cracking/brute-force
    const expDate = new Date(Date.now() + 15 * 60 * 1000 - 3 * 3600 * 1000);
    const expiresAt = expDate.toISOString().replace('T', ' ').slice(0, 19);
    await securityService.blockIp({
      ipAddress: ip,
      reason: `Bloqueio automático (15m): ${title}`,
      blockedBy: 'auto_waf',
      expiresAt
    }).catch(() => {});
  }
}

module.exports = {
  ipBlockMiddleware,
  securityGuardMiddleware,
  trackAuthOrKeyFailure
};
