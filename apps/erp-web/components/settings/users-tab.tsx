'use client'

/**
 * Aba de Usuários (com seleção de módulos permitidos por usuário).
 *
 * Reaproveitada em duas rotas:
 *   - /app/settings (aba "Usuários")
 *   - /app/users    (página dedicada AdminUsers)
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Save, Plus, Trash2, Edit2, X, Check, AlertTriangle,
  Users, Search, UserCheck, UserX,
  Sparkles, Shield, ShieldCheck, Lock,
} from 'lucide-react'
import {
  settingsApi, USER_ROLE_LABELS,
  type SettingsUser, type SettingsBranch,
  type UserRole, type UserInput, type UserUpdateInput,
} from '@/lib/api/settings'
import { useFetch } from '@/lib/use-fetch'
import {
  ALL_MODULE_IDS, MODULE_LABELS, MODULE_DESCRIPTIONS, MODULE_GROUPS,
  DEFAULT_USER_MODULES,
  type ModuleId,
} from '@/types/modules'

const KEY_USERS = 'settings:users:v1'
const KEY_BRANCHES = 'settings:branches:v1'

type ModulesMode = 'inherit' | 'custom'

type ToastFn = (kind: 'ok' | 'err', msg: string) => void

export default function UsersTab({ onToast }: { onToast: ToastFn }) {
  const fetch = useFetch(KEY_USERS, () => settingsApi.listUsers(), { ttl: 30_000 })
  const { data, mutate, isLoading, error } = fetch
  const branchesFetch = useFetch(KEY_BRANCHES, () => settingsApi.listBranches(), { ttl: 60_000 })

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<SettingsUser | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<SettingsUser | null>(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)

  const users = data?.items ?? []
  const branches = branchesFetch.data?.items ?? []
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return users
    return users.filter((u) => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
  }, [users, query])

  useEffect(() => {
    if (!formOpen && !confirmDelete) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [formOpen, confirmDelete])

  const handleCreate = () => {
    setEditing(null)
    setFormOpen(true)
  }

  const handleEdit = (u: SettingsUser) => {
    setEditing(u)
    setFormOpen(true)
  }

  const handleDelete = async () => {
    if (!confirmDelete) return
    setBusy(true)
    try {
      await settingsApi.deleteUser(confirmDelete.id)
      onToast('ok', 'Usuário excluído')
      setConfirmDelete(null)
      await mutate()
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Erro ao excluir')
    } finally {
      setBusy(false)
    }
  }

  const onSave = async (msg: string) => {
    onToast('ok', msg)
    setFormOpen(false)
    await mutate()
  }

  return (
    <div className="rounded-lg border border-line bg-bg-2">
      <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-paper-3" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar usuários..."
            className="input-base"
            data-testid="settings-users-search"
          />
        </div>
        <button
          onClick={handleCreate}
          className="btn-primary"
          data-testid="settings-users-new"
        >
          <Plus className="h-4 w-4" /> Novo usuário
        </button>
      </div>

      {error && <div className="border-b border-crimson/30 bg-crimson/10 p-4 text-sm text-crimson">{error.message}</div>}

      {isLoading && users.length === 0 ? (
        <div className="p-8 text-center text-sm text-paper-3">Carregando usuários...</div>
      ) : filtered.length === 0 ? (
        <div className="p-12 text-center">
          <Users className="mx-auto mb-3 h-12 w-12 text-paper-4" />
          <h3 className="text-sm font-semibold text-paper">Nenhum usuário</h3>
          <p className="mt-1 text-sm text-paper-3">Adicione o primeiro usuário para começar.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-bg-3 text-xs uppercase text-paper-3">
              <tr>
                <th className="px-4 py-3">Nome</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Filial</th>
                <th className="px-4 py-3">Módulos</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filtered.map((u) => {
                const branch = branches.find((b) => b.id === u.branchId)
                const isInherit = u.enabledModules == null
                const modulesCount = isInherit ? 'Herdado' : `${u.enabledModules?.length ?? 0}`
                return (
                  <tr key={u.id} className="hover:bg-bg-3" data-testid={`settings-user-row-${u.id}`}>
                    <td className="px-4 py-3 font-medium text-paper">{u.name}</td>
                    <td className="px-4 py-3 text-paper-2">{u.email}</td>
                    <td className="px-4 py-3">
                      <span className="rounded border border-line bg-bg-3 px-1.5 py-0.5 text-xs font-medium text-paper-2">
                        {USER_ROLE_LABELS[u.role]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-paper-2">{branch?.name ?? '—'}</td>
                    <td className="px-4 py-3" data-testid={`settings-user-modules-badge-${u.id}`}>
                      {isInherit ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-line bg-bg-3 px-2 py-0.5 text-xs font-medium text-paper-2">
                          <Sparkles className="h-3 w-3" /> Herdado
                        </span>
                      ) : (u.enabledModules?.length ?? 0) === 0 ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-crimson/30 bg-crimson/10 px-2 py-0.5 text-xs font-medium text-crimson">
                          <Lock className="h-3 w-3" /> Bloqueado
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent"
                          title={(u.enabledModules ?? []).map((m) => MODULE_LABELS[m as keyof typeof MODULE_LABELS] ?? m).join(', ')}
                        >
                          <ShieldCheck className="h-3 w-3" /> {modulesCount} personalizado
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {u.active ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald/40 bg-emerald/10 px-2 py-0.5 text-xs font-medium text-emerald">
                          <UserCheck className="h-3 w-3" /> Ativo
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-line bg-bg-3 px-2 py-0.5 text-xs font-medium text-paper-2">
                          <UserX className="h-3 w-3" /> Inativo
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => handleEdit(u)}
                        className="rounded p-1 text-paper-3 hover:bg-bg-3 hover:text-paper"
                        title="Editar"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => setConfirmDelete(u)}
                        className="ml-1 rounded p-1 text-paper-3 hover:bg-crimson/10 hover:text-crimson"
                        title="Excluir"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {formOpen && (
        <UserFormModal
          editing={editing}
          branches={branches}
          busy={busy}
          onClose={() => setFormOpen(false)}
          onSave={onSave}
          onError={(m) => onToast('err', m)}
        />
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-bg/80 p-4">
          <div className="w-full max-w-md rounded-xl border border-line bg-bg-2 p-6">
            <div className="mb-4 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full border border-crimson/30 bg-crimson/10 text-crimson">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-paper">Excluir usuário?</h3>
                <p className="text-sm text-paper-3">Esta ação não pode ser desfeita.</p>
              </div>
            </div>
            <div className="mb-6 rounded-lg border border-line bg-bg-3 p-3 text-sm">
              <div className="font-medium text-paper">{confirmDelete.name}</div>
              <div className="text-paper-3">{confirmDelete.email}</div>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmDelete(null)} disabled={busy} className="btn-ghost">Cancelar</button>
              <button onClick={handleDelete} disabled={busy} className="btn-danger" data-testid="settings-users-delete-confirm">
                {busy ? 'Excluindo...' : 'Excluir usuário'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function UserFormModal({
  editing, branches, busy, onClose, onSave, onError,
}: {
  editing: SettingsUser | null
  branches: SettingsBranch[]
  busy: boolean
  onClose: () => void
  onSave: (msg: string) => void | Promise<void>
  onError: (msg: string) => void
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<UserRole>('CASHIER')
  const [branchId, setBranchId] = useState<string>('')
  const [active, setActive] = useState(true)
  // Módulos:
  //  - mode 'inherit'  → enabledModules = null (sem override, herda do tenant)
  //  - mode 'custom'   → enabledModules = Set<ModuleId>
  // Em modo custom, [] = sem módulos (override explícito vazio)
  const [modulesMode, setModulesMode] = useState<ModulesMode>('inherit')
  const [customModules, setCustomModules] = useState<ModuleId[]>([...DEFAULT_USER_MODULES])
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (editing) {
      setName(editing.name)
      setEmail(editing.email)
      setRole(editing.role)
      setBranchId(editing.branchId ?? '')
      setActive(editing.active)
      setPassword('')
      if (editing.enabledModules == null) {
        setModulesMode('inherit')
        setCustomModules([...DEFAULT_USER_MODULES])
      } else {
        setModulesMode('custom')
        setCustomModules(editing.enabledModules)
      }
    } else {
      setName('')
      setEmail('')
      setPassword('')
      setRole('CASHIER')
      setBranchId('')
      setActive(true)
      setModulesMode('inherit')
      setCustomModules([...DEFAULT_USER_MODULES])
    }
  }, [editing])

  const toggleModule = useCallback((m: ModuleId) => {
    setCustomModules((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]))
  }, [])

  const submit = async () => {
    if (!name.trim() || !email.trim()) {
      onError('Nome e email são obrigatórios')
      return
    }
    if (!editing && !password) {
      onError('Senha é obrigatória para novos usuários')
      return
    }
    if (password && password.length < 6) {
      onError('Senha deve ter ao menos 6 caracteres')
      return
    }
    setSubmitting(true)
    try {
      if (editing) {
        const body: UserUpdateInput = {
          name: name.trim(),
          email: email.trim(),
          role,
          branchId: branchId || null,
          active,
          // null explícito = volta a herdar do tenant (limpa override).
          // Lista = restringe (mesmo que vazia = bloqueia tudo).
          enabledModules: modulesMode === 'inherit' ? null : customModules,
        }
        if (password) body.password = password
        await settingsApi.updateUser(editing.id, body)
        await onSave('Usuário atualizado')
      } else {
        const body: UserInput = {
          name: name.trim(),
          email: email.trim(),
          password,
          role,
          branchId: branchId || null,
          active,
          // omitir quando inherit = backend trata como null
          ...(modulesMode === 'custom' ? { enabledModules: customModules } : {}),
        }
        await settingsApi.createUser(body)
        await onSave('Usuário criado')
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erro ao salvar')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-bg/80 p-4" data-testid="settings-user-form-modal">
      <div className="w-full max-w-2xl rounded-xl border border-line bg-bg-2 p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-paper">{editing ? 'Editar usuário' : 'Novo usuário'}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-paper-3 hover:bg-bg-3 hover:text-paper">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-paper-2">Nome completo *</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="input-base"
              data-testid="settings-user-name"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-paper-2">Email *</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="input-base"
              data-testid="settings-user-email"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-paper-2">
              Senha {editing && <span className="text-paper-4">(em branco para manter)</span>}
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="input-base"
              data-testid="settings-user-password"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-paper-2">Role *</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="input-base"
              data-testid="settings-user-role"
            >
              {Object.entries(USER_ROLE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-paper-2">Filial</label>
            <select
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="input-base"
              data-testid="settings-user-branch"
            >
              <option value="">Sem filial</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="flex items-center gap-2 text-sm text-paper-2">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="h-4 w-4 rounded border-line bg-bg-3 text-accent"
                data-testid="settings-user-active"
              />
              Usuário ativo
            </label>
          </div>
        </div>

        {/* ===== MÓDULOS PERMITIDOS ===== */}
        <div className="mt-5 rounded-lg border border-line bg-bg-3 p-4">
          <div className="mb-3 flex items-center gap-2">
            <Shield className="h-4 w-4 text-paper-2" />
            <h3 className="text-sm font-semibold text-paper">Módulos permitidos</h3>
          </div>
          <p className="mb-3 text-xs text-paper-3">
            Define quais módulos este usuário pode acessar no menu lateral.
            {modulesMode === 'inherit'
              ? ' Atualmente herdando da configuração da empresa.'
              : ' Configuração personalizada por usuário (sobrescreve o padrão).'}
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setModulesMode('inherit')}
              className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
                modulesMode === 'inherit'
                  ? 'border-accent bg-accent/10'
                  : 'border-line bg-bg-2 hover:border-paper-4'
              }`}
              data-testid="settings-user-modules-inherit"
            >
              <Sparkles className={`mt-0.5 h-4 w-4 ${modulesMode === 'inherit' ? 'text-accent' : 'text-paper-4'}`} />
              <div className="flex-1">
                <div className="text-sm font-medium text-paper">Herdar da empresa</div>
                <div className="mt-0.5 text-xs text-paper-3">
                  Usa os módulos habilitados no tipo de negócio do tenant.
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setModulesMode('custom')}
              className={`flex items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
                modulesMode === 'custom'
                  ? 'border-accent bg-accent/10'
                  : 'border-line bg-bg-2 hover:border-paper-4'
              }`}
              data-testid="settings-user-modules-custom"
            >
              <ShieldCheck className={`mt-0.5 h-4 w-4 ${modulesMode === 'custom' ? 'text-accent' : 'text-paper-4'}`} />
              <div className="flex-1">
                <div className="text-sm font-medium text-paper">Personalizado</div>
                <div className="mt-0.5 text-xs text-paper-3">
                  Marque exatamente quais módulos este usuário pode acessar.
                </div>
              </div>
            </button>
          </div>

          {modulesMode === 'custom' && (
            <div className="mt-4 space-y-3" data-testid="settings-user-modules-grid">
              <div className="flex items-center justify-between">
                <div className="text-xs text-paper-3">
                  <strong className="font-medium text-paper-2">{customModules.length}</strong> de{' '}
                  <strong className="font-medium text-paper-2">{ALL_MODULE_IDS.length}</strong> módulos habilitados
                </div>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => setCustomModules([...ALL_MODULE_IDS])}
                    className="rounded-md border border-line bg-bg-2 px-2 py-1 text-[11px] font-medium text-paper-2 hover:bg-bg-3"
                  >
                    Marcar todos
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomModules([])}
                    className="rounded-md border border-line bg-bg-2 px-2 py-1 text-[11px] font-medium text-paper-2 hover:bg-bg-3"
                  >
                    Limpar
                  </button>
                </div>
              </div>
              {MODULE_GROUPS.map((group) => (
                <div key={group.title} className="rounded-md border border-line bg-bg-2 p-2">
                  <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-paper-3">
                    {group.title}
                  </div>
                  <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                    {group.modules.map((m) => {
                      const checked = customModules.includes(m)
                      return (
                        <label
                          key={m}
                          className={`flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-bg-3 ${
                            checked ? 'bg-accent/10' : ''
                          }`}
                          data-testid={`settings-user-module-${m}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleModule(m)}
                            className="mt-0.5 h-4 w-4 rounded border-line bg-bg-3 text-accent"
                          />
                          <div className="flex-1">
                            <div className="flex items-center gap-1.5 text-paper">
                              {checked ? (
                                <Check className="h-3 w-3 text-accent" />
                              ) : (
                                <Lock className="h-3 w-3 text-paper-4" />
                              )}
                              <span className="font-medium">{MODULE_LABELS[m]}</span>
                            </div>
                            <div className="text-[11px] text-paper-3">{MODULE_DESCRIPTIONS[m]}</div>
                          </div>
                        </label>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button onClick={onClose} disabled={submitting || busy} className="btn-ghost">Cancelar</button>
          <button
            onClick={submit}
            disabled={submitting || busy}
            className="btn-primary"
            data-testid="settings-user-submit"
          >
            <Save className="h-4 w-4" />
            {submitting ? 'Salvando...' : editing ? 'Atualizar' : 'Criar usuário'}
          </button>
        </div>
      </div>
    </div>
  )
}
