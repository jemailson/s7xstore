import { useState, useEffect, useCallback } from 'react'
import { ShieldAlert, CheckCheck, RefreshCw, Ban, Lock, Unlock, Trash2, Loader2, Check } from 'lucide-react'
import API from '../api'
import Topbar from '../components/Topbar'
import { useToast } from '../components/Toast'

const SEVERITY_STYLE = {
  critical: { label: 'CRÍTICO', bg: 'rgba(239, 68, 68, 0.2)', color: '#fca5a5', border: 'rgba(239, 68, 68, 0.5)' },
  high: { label: 'ALTO', bg: 'rgba(249, 115, 22, 0.18)', color: '#fdba74', border: 'rgba(249, 115, 22, 0.45)' },
  medium: { label: 'MÉDIO', bg: 'rgba(234, 179, 8, 0.16)', color: '#fde047', border: 'rgba(234, 179, 8, 0.4)' },
  low: { label: 'BAIXO', bg: 'rgba(56, 189, 248, 0.16)', color: '#7dd3fc', border: 'rgba(56, 189, 248, 0.4)' }
}

const CATEGORY_LABELS = {
  sqli: 'SQL Injection',
  xss: 'XSS / Script',
  injection: 'Command / Path Injection',
  prompt_injection: 'Prompt Injection',
  scanner_probe: 'Scanner / Varredura',
  brute_force: 'Força Bruta / Cracking',
  reverse_engineering: 'Engenharia Reversa',
  tamper: 'Adulteração',
  unauthorized_access: 'Acesso Sem Permissão'
}

export default function SecurityAlertsView({ user, onAlertsChange }) {
  const toast = useToast()
  const [tab, setTab] = useState('unread')
  const [alerts, setAlerts] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [blockedIps, setBlockedIps] = useState([])
  const [loading, setLoading] = useState(true)
  const [manualIp, setManualIp] = useState('')
  const [manualReason, setManualReason] = useState('')

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      if (tab === 'blocked') {
        const [bRes, aRes] = await Promise.all([
          API.getBlockedIps(),
          API.getSecurityAlerts({ unread_only: 1, limit: 1 })
        ])
        setBlockedIps(bRes.blocked_ips || [])
        setUnreadCount(aRes.unreadCount || 0)
        if (onAlertsChange) onAlertsChange(aRes.unreadCount || 0)
      } else {
        const res = await API.getSecurityAlerts({
          unread_only: tab === 'unread' ? 1 : 0,
          limit: 100
        })
        setAlerts(res.alerts || [])
        setUnreadCount(res.unreadCount || 0)
        if (onAlertsChange) onAlertsChange(res.unreadCount || 0)
      }
    } catch (err) {
      if (!silent) toast(err.message, 'error')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [tab, onAlertsChange, toast])

  useEffect(() => {
    loadData()
  }, [loadData])

  async function handleAck(id) {
    try {
      await API.ackSecurityAlert(id)
      loadData(true)
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  async function handleAckAll() {
    try {
      await API.ackAllSecurityAlerts()
      toast('Todos os alertas marcados como lidos.')
      loadData(true)
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  async function handleDeleteAlert(id) {
    try {
      await API.deleteSecurityAlert(id)
      setAlerts(prev => prev.filter(a => a.id !== id))
      loadData(true)
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  async function handleBlockIp(ip, reason) {
    if (!ip) return
    if (!window.confirm(`Bloquear o IP "${ip}" em todo o site?`)) return
    try {
      await API.blockIp({ ip_address: ip, reason })
      toast(`IP ${ip} bloqueado!`)
      loadData(true)
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  async function handleUnblockIp(ip) {
    try {
      await API.unblockIp(ip)
      toast(`IP ${ip} desbloqueado!`)
      loadData(true)
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  async function handleBanUser(userId, username) {
    if (!userId) return
    if (!window.confirm(`Banir o usuário "${username}"?`)) return
    try {
      await API.banUser(userId)
      toast(`Usuário ${username} banido!`)
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  async function handleManualBlock(e) {
    e.preventDefault()
    if (!manualIp.trim()) return
    try {
      await API.blockIp({
        ip_address: manualIp.trim(),
        reason: manualReason.trim() || 'Bloqueio manual'
      })
      toast(`IP ${manualIp.trim()} bloqueado!`)
      setManualIp('')
      setManualReason('')
      loadData(true)
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  return (
    <>
      <Topbar title="Central de Segurança & Invasões">
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" onClick={() => loadData()} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} />
            Atualizar
          </button>
          {unreadCount > 0 && (
            <button className="btn btn-primary" onClick={handleAckAll}>
              <CheckCheck size={15} />
              Marcar Todas Lidas ({unreadCount})
            </button>
          )}
        </div>
      </Topbar>

      <section className="page-content">
        <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap' }}>
          <button
            onClick={() => setTab('unread')}
            className={`btn ${tab === 'unread' ? 'btn-primary' : 'btn-secondary'}`}
          >
            Alertas Não Lidos ({unreadCount})
          </button>
          <button
            onClick={() => setTab('all')}
            className={`btn ${tab === 'all' ? 'btn-primary' : 'btn-secondary'}`}
          >
            Histórico Completo
          </button>
          <button
            onClick={() => setTab('blocked')}
            className={`btn ${tab === 'blocked' ? 'btn-primary' : 'btn-secondary'}`}
          >
            IPs Bloqueados
          </button>
        </div>

        {tab === 'blocked' ? (
          <div className="card">
            <div className="card-header">
              <h3 style={{ margin: 0, fontSize: '1rem' }}>Bloqueio de IPs</h3>
            </div>
            <div className="card-body" style={{ padding: '16px' }}>
              <form onSubmit={handleManualBlock} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '20px' }}>
                <input
                  placeholder="IP para bloquear (ex: 177.22.33.44)"
                  value={manualIp}
                  onChange={e => setManualIp(e.target.value)}
                  style={{ flex: '1 1 220px' }}
                />
                <input
                  placeholder="Motivo (opcional)"
                  value={manualReason}
                  onChange={e => setManualReason(e.target.value)}
                  style={{ flex: '2 1 260px' }}
                />
                <button type="submit" className="btn btn-danger">
                  <Lock size={14} /> Bloquear IP
                </button>
              </form>

              {loading ? (
                <div className="table-loading-state">
                  <Loader2 size={24} className="spin" />
                  <span>Carregando IPs bloqueados...</span>
                </div>
              ) : blockedIps.length === 0 ? (
                <div className="empty">Nenhum IP bloqueado no momento.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {blockedIps.map(item => (
                    <div
                      key={item.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '12px',
                        padding: '12px 14px',
                        borderRadius: '10px',
                        background: 'var(--bg-hover)',
                        border: '1px solid var(--border)',
                        flexWrap: 'wrap'
                      }}
                    >
                      <div>
                        <strong className="mono" style={{ color: '#fca5a5' }}>{item.ip_address}</strong>
                        <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                          {item.reason || 'Bloqueado'} · Por: {item.blocked_by || 'sistema'} · Em: {item.created_at}
                          {item.expires_at ? ` · Expira: ${item.expires_at}` : ' · Permanente'}
                        </div>
                      </div>
                      {user?.role === 'owner' && (
                        <button className="btn btn-secondary btn-sm" onClick={() => handleUnblockIp(item.ip_address)}>
                          <Unlock size={13} /> Desbloquear
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="card">
            <div className="card-body" style={{ padding: '16px' }}>
              {loading ? (
                <div className="table-loading-state" style={{ padding: '40px 0' }}>
                  <Loader2 size={26} className="spin" style={{ color: 'var(--primary)' }} />
                  <span>Verificando eventos de segurança...</span>
                </div>
              ) : alerts.length === 0 ? (
                <div className="empty" style={{ padding: '40px 16px' }}>
                  <ShieldAlert size={28} style={{ margin: '0 auto 10px', display: 'block', color: 'var(--success)' }} />
                  Nenhum alerta {tab === 'unread' ? 'não lido' : ''} registrado. Sistema protegido.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {alerts.map(a => {
                    const sev = SEVERITY_STYLE[a.severity] || SEVERITY_STYLE.high
                    return (
                      <div
                        key={a.id}
                        style={{
                          padding: '14px 16px',
                          borderRadius: '12px',
                          background: a.acknowledged ? 'rgba(255,255,255,0.02)' : 'rgba(239, 68, 68, 0.06)',
                          border: `1px solid ${a.acknowledged ? 'var(--border)' : sev.border}`,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span
                              className="badge"
                              style={{ background: sev.bg, color: sev.color, border: `1px solid ${sev.border}`, fontWeight: 700 }}
                            >
                              {sev.label}
                            </span>
                            <span className="badge badge-awaiting">
                              {CATEGORY_LABELS[a.category] || a.category}
                            </span>
                            <strong style={{ fontSize: '0.96rem' }}>{a.title}</strong>
                          </div>
                          <span className="muted" style={{ fontSize: '0.78rem' }}>{a.created_at}</span>
                        </div>

                        {a.details && (
                          <div className="mono" style={{ fontSize: '0.82rem', color: '#e5e7eb', background: 'rgba(0,0,0,0.3)', padding: '8px 10px', borderRadius: '8px', wordBreak: 'break-all' }}>
                            {a.details}
                          </div>
                        )}

                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                          <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
                            <span>IP: <strong className="mono" style={{ color: '#fff' }}>{a.ip_address || '—'}</strong></span>
                            <span>Usuário: <strong style={{ color: '#fff' }}>{a.username || 'Visitante'}</strong></span>
                            <span>Rota: <strong className="mono">{a.method || ''} {a.path || '—'}</strong></span>
                          </div>

                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            {!a.acknowledged && (
                              <button className="btn btn-secondary btn-sm" onClick={() => handleAck(a.id)}>
                                <Check size={13} /> Marcar Lida
                              </button>
                            )}
                            {a.ip_address && a.ip_address !== 'unknown' && (
                              <button
                                className="btn btn-danger btn-sm"
                                onClick={() => handleBlockIp(a.ip_address, `${a.category}: ${a.title}`)}
                              >
                                <Lock size={13} /> Bloquear IP
                              </button>
                            )}
                            {a.user_id && (
                              <button
                                className="btn btn-danger btn-sm"
                                onClick={() => handleBanUser(a.user_id, a.username)}
                              >
                                <Ban size={13} /> Banir Conta
                              </button>
                            )}
                            {user?.role === 'owner' && (
                              <button className="btn btn-ghost btn-sm" onClick={() => handleDeleteAlert(a.id)} title="Excluir alerta">
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </>
  )
}
