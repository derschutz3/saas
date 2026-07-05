'use client'

/**
 * Página dedicada de Usuários.
 *
 * Aponta diretamente para a aba de Usuários de Configurações,
 * onde é possível criar, editar e excluir usuários, além de
 * definir quais módulos cada um terá acesso.
 */
import { useCallback, useState } from 'react'
import { Check, AlertTriangle, Users as UsersIcon } from 'lucide-react'
import UsersTab from '@/components/settings/users-tab'

export default function AdminUsersPage() {
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null)

  const showToast = useCallback((kind: 'ok' | 'err', msg: string) => {
    setToast({ kind, msg })
    window.setTimeout(() => setToast(null), 3000)
  }, [])

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold text-slate-900">
          <UsersIcon className="h-6 w-6 text-indigo-600" />
          Usuários
        </h1>
        <p className="text-sm text-slate-500">
          Gerencie usuários da empresa e defina quais módulos cada um terá acesso
        </p>
      </div>

      <UsersTab onToast={showToast} />

      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-lg px-4 py-3 text-sm shadow-lg ${
            toast.kind === 'ok' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
          }`}
        >
          {toast.kind === 'ok' ? <Check className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          {toast.msg}
        </div>
      )}
    </div>
  )
}
