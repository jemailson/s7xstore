let currentRole = null
let initialized = false
const reportedReasons = new Set()

function reportTamper(reason, details) {
  const key = `${reason}:${details}`
  if (reportedReasons.has(key)) return
  reportedReasons.add(key)
  setTimeout(() => reportedReasons.delete(key), 30000)

  try {
    const token = localStorage.getItem('s7x_token')
    const headers = { 'Content-Type': 'application/json' }
    if (token) headers.Authorization = `Bearer ${token}`
    fetch('/api/security/report-tamper', {
      method: 'POST',
      headers,
      keepalive: true,
      body: JSON.stringify({
        reason,
        details,
        page: window.location.pathname
      })
    }).catch(() => {})
  } catch (_) {}
}

function disableReactDevtoolsHook() {
  try {
    const hook = window.__REACT_DEVTOOLS_GLOBAL_HOOK__
    if (hook && typeof hook === 'object') {
      for (const prop of Object.keys(hook)) {
        if (typeof hook[prop] === 'function') {
          hook[prop] = () => {}
        }
      }
    }
  } catch (_) {}
}

export function setSecurityContext(user) {
  currentRole = user?.role || null
}

export function initAntiTamper() {
  if (initialized) return
  initialized = true

  disableReactDevtoolsHook()

  // Bloqueio de atalhos de inspeção / código-fonte / engenharia reversa para não-owners
  document.addEventListener('contextmenu', (e) => {
    if (currentRole === 'owner') return
    e.preventDefault()
    reportTamper('reverse_engineering', 'Tentativa de abrir menu de contexto (botão direito)')
  })

  document.addEventListener('keydown', (e) => {
    if (currentRole === 'owner') return
    const key = (e.key || '').toUpperCase()
    const ctrlOrMeta = e.ctrlKey || e.metaKey
    const isF12 = key === 'F12'
    const isDevtoolsShortcut = ctrlOrMeta && e.shiftKey && ['I', 'J', 'C', 'K'].includes(key)
    const isViewSourceOrSave = ctrlOrMeta && ['U', 'S'].includes(key)

    if (isF12 || isDevtoolsShortcut || isViewSourceOrSave) {
      e.preventDefault()
      e.stopPropagation()
      reportTamper('reverse_engineering', `Atalho bloqueado pressionado (${key})`)
    }
  }, true)

  // Detecção de automação / scraping (Selenium, Puppeteer, Playwright)
  try {
    if (navigator.webdriver && currentRole !== 'owner') {
      reportTamper('scanner_probe', 'Navegador automatizado (navigator.webdriver) detectado')
    }
  } catch (_) {}

  // Proteção contra injeção dinâmica de scripts no DOM (XSS / extensões maliciosas)
  try {
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node && node.nodeName === 'SCRIPT') {
            const src = node.getAttribute?.('src') || ''
            const isAllowed =
              src.startsWith('/assets/') ||
              src.startsWith('https://challenges.cloudflare.com/') ||
              src.includes('/src/')
            if (!isAllowed) {
              try { node.remove() } catch (_) {}
              reportTamper('xss', `Script não autorizado bloqueado no DOM: ${src || '[inline]'}`)
            }
          }
        }
      }
    })
    if (document.documentElement) {
      observer.observe(document.documentElement, { childList: true, subtree: true })
    }
  } catch (_) {}

  // Detecção de DevTools aberto por largura/altura anômala em sessões não-owner
  setInterval(() => {
    if (currentRole === 'owner' || document.hidden) return
    const widthThreshold = window.outerWidth - window.innerWidth > 180
    const heightThreshold = window.outerHeight - window.innerHeight > 180
    if (widthThreshold || heightThreshold) {
      reportTamper('reverse_engineering', 'Possível DevTools aberto no navegador')
    }
  }, 8000)
}
