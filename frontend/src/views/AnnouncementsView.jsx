import { useState, useEffect, useCallback } from 'react'
import { Megaphone, Send, Trash2, PowerOff, RefreshCw, Loader2, Clock, Users, MessageSquare, Lock, Unlock } from 'lucide-react'
import API from '../api'
import Topbar from '../components/Topbar'
import Modal from '../components/Modal'
import { useToast } from '../components/Toast'

const AUDIENCE_LABELS = {
  all: 'Todos os usuários',
  reseller: 'Somente Revendedores',
  member: 'Somente Membros',
  reseller_and_member: 'Revendedores e Membros',
  admin: 'Somente Administradores',
  selected: 'Usuários Específicos'
}

const STYLE_LABELS = {
  info: { label: 'Informativo', bg: 'rgba(139, 92, 246, 0.16)', color: '#c4b5fd', border: 'rgba(139, 92, 246, 0.45)' },
  success: { label: 'Sucesso', bg: 'rgba(34, 197, 94, 0.16)', color: '#86efac', border: 'rgba(34, 197, 94, 0.45)' },
  warning: { label: 'Aviso', bg: 'rgba(234, 179, 8, 0.16)', color: '#fde047', border: 'rgba(234, 179, 8, 0.45)' },
  danger: { label: 'Urgente', bg: 'rgba(239, 68, 68, 0.18)', color: '#fca5a5', border: 'rgba(239, 68, 68, 0.5)' }
}

const DURATION_PRESETS = [
  { label: '5 min', minutes: 5 },
  { label: '15 min', minutes: 15 },
  { label: '30 min', minutes: 30 },
  { label: '1 hora', minutes: 60 },
  { label: '6 horas', minutes: 360 },
  { label: '12 horas', minutes: 720 },
  { label: '24 horas', minutes: 1440 },
  { label: '3 dias', minutes: 4320 },
  { label: '7 dias', minutes: 10080 },
  { label: 'Sem expiração', minutes: '' }
]

export default function AnnouncementsView({ onAnnouncementsUpdated }) {
  const toast = useToast()
  const [list, setList] = useState([])
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [users, setUsers] = useState([])
  const [userSearch, setUserSearch] = useState('')

  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [targetAudience, setTargetAudience] = useState('all')
  const [selectedUserIds, setSelectedUserIds] = useState([])
  const [style, setStyle] = useState('info')
  const [displayMode, setDisplayMode] = useState('both')
  const [allowReplies, setAllowReplies] = useState(false)
  const [durationPreset, setDurationPreset] = useState('60')
  const [customAmount, setCustomAmount] = useState('')
  const [customUnit, setCustomUnit] = useState('hours')

  const [viewingRepliesFor, setViewingRepliesFor] = useState(null)
  const [repliesList, setRepliesList] = useState([])
  const [loadingReplies, setLoadingReplies] = useState(false)

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const res = await API.listAnnouncements()
      setList(res.announcements || [])
    } catch (err) {
      toast(err.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    loadAll()
    API.listUsers({ limit: 2000, offset: 0 }).then(data => {
      setUsers(data.profiles || data.users || [])
    }).catch(() => {})
  }, [loadAll])

  function toggleUserSelection(id) {
    setSelectedUserIds(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    )
  }

  function resolveDurationMinutes() {
    if (customAmount && parseInt(customAmount, 10) > 0) {
      const val = parseInt(customAmount, 10)
      if (customUnit === 'minutes') return val
      if (customUnit === 'hours') return val * 60
      if (customUnit === 'days') return val * 1440
    }
    if (durationPreset === '' || durationPreset === null) return null
    const parsed = parseInt(durationPreset, 10)
    return isNaN(parsed) ? null : parsed
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!title.trim() || !message.trim()) {
      toast('Preencha o título e a mensagem.', 'error')
      return
    }
    if (targetAudience === 'selected' && selectedUserIds.length === 0) {
      toast('Selecione pelo menos 1 usuário destinatário.', 'error')
      return
    }

    setSending(true)
    try {
      await API.createAnnouncement({
        title: title.trim(),
        message: message.trim(),
        target_audience: targetAudience,
        target_user_ids: targetAudience === 'selected' ? selectedUserIds : [],
        style,
        display_mode: displayMode,
        allow_replies: allowReplies,
        duration_minutes: resolveDurationMinutes()
      })
      toast('Mensagem enviada e colocada no ar!')
      setTitle('')
      setMessage('')
      setSelectedUserIds([])
      setCustomAmount('')
      await loadAll()
      if (onAnnouncementsUpdated) onAnnouncementsUpdated()
    } catch (err) {
      toast(err.message, 'error')
    } finally {
      setSending(false)
    }
  }

  async function handleToggleReplies(item) {
    try {
      await API.toggleAnnouncementReplies(item.id, !item.allow_replies)
      toast(!item.allow_replies ? 'Respostas liberadas!' : 'Respostas desativadas!')
      await loadAll()
      if (onAnnouncementsUpdated) onAnnouncementsUpdated()
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  async function handleOpenReplies(item) {
    setViewingRepliesFor(item)
    setRepliesList([])
    setLoadingReplies(true)
    try {
      const res = await API.listAnnouncementReplies(item.id)
      setRepliesList(res.replies || [])
    } catch (err) {
      toast(err.message, 'error')
    } finally {
      setLoadingReplies(false)
    }
  }

  async function handleDeleteReply(replyId) {
    try {
      await API.deleteAnnouncementReply(replyId)
      setRepliesList(prev => prev.filter(r => r.id !== replyId))
      loadAll()
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  async function handleCancel(item) {
    try {
      await API.cancelAnnouncement(item.id)
      toast('Mensagem retirada do ar!')
      await loadAll()
      if (onAnnouncementsUpdated) onAnnouncementsUpdated()
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  async function handleDelete(item) {
    if (!window.confirm(`Excluir permanentemente a mensagem "${item.title}"?`)) return
    try {
      await API.deleteAnnouncement(item.id)
      toast('Mensagem excluída!')
      await loadAll()
      if (onAnnouncementsUpdated) onAnnouncementsUpdated()
    } catch (err) {
      toast(err.message, 'error')
    }
  }

  const filteredUsers = users.filter(u =>
    !userSearch.trim() ||
    String(u.username || '').toLowerCase().includes(userSearch.trim().toLowerCase()) ||
    String(u.role || '').toLowerCase().includes(userSearch.trim().toLowerCase())
  )

  return (
    <>
      <Topbar title="Mensagens em Massa & Avisos">
        <button className="btn btn-secondary" onClick={loadAll} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : ''} />
          Atualizar
        </button>
      </Topbar>

      <section className="page-content">
        <div className="card" style={{ marginBottom: '24px' }}>
          <div className="card-header" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Megaphone size={18} style={{ color: 'var(--primary)' }} />
            <h3 style={{ margin: 0, fontSize: '1.05rem' }}>Enviar Nova Mensagem</h3>
          </div>
          <div className="card-body" style={{ padding: '20px' }}>
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
                <div className="input-group" style={{ marginBottom: 0 }}>
                  <label>Título da Mensagem</label>
                  <input
                    placeholder="Ex: Aviso Importante / Atualização / Sugestões"
                    value={title}
                    onChange={e => setTitle(e.target.value)}
                  />
                </div>

                <div className="input-group" style={{ marginBottom: 0 }}>
                  <label>Destinatários</label>
                  <select value={targetAudience} onChange={e => setTargetAudience(e.target.value)}>
                    <option value="all">Todos os usuários</option>
                    <option value="reseller">Somente Revendedores</option>
                    <option value="member">Somente Membros</option>
                    <option value="reseller_and_member">Revendedores e Membros</option>
                    <option value="admin">Somente Administradores</option>
                    <option value="selected">Selecionar Usuários Específicos</option>
                  </select>
                </div>
              </div>

              {targetAudience === 'selected' && (
                <div style={{ padding: '12px', borderRadius: '10px', background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', marginBottom: '10px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '0.85rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Users size={15} /> Selecionados: {selectedUserIds.length} usuário(s)
                    </span>
                    <input
                      placeholder="Buscar usuário..."
                      value={userSearch}
                      onChange={e => setUserSearch(e.target.value)}
                      style={{ maxWidth: '240px', padding: '6px 10px', fontSize: '0.84rem' }}
                    />
                  </div>
                  <div style={{ maxHeight: '180px', overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '6px' }}>
                    {filteredUsers.map(u => {
                      const checked = selectedUserIds.includes(u.id)
                      return (
                        <label
                          key={u.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                            padding: '6px 10px',
                            borderRadius: '8px',
                            cursor: 'pointer',
                            background: checked ? 'rgba(139, 92, 246, 0.2)' : 'rgba(0,0,0,0.25)',
                            border: `1px solid ${checked ? 'rgba(139, 92, 246, 0.6)' : 'var(--border)'}`,
                            fontSize: '0.82rem'
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleUserSelection(u.id)}
                          />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            <strong>{u.username}</strong> <span className="muted">({u.role})</span>
                          </span>
                        </label>
                      )
                    })}
                  </div>
                </div>
              )}

              <div className="input-group" style={{ marginBottom: 0 }}>
                <label>Conteúdo da Mensagem</label>
                <textarea
                  rows={4}
                  placeholder="Digite o comunicado que aparecerá na tela dos usuários..."
                  value={message}
                  onChange={e => setMessage(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '12px',
                    borderRadius: 'var(--radius)',
                    backgroundColor: 'rgba(0,0,0,0.3)',
                    border: '1px solid var(--border)',
                    color: 'var(--text)',
                    resize: 'vertical'
                  }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
                <div className="input-group" style={{ marginBottom: 0 }}>
                  <label>Tempo no Ar (Predefinido)</label>
                  <select
                    value={durationPreset}
                    onChange={e => { setDurationPreset(e.target.value); setCustomAmount('') }}
                  >
                    {DURATION_PRESETS.map((p, idx) => (
                      <option key={idx} value={p.minutes}>{p.label}</option>
                    ))}
                  </select>
                </div>

                <div className="input-group" style={{ marginBottom: 0 }}>
                  <label>Ou Tempo Personalizado</label>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                      type="number"
                      min="1"
                      placeholder="Ex: 45"
                      value={customAmount}
                      onChange={e => setCustomAmount(e.target.value)}
                      style={{ flex: 1 }}
                    />
                    <select
                      value={customUnit}
                      onChange={e => setCustomUnit(e.target.value)}
                      style={{ width: '120px' }}
                    >
                      <option value="minutes">Minutos</option>
                      <option value="hours">Horas</option>
                      <option value="days">Dias</option>
                    </select>
                  </div>
                </div>

                <div className="input-group" style={{ marginBottom: 0 }}>
                  <label>Estilo / Destaque</label>
                  <select value={style} onChange={e => setStyle(e.target.value)}>
                    <option value="info">Informativo (Roxo)</option>
                    <option value="success">Sucesso / Novidade (Verde)</option>
                    <option value="warning">Aviso / Atenção (Amarelo)</option>
                    <option value="danger">Urgente / Manutenção (Vermelho)</option>
                  </select>
                </div>

                <div className="input-group" style={{ marginBottom: 0 }}>
                  <label>Como Exibir</label>
                  <select value={displayMode} onChange={e => setDisplayMode(e.target.value)}>
                    <option value="both">Banner no Topo + Pop-up na Tela</option>
                    <option value="banner">Apenas Banner Fixo no Topo</option>
                    <option value="modal">Apenas Pop-up na Tela</option>
                  </select>
                </div>

                <div className="input-group" style={{ marginBottom: 0 }}>
                  <label>Respostas dos Usuários</label>
                  <select
                    value={allowReplies ? 'allow' : 'readonly'}
                    onChange={e => setAllowReplies(e.target.value === 'allow')}
                  >
                    <option value="readonly">Somente leitura (apenas visualizar)</option>
                    <option value="allow">Permitir que usuários respondam</option>
                  </select>
                </div>
              </div>

              <button type="submit" className="btn btn-primary" disabled={sending} style={{ justifyContent: 'center' }}>
                <Send size={16} />
                {sending ? 'Enviando...' : 'Publicar Mensagem Agora'}
              </button>
            </form>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 style={{ margin: 0, fontSize: '1.05rem' }}>Histórico & Mensagens no Ar ({list.length})</h3>
          </div>
          <div className="card-body" style={{ padding: '16px' }}>
            {loading ? (
              <div className="table-loading-state" style={{ padding: '32px 0' }}>
                <Loader2 size={24} className="spin" style={{ color: 'var(--primary)' }} />
                <span>Carregando mensagens...</span>
              </div>
            ) : list.length === 0 ? (
              <div className="empty">Nenhuma mensagem enviada ainda.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {list.map(item => {
                  const st = STYLE_LABELS[item.style] || STYLE_LABELS.info
                  return (
                    <div
                      key={item.id}
                      style={{
                        padding: '14px 16px',
                        borderRadius: '10px',
                        background: item.is_live ? st.bg : 'rgba(255,255,255,0.02)',
                        border: `1px solid ${item.is_live ? st.border : 'var(--border)'}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <span className={`badge ${item.is_live ? 'badge-active' : item.is_expired ? 'badge-expired' : 'badge-paused'}`}>
                            {item.is_live ? 'NO AR' : item.is_expired ? 'EXPIRADA' : 'ENCERRADA'}
                          </span>
                          <span className="badge" style={{ background: st.bg, color: st.color, border: `1px solid ${st.border}` }}>
                            {st.label}
                          </span>
                          <span className="badge badge-awaiting">
                            {AUDIENCE_LABELS[item.target_audience] || item.target_audience}
                            {item.target_audience === 'selected' && item.target_user_ids_list?.length
                              ? ` (${item.target_user_ids_list.length})`
                              : ''}
                          </span>
                          <span className={`badge ${item.allow_replies ? 'badge-active' : 'badge-deactivated'}`}>
                            {item.allow_replies ? 'Respostas abertas' : 'Somente leitura'}
                          </span>
                          <strong style={{ fontSize: '0.96rem' }}>{item.title}</strong>
                        </div>
                        <span className="muted" style={{ fontSize: '0.78rem' }}>
                          Por: {item.created_by_name || 'admin'} · {item.created_at}
                        </span>
                      </div>

                      <div style={{ fontSize: '0.9rem', whiteSpace: 'pre-wrap', color: 'var(--text)' }}>
                        {item.message}
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                          <Clock size={13} />
                          {item.expires_at ? `Expira em: ${item.expires_at}` : 'Sem expiração automática'}
                        </span>

                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          {(item.allow_replies || item.reply_count > 0) && (
                            <button className="btn btn-secondary btn-sm" onClick={() => handleOpenReplies(item)}>
                              <MessageSquare size={13} /> Ver Respostas ({item.reply_count || 0})
                            </button>
                          )}
                          {item.is_live && (
                            <button className="btn btn-secondary btn-sm" onClick={() => handleToggleReplies(item)}>
                              {item.allow_replies ? <Lock size={13} /> : <Unlock size={13} />}
                              {item.allow_replies ? 'Bloquear Respostas' : 'Liberar Respostas'}
                            </button>
                          )}
                          {item.is_live && (
                            <button className="btn btn-warning btn-sm" onClick={() => handleCancel(item)}>
                              <PowerOff size={13} /> Tirar do Ar
                            </button>
                          )}
                          <button className="btn btn-danger btn-sm" onClick={() => handleDelete(item)}>
                            <Trash2 size={13} /> Excluir
                          </button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {viewingRepliesFor && (
        <Modal
          title={`Respostas: ${viewingRepliesFor.title}`}
          onClose={() => setViewingRepliesFor(null)}
          footer={<button className="btn btn-ghost" onClick={() => setViewingRepliesFor(null)}>Fechar</button>}
        >
          <div style={{ maxHeight: '60vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {loadingReplies ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: '24px' }}>
                <Loader2 size={24} className="spin" style={{ color: 'var(--primary)' }} />
              </div>
            ) : repliesList.length === 0 ? (
              <div className="empty" style={{ padding: '24px' }}>Nenhuma resposta recebida ainda.</div>
            ) : repliesList.map(r => (
              <div
                key={r.id}
                style={{
                  padding: '12px 14px',
                  borderRadius: '10px',
                  background: 'var(--bg-hover)',
                  border: '1px solid var(--border)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <strong>{r.username}</strong>
                    {r.user_role && (
                      <span className="badge badge-awaiting" style={{ fontSize: '0.68rem' }}>{r.user_role}</span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="muted" style={{ fontSize: '0.75rem' }}>{r.created_at}</span>
                    <button
                      className="btn btn-ghost btn-sm"
                      onClick={() => handleDeleteReply(r.id)}
                      title="Apagar resposta"
                      style={{ color: 'var(--danger)', padding: '3px 6px' }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: '0.9rem', whiteSpace: 'pre-wrap' }}>{r.reply_text}</div>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </>
  )
}
