'use client'

/**
 * Página de Configurações.
 *
 * Três abas:
 *   - Empresa: businessType, dados cadastrais
 *   - Usuários: CRUD com role, filial e **módulos permitidos**
 *   - Filiais: CRUD
 */
import { useCallback, useEffect, useState } from 'react'
import {
  Save, Plus, Trash2, Edit2, X, AlertTriangle, Settings as SettingsIcon,
  Building, Users, Store,
} from 'lucide-react'
import {
  settingsApi, BUSINESS_TYPE_LABELS,
  type SettingsBranch,
  type BusinessType,
} from '@/lib/api/settings'
import { useFetch } from '@/lib/use-fetch'
import UsersTab from '@/components/settings/users-tab'

const KEY_TENANT = 'settings:tenant:v1'
const KEY_BRANCHES = 'settings:branches:v1'

type Tab = 'tenant' | 'users' | 'branches'

export default function SettingsPage() {
  const [tab, setTab] = useState<Tab>('tenant')
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null)

  const showToast = useCallback((kind: 'ok' | 'err', msg: string) => {
    setToast({ kind, msg })
    window.setTimeout(() => setToast(null), 3000)
  }, [])

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
          <SettingsIcon className="h-6 w-6 text-indigo-600" />
          Configurações
        </h1>
        <p className="text-sm text-slate-500">Gerencie dados do tenant, usuários e filiais</p>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200">
        <TabBtn active={tab === 'tenant'} onClick={() => setTab('tenant')} icon={Building}>Empresa</TabBtn>
        <TabBtn active={tab === 'users'} onClick={() => setTab('users')} icon={Users}>Usuários</TabBtn>
        <TabBtn active={tab === 'branches'} onClick={() => setTab('branches')} icon={Store}>Filiais</TabBtn>
      </div>

      {tab === 'tenant' && <TenantTab onToast={showToast} />}
      {tab === 'users' && <UsersTab onToast={showToast} />}
      {tab === 'branches' && <BranchesTab onToast={showToast} />}

      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-lg border px-4 py-3 text-sm ${
            toast.kind === 'ok'
              ? 'border-emerald/40 bg-emerald/10 text-emerald'
              : 'border-crimson/40 bg-crimson/10 text-crimson'
          }`}
        >
          {toast.kind === 'ok' ? '✓' : '⚠'} {toast.msg}
        </div>
      )}
    </div>
  )
}

function TabBtn({ active, onClick, icon: Icon, children }: { active: boolean; onClick: () => void; icon: typeof Building; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex items-center gap-2 border-b-2 px-4 py-2 text-sm font-medium transition-colors ${
        active
          ? 'border-accent text-accent'
          : 'border-transparent text-paper-2 hover:text-paper'
      }`}
    >
      <Icon className="h-4 w-4" />
      {children}
    </button>
  )
}

// =================================================================
// Tenant Tab
// =================================================================

function TenantTab({ onToast }: { onToast: (kind: 'ok' | 'err', msg: string) => void }) {
  const fetch = useFetch(KEY_TENANT, () => settingsApi.getTenant(), { ttl: 30_000 })
  const { data, mutate, isLoading, error } = fetch

  const [legalName, setLegalName] = useState('')
  const [tradeName, setTradeName] = useState('')
  const [taxId, setTaxId] = useState('')
  const [businessType, setBusinessType] = useState<BusinessType>('OTHER')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!data) return
    setLegalName(data.legalName ?? '')
    setTradeName(data.tradeName ?? '')
    setTaxId(data.taxId ?? '')
    setBusinessType((data.businessType as BusinessType) ?? 'OTHER')
  }, [data])

  const save = async () => {
    setBusy(true)
    try {
      await settingsApi.updateTenant({
        businessType,
        legalName: legalName.trim() || null,
        tradeName: tradeName.trim() || null,
        taxId: taxId.trim() || null,
      })
      await mutate()
      onToast('ok', 'Configurações salvas')
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Erro ao salvar')
    } finally {
      setBusy(false)
    }
  }

  if (isLoading) return <div className="text-sm text-paper-3">Carregando...</div>
  if (error) return <div className="text-sm text-crimson">Erro: {error.message}</div>
  if (!data) return null

  return (
    <div className="rounded-lg border border-line bg-bg-2 p-6">
      <h2 className="mb-1 text-base font-semibold text-paper">Dados da Empresa</h2>
      <p className="mb-6 text-sm text-paper-3">O tipo de negócio ajusta módulos e layouts disponíveis no sistema.</p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-paper-2">Razão Social</label>
          <input
            value={legalName}
            onChange={(e) => setLegalName(e.target.value)}
            placeholder="Ex: Empresa LTDA"
            className="input-base"
            data-testid="settings-legalName"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-paper-2">Nome Fantasia</label>
          <input
            value={tradeName}
            onChange={(e) => setTradeName(e.target.value)}
            placeholder="Ex: Padaria do Zé"
            className="input-base"
            data-testid="settings-tradeName"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-paper-2">CNPJ / CPF</label>
          <input
            value={taxId}
            onChange={(e) => setTaxId(e.target.value)}
            placeholder="00.000.000/0000-00"
            className="input-base"
            data-testid="settings-taxId"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-paper-2">Tipo de Negócio *</label>
          <select
            value={businessType}
            onChange={(e) => setBusinessType(e.target.value as BusinessType)}
            className="input-base"
            data-testid="settings-businessType"
          >
            {Object.entries(BUSINESS_TYPE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="mt-6 flex justify-end">
        <button
          onClick={save}
          disabled={busy}
          className="btn-primary"
          data-testid="settings-save"
        >
          <Save className="h-4 w-4" />
          {busy ? 'Salvando...' : 'Salvar alterações'}
        </button>
      </div>
    </div>
  )
}

// =================================================================
// Branches Tab
// =================================================================

function BranchesTab({ onToast }: { onToast: (kind: 'ok' | 'err', msg: string) => void }) {
  const fetch = useFetch(KEY_BRANCHES, () => settingsApi.listBranches(), { ttl: 30_000 })
  const { data, mutate, isLoading, error } = fetch

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<SettingsBranch | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<SettingsBranch | null>(null)
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')

  const branches = data?.items ?? []

  useEffect(() => {
    if (!formOpen && !confirmDelete) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [formOpen, confirmDelete])

  useEffect(() => {
    if (editing) setName(editing.name)
    else setName('')
  }, [editing])

  const openCreate = () => {
    setEditing(null)
    setName('')
    setFormOpen(true)
  }

  const openEdit = (b: SettingsBranch) => {
    setEditing(b)
    setFormOpen(true)
  }

  const handleSave = async () => {
    if (!name.trim()) {
      onToast('err', 'Nome da filial é obrigatório')
      return
    }
    setBusy(true)
    try {
      if (editing) {
        await settingsApi.updateBranch(editing.id, { name: name.trim() })
        onToast('ok', 'Filial atualizada')
      } else {
        await settingsApi.createBranch({ name: name.trim() })
        onToast('ok', 'Filial criada')
      }
      setFormOpen(false)
      setName('')
      await mutate()
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Erro ao salvar')
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async () => {
    if (!confirmDelete) return
    setBusy(true)
    try {
      await settingsApi.deleteBranch(confirmDelete.id)
      onToast('ok', 'Filial excluída')
      setConfirmDelete(null)
      await mutate()
    } catch (err) {
      onToast('err', err instanceof Error ? err.message : 'Erro ao excluir')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-lg border border-line bg-bg-2">
      <div className="flex items-center justify-between border-b border-line p-4">
        <p className="text-sm text-paper-2">Gerencie as filiais/lojas do seu negócio.</p>
        <button
          onClick={openCreate}
          className="btn-primary"
          data-testid="settings-branches-new"
        >
          <Plus className="h-4 w-4" /> Nova filial
        </button>
      </div>

      {error && <div className="border-b border-crimson/30 bg-crimson/10 p-4 text-sm text-crimson">{error.message}</div>}

      {isLoading && branches.length === 0 ? (
        <div className="p-8 text-center text-sm text-paper-3">Carregando filiais...</div>
      ) : branches.length === 0 ? (
        <div className="p-12 text-center">
          <Store className="mx-auto mb-3 h-12 w-12 text-paper-4" />
          <h3 className="text-sm font-semibold text-paper">Nenhuma filial</h3>
          <p className="mt-1 text-sm text-paper-3">Crie a primeira filial para começar.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-bg-3 text-xs uppercase text-paper-3">
              <tr>
                <th className="px-4 py-3">Nome</th>
                <th className="px-4 py-3">ID</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {branches.map((b) => (
                <tr key={b.id} className="hover:bg-bg-3" data-testid={`settings-branch-row-${b.id}`}>
                  <td className="px-4 py-3 font-medium text-paper">{b.name}</td>
                  <td className="px-4 py-3 font-mono text-xs text-paper-3">{b.id.slice(0, 8)}…</td>
                  <td className="px-4 py-3 text-right">
                    <button onClick={() => openEdit(b)} className="rounded p-1 text-paper-3 hover:bg-bg-3 hover:text-paper" title="Editar">
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                    <button onClick={() => setConfirmDelete(b)} className="ml-1 rounded p-1 text-paper-3 hover:bg-crimson/10 hover:text-crimson" title="Excluir">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-bg/80 p-4">
          <div className="w-full max-w-md rounded-xl border border-line bg-bg-2 p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-paper">{editing ? 'Editar filial' : 'Nova filial'}</h2>
              <button onClick={() => setFormOpen(false)} className="rounded-md p-1 text-paper-3 hover:bg-bg-3">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-paper-2">Nome da filial *</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: Matriz, Filial Centro, Filial Zona Sul..."
                className="input-base"
                data-testid="settings-branch-name"
              />
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button onClick={() => setFormOpen(false)} disabled={busy} className="btn-ghost">Cancelar</button>
              <button
                onClick={handleSave}
                disabled={busy}
                className="btn-primary"
                data-testid="settings-branch-submit"
              >
                <Save className="h-4 w-4" /> {busy ? 'Salvando...' : editing ? 'Atualizar' : 'Criar filial'}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-bg/80 p-4">
          <div className="w-full max-w-md rounded-xl border border-line bg-bg-2 p-6">
            <div className="mb-4 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full border border-crimson/30 bg-crimson/10 text-crimson">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-paper">Excluir filial?</h3>
                <p className="text-sm text-paper-3">Esta ação não pode ser desfeita.</p>
              </div>
            </div>
            <div className="mb-6 rounded-lg border border-line bg-bg-3 p-3 text-sm">
              <div className="font-medium text-paper">{confirmDelete.name}</div>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmDelete(null)} disabled={busy} className="btn-ghost">Cancelar</button>
              <button onClick={handleDelete} disabled={busy} className="btn-danger" data-testid="settings-branches-delete-confirm">
                {busy ? 'Excluindo...' : 'Excluir filial'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
