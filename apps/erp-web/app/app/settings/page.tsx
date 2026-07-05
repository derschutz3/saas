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
          className={`fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-lg px-4 py-3 text-sm shadow-lg ${
            toast.kind === 'ok' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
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
          ? 'border-indigo-600 text-indigo-700'
          : 'border-transparent text-slate-600 hover:text-slate-900'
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

  if (isLoading) return <div className="text-sm text-slate-500">Carregando...</div>
  if (error) return <div className="text-sm text-rose-600">Erro: {error.message}</div>
  if (!data) return null

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="mb-1 text-base font-semibold text-slate-900">Dados da Empresa</h2>
      <p className="mb-6 text-sm text-slate-500">O tipo de negócio ajusta módulos e layouts disponíveis no sistema.</p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">Razão Social</label>
          <input
            value={legalName}
            onChange={(e) => setLegalName(e.target.value)}
            placeholder="Ex: Empresa LTDA"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            data-testid="settings-legalName"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">Nome Fantasia</label>
          <input
            value={tradeName}
            onChange={(e) => setTradeName(e.target.value)}
            placeholder="Ex: Padaria do Zé"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            data-testid="settings-tradeName"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">CNPJ / CPF</label>
          <input
            value={taxId}
            onChange={(e) => setTaxId(e.target.value)}
            placeholder="00.000.000/0000-00"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            data-testid="settings-taxId"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-700">Tipo de Negócio *</label>
          <select
            value={businessType}
            onChange={(e) => setBusinessType(e.target.value as BusinessType)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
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
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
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
    <div className="rounded-lg border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-200 p-4">
        <p className="text-sm text-slate-600">Gerencie as filiais/lojas do seu negócio.</p>
        <button
          onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          data-testid="settings-branches-new"
        >
          <Plus className="h-4 w-4" /> Nova filial
        </button>
      </div>

      {error && <div className="border-b border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{error.message}</div>}

      {isLoading && branches.length === 0 ? (
        <div className="p-8 text-center text-sm text-slate-500">Carregando filiais...</div>
      ) : branches.length === 0 ? (
        <div className="p-12 text-center">
          <Store className="mx-auto mb-3 h-12 w-12 text-slate-300" />
          <h3 className="text-sm font-semibold text-slate-900">Nenhuma filial</h3>
          <p className="mt-1 text-sm text-slate-500">Crie a primeira filial para começar.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Nome</th>
                <th className="px-4 py-3">ID</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {branches.map((b) => (
                <tr key={b.id} className="hover:bg-slate-50" data-testid={`settings-branch-row-${b.id}`}>
                  <td className="px-4 py-3 font-medium text-slate-900">{b.name}</td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-500">{b.id.slice(0, 8)}…</td>
                  <td className="px-4 py-3 text-right">
                    <button onClick={() => openEdit(b)} className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-700" title="Editar">
                      <Edit2 className="h-3.5 w-3.5" />
                    </button>
                    <button onClick={() => setConfirmDelete(b)} className="ml-1 rounded p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-700" title="Excluir">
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">{editing ? 'Editar filial' : 'Nova filial'}</h2>
              <button onClick={() => setFormOpen(false)} className="rounded-md p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Nome da filial *</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: Matriz, Filial Centro, Filial Zona Sul..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                data-testid="settings-branch-name"
              />
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button onClick={() => setFormOpen(false)} disabled={busy} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Cancelar</button>
              <button
                onClick={handleSave}
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                data-testid="settings-branch-submit"
              >
                <Save className="h-4 w-4" /> {busy ? 'Salvando...' : editing ? 'Atualizar' : 'Criar filial'}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-100 text-rose-600">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900">Excluir filial?</h3>
                <p className="text-sm text-slate-500">Esta ação não pode ser desfeita.</p>
              </div>
            </div>
            <div className="mb-6 rounded-lg bg-slate-50 p-3 text-sm">
              <div className="font-medium text-slate-900">{confirmDelete.name}</div>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmDelete(null)} disabled={busy} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Cancelar</button>
              <button onClick={handleDelete} disabled={busy} className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50" data-testid="settings-branches-delete-confirm">
                {busy ? 'Excluindo...' : 'Excluir filial'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
