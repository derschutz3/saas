import { cn } from '@/lib/utils'
import { useSessionStore } from '@/stores/sessionStore'
import type { ReactNode } from 'react'
import {
  Boxes,
  ClipboardList,
  CreditCard,
  FileText,
  Gauge,
  LogOut,
  Package,
  Settings,
} from 'lucide-react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'

const NavItem = (props: { to: string; label: string; icon: ReactNode }) => {
  return (
    <NavLink
      to={props.to}
      className={({ isActive }) =>
        cn(
          'group flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors duration-150',
          isActive
            ? 'bg-app-primary/15 text-app-primary'
            : 'text-app-muted hover:bg-app-s2 hover:text-app-text',
        )
      }
    >
      {({ isActive }) => (
        <>
          <span
            className={cn(
              isActive ? 'text-app-primary' : 'text-app-faint group-hover:text-app-muted',
            )}
          >
            {props.icon}
          </span>
          <span className="truncate">{props.label}</span>
        </>
      )}
    </NavLink>
  )
}

export default function AppShell() {
  const me = useSessionStore((s) => s.me)
  const clear = useSessionStore((s) => s.clear)
  const navigate = useNavigate()

  return (
    <div className="ui-shell flex min-h-dvh">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-app-border bg-app-s1 md:flex">
        <div className="flex items-center gap-3 px-4 py-4">
          <div className="grid size-9 place-items-center rounded-lg bg-app-primary text-white">
            <Boxes className="size-5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold tracking-tight text-app-text">Garciat</div>
            <div className="truncate text-xs text-app-muted">{me?.name ?? 'Sessão'}</div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-2">
          <div className="px-2 pb-2 pt-3 text-[11px] font-semibold uppercase tracking-wider text-app-faint">
            Operação
          </div>
          <div className="space-y-1">
            <NavItem to="/app/dashboard" label="Dashboard" icon={<Gauge className="size-4" />} />
            <NavItem to="/app/orders/new" label="Pedido rápido" icon={<ClipboardList className="size-4" />} />
            <NavItem to="/app/orders/queue" label="Fila de pedidos" icon={<Package className="size-4" />} />
            <NavItem to="/app/inventory" label="Estoque" icon={<Boxes className="size-4" />} />
            <NavItem to="/app/finance/cash" label="Caixa" icon={<CreditCard className="size-4" />} />
            <NavItem to="/app/fiscal/monitor" label="Monitor fiscal" icon={<FileText className="size-4" />} />
          </div>

          <div className="px-2 pb-2 pt-6 text-[11px] font-semibold uppercase tracking-wider text-app-faint">
            Administração
          </div>
          <div className="space-y-1">
            <NavItem to="/app/admin/master-data" label="Cadastros" icon={<Settings className="size-4" />} />
          </div>
        </nav>

        <div className="border-t border-app-border p-3">
          <button
            type="button"
            onClick={() => {
              clear()
              navigate('/login')
            }}
            className="ui-btn ui-btn-ghost w-full justify-start text-app-muted"
          >
            <LogOut className="size-4" />
            Sair
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col md:pl-64">
        <header className="sticky top-0 z-20 flex items-center justify-between gap-4 border-b border-app-border bg-app-bg px-6 py-4">
          <div className="min-w-0">
            <div className="truncate text-xs text-app-muted">
              Tenant {me?.tenantId?.slice(0, 8) ?? '—'} · Filial {me?.branchId?.slice(0, 8) ?? '—'}
            </div>
            <div className="truncate text-2xl font-semibold tracking-tight text-app-text">Operação</div>
          </div>
          <div className="flex items-center gap-2 rounded-lg border border-app-border bg-app-s1 px-3 py-2 text-xs text-app-muted">
            <span className="inline-flex size-2 rounded-full bg-app-success" />
            <span className="truncate">Ambiente de demonstração</span>
          </div>
        </header>

        <main className="min-w-0 flex-1 p-6">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
