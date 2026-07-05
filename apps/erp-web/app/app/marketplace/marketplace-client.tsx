'use client'

/**
 * Página de Marketplace Hub (Integrações de Marketplaces).
 *
 * Conecta/desconecta provedores (iFood, Rappi, 99Eats, Mercado Livre, Shopify, etc.),
 * mostra status, webhooks, eventos e métricas.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ShoppingBag, RefreshCw, Store, Check, X, Copy, Power, AlertTriangle,
  ExternalLink, Webhook, Activity, Settings, ChevronRight, Zap, Eye, EyeOff,
} from 'lucide-react'
import {
  integrationsApi, formatDateTime,
  type IntegrationProviderInfo, type IntegrationEvent, type IntegrationStats,
} from '@/lib/api/integrations'
import { useFetch } from '@/lib/use-fetch'

const KEY_PROVIDERS = 'integrations:providers:v1'
const KEY_STATS = 'integrations:stats:v1'
const KEY_EVENTS = 'integrations:events:v1'

type FilterTab = 'all' | 'connected' | 'available'

export default function MarketplacePage() {
  const providersFetch = useFetch(KEY_PROVIDERS, () => integrationsApi.providers(), { ttl: 5000 })
  const statsFetch = useFetch(KEY_STATS, () => integrationsApi.stats(), { ttl: 5000 })
  const eventsFetch = useFetch(KEY_EVENTS, () => integrationsApi.events({ limit: 50 }), { ttl: 5000 })

  const { mutate: mutateProviders } = providersFetch
  const { mutate: mutateStats } = statsFetch

  const [filter, setFilter] = useState<FilterTab>('all')
  const [connecting, setConnecting] = useState<IntegrationProviderInfo | null>(null)
  const [webhookFor, setWebhookFor] = useState<IntegrationProviderInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null)

  const providers: IntegrationProviderInfo[] = providersFetch.data?.providers ?? []
  const stats: IntegrationStats | undefined = statsFetch.data
  const events: IntegrationEvent[] = eventsFetch.data?.events ?? []

  const showToast = useCallback((kind: 'ok' | 'err', msg: string) => {
    setToast({ kind, msg })
    window.setTimeout(() => setToast(null), 3000)
  }, [])

  const filtered = useMemo(() => {
    if (filter === 'connected') return providers.filter((p) => p.connected)
    if (filter === 'available') return providers.filter((p) => !p.connected)
    return providers
  }, [providers, filter])

  const counts = useMemo(() => ({
    total: providers.length,
    connected: providers.filter((p) => p.connected).length,
    available: providers.filter((p) => !p.connected).length,
  }), [providers])

  useEffect(() => {
    if (!connecting && !webhookFor) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [connecting, webhookFor])

  const refresh = async () => {
    await Promise.all([mutateProviders(), mutateStats(), eventsFetch.mutate()])
    showToast('ok', 'Atualizado')
  }

  const handleConnect = async (provider: IntegrationProviderInfo, body: { apiKey?: string; apiSecret?: string; accessToken?: string; environment: 'sandbox' | 'production' }) => {
    setBusy(true)
    try {
      await integrationsApi.connect(provider.id, body)
      showToast('ok', `${provider.name} conectado em ${body.environment}`)
      setConnecting(null)
      await Promise.all([mutateProviders(), mutateStats()])
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Erro ao conectar')
    } finally {
      setBusy(false)
    }
  }

  const handleDisconnect = async (provider: IntegrationProviderInfo) => {
    if (!confirm(`Desconectar ${provider.name}? Os webhooks serão desativados.`)) return
    setBusy(true)
    try {
      await integrationsApi.disconnect(provider.id)
      showToast('ok', `${provider.name} desconectado`)
      await Promise.all([mutateProviders(), mutateStats()])
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Erro ao desconectar')
    } finally {
      setBusy(false)
    }
  }

  const handleSync = async (provider: IntegrationProviderInfo) => {
    setBusy(true)
    try {
      await integrationsApi.sync(provider.id)
      showToast('ok', `Sync de ${provider.name} iniciado`)
      await Promise.all([mutateStats(), eventsFetch.mutate()])
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Erro no sync')
    } finally {
      setBusy(false)
    }
  }

  const handleShowWebhook = async (provider: IntegrationProviderInfo) => {
    setWebhookFor(provider)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold text-paper">
            <Store className="h-6 w-6 text-accent" />
            Marketplace Hub
          </h1>
          <p className="text-sm text-paper-3">Gerencie as integrações com marketplaces e plataformas</p>
        </div>
        <button
          onClick={refresh}
          disabled={busy}
          className="btn-ghost"
          data-testid="marketplace-refresh"
        >
          <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
          Atualizar
        </button>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <KpiCard label="Providers" value={String(counts.total)} icon={Store} tone="slate" />
        <KpiCard label="Conectados" value={String(counts.connected)} icon={Zap} tone="emerald" />
        <KpiCard label="Eventos processados" value={String(stats?.totalProcessed ?? 0)} icon={Activity} tone="indigo" />
        <KpiCard label="Falhas" value={String(stats?.totalFailed ?? 0)} icon={AlertTriangle} tone="rose" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <FilterTab active={filter === 'all'} onClick={() => setFilter('all')}>Todos ({counts.total})</FilterTab>
        <FilterTab active={filter === 'connected'} onClick={() => setFilter('connected')}>Conectados ({counts.connected})</FilterTab>
        <FilterTab active={filter === 'available'} onClick={() => setFilter('available')}>Disponíveis ({counts.available})</FilterTab>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((p) => (
          <ProviderCard
            key={p.id}
            provider={p}
            busy={busy}
            onConnect={() => setConnecting(p)}
            onDisconnect={() => handleDisconnect(p)}
            onSync={() => handleSync(p)}
            onWebhook={() => handleShowWebhook(p)}
          />
        ))}
      </div>

      {filtered.length === 0 && (
        <div className="card p-12 text-center">
          <Store className="mx-auto mb-3 h-10 w-10 text-paper-3" />
          <div className="text-sm font-semibold text-paper">Nenhum marketplace neste filtro</div>
          <div className="mt-1 text-xs text-paper-3">Tente outro filtro para ver os canais disponíveis</div>
        </div>
      )}

      <EventsPanel
        events={events}
        loading={eventsFetch.isLoading}
        onRetry={async (id) => {
          setBusy(true)
          try {
            await integrationsApi.retryDeadLetter(id)
            showToast('ok', 'Evento reenfileirado')
            await eventsFetch.mutate()
          } catch (err) {
            showToast('err', err instanceof Error ? err.message : 'Erro ao reprocessar')
          } finally {
            setBusy(false)
          }
        }}
        busy={busy}
      />

      {connecting && (
        <ConnectModal
          provider={connecting}
          busy={busy}
          onClose={() => setConnecting(null)}
          onSubmit={handleConnect}
        />
      )}

      {webhookFor && (
        <WebhookModal
          provider={webhookFor}
          onClose={() => setWebhookFor(null)}
        />
      )}

      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-lg border px-4 py-3 text-sm ${
            toast.kind === 'ok' ? 'border-emerald/40 bg-emerald/10 text-emerald' : 'border-crimson/40 bg-crimson/10 text-crimson'
          }`}
        >
          {toast.kind === 'ok' ? <Check className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          {toast.msg}
        </div>
      )}
    </div>
  )
}

// =================================================================
// Subcomponentes
// =================================================================

function KpiCard({ label, value, icon: Icon, tone }: { label: string; value: string; icon: typeof Store; tone: 'slate' | 'emerald' | 'indigo' | 'rose' }) {
  const tones = {
    slate: 'bg-bg-3 text-paper-3',
    emerald: 'bg-emerald/10 text-emerald',
    indigo: 'bg-accent/15 text-accent-2',
    rose: 'bg-crimson/10 text-crimson',
  } as const
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wide text-paper-3">{label}</span>
        <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${tones[tone]}`}>
          <Icon className="h-4 w-4" />
        </div>
      </div>
      <div className="mt-2 text-2xl font-semibold text-paper">{value}</div>
    </div>
  )
}

function FilterTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
        active
          ? 'border-accent/40 bg-accent/10 text-accent-2'
          : 'border-line bg-bg-2 text-paper-2 hover:bg-bg-3'
      }`}
    >
      {children}
    </button>
  )
}

function ProviderCard({
  provider, busy, onConnect, onDisconnect, onSync, onWebhook,
}: {
  provider: IntegrationProviderInfo
  busy: boolean
  onConnect: () => void
  onDisconnect: () => void
  onSync: () => void
  onWebhook: () => void
}) {
  const capLabels: Record<string, string> = {
    orders_read: 'Pedidos',
    orders_update: 'Atualizar',
    catalog_sync: 'Catálogo',
    inventory_sync: 'Estoque',
    payments_read: 'Pagamentos',
    payments_write: 'Cobrança',
    webhooks: 'Webhooks',
  }
  return (
    <div className="card flex flex-col p-5" data-testid={`marketplace-card-${provider.id}`}>
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-3">
          <div
            className="flex h-12 w-12 items-center justify-center rounded-xl text-2xl"
            style={{ background: `${provider.color}15`, color: provider.color }}
          >
            {provider.icon}
          </div>
          <div>
            <div className="font-semibold text-paper">{provider.name}</div>
            <div className="text-xs text-paper-3">{provider.description}</div>
          </div>
        </div>
        {provider.connected ? (
          <span className="pill pill-emerald">
            <Power className="h-3 w-3" />
            {provider.status ?? 'conectado'}
          </span>
        ) : (
          <span className="pill pill-muted">
            <Power className="h-3 w-3" />
            offline
          </span>
        )}
      </div>
      <div className="mt-4 flex flex-wrap gap-1.5">
        {provider.capabilities.map((cap) => (
          <span key={cap} className="rounded border border-line bg-bg-3 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-paper-2">
            {capLabels[cap] ?? cap}
          </span>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {provider.connected ? (
          <>
            <button
              onClick={onSync}
              disabled={busy}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-bg-2 px-2.5 py-1.5 text-xs font-medium text-paper hover:bg-bg-3 disabled:opacity-50"
              data-testid={`marketplace-sync-${provider.id}`}
            >
              <RefreshCw className="h-3 w-3" /> Sincronizar
            </button>
            <button
              onClick={onWebhook}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-bg-2 px-2.5 py-1.5 text-xs font-medium text-paper hover:bg-bg-3"
              data-testid={`marketplace-webhook-${provider.id}`}
            >
              <Webhook className="h-3 w-3" /> Webhook
            </button>
            <button
              onClick={onDisconnect}
              disabled={busy}
              className="ml-auto inline-flex items-center gap-1 rounded-md border border-crimson/30 bg-crimson/10 px-2.5 py-1.5 text-xs font-medium text-crimson hover:bg-crimson/20 disabled:opacity-50"
              data-testid={`marketplace-disconnect-${provider.id}`}
            >
              <X className="h-3 w-3" /> Desconectar
            </button>
          </>
        ) : (
          <button
            onClick={onConnect}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1.5 text-xs font-semibold text-bg hover:bg-accent-2 disabled:opacity-50"
            data-testid={`marketplace-connect-${provider.id}`}
          >
            <Power className="h-3 w-3" /> Conectar
          </button>
        )}
      </div>
    </div>
  )
}

function ConnectModal({
  provider, busy, onClose, onSubmit,
}: {
  provider: IntegrationProviderInfo
  busy: boolean
  onClose: () => void
  onSubmit: (p: IntegrationProviderInfo, body: { apiKey?: string; apiSecret?: string; accessToken?: string; environment: 'sandbox' | 'production' }) => Promise<void>
}) {
  const [apiKey, setApiKey] = useState('')
  const [apiSecret, setApiSecret] = useState('')
  const [environment, setEnvironment] = useState<'sandbox' | 'production'>('sandbox')
  const [showSecret, setShowSecret] = useState(false)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-bg/80 p-4" data-testid="marketplace-connect-modal">
      <div className="card-elevated w-full max-w-md p-6">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div
              className="flex h-10 w-10 items-center justify-center rounded-lg text-xl"
              style={{ background: `${provider.color}15`, color: provider.color }}
            >
              {provider.icon}
            </div>
            <div>
              <h2 className="text-lg font-semibold text-paper">Conectar {provider.name}</h2>
              <p className="text-xs text-paper-3">Autenticação: {provider.authType === 'oauth2' ? 'OAuth2' : 'API Key'}</p>
            </div>
          </div>
          <button onClick={onClose} className="btn-icon p-1">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-3">
          {provider.authType === 'apikey' ? (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium text-paper-2">API Key *</label>
                <input
                  type="text"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="pk_live_..."
                  className="input-base"
                  data-testid="marketplace-apikey"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-paper-2">API Secret</label>
                <div className="relative">
                  <input
                    type={showSecret ? 'text' : 'password'}
                    value={apiSecret}
                    onChange={(e) => setApiSecret(e.target.value)}
                    placeholder="sk_live_..."
                    className="input-base pr-9"
                  />
                  <button type="button" onClick={() => setShowSecret((s) => !s)} className="absolute right-2 top-1/2 -translate-y-1/2 text-paper-3 hover:text-paper">
                    {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div>
              <label className="mb-1 block text-xs font-medium text-paper-2">Access Token</label>
              <input
                type="text"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="ya29...."
                className="input-base"
              />
              <p className="mt-1 text-xs text-paper-3">Em produção, redirecionar para OAuth flow do provider.</p>
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-paper-2">Ambiente</label>
            <select
              value={environment}
              onChange={(e) => setEnvironment(e.target.value as 'sandbox' | 'production')}
              className="input-base"
            >
              <option value="sandbox">Sandbox (testes)</option>
              <option value="production">Produção (real)</option>
            </select>
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="btn-ghost">Cancelar</button>
          <button
            onClick={() => onSubmit(provider, { apiKey: apiKey.trim() || undefined, apiSecret: apiSecret.trim() || undefined, environment })}
            disabled={busy || !apiKey.trim()}
            className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-semibold text-bg hover:bg-accent-2 disabled:opacity-50"
            data-testid="marketplace-connect-submit"
          >
            <Power className="h-4 w-4" />
            {busy ? 'Conectando...' : 'Conectar'}
          </button>
        </div>
      </div>
    </div>
  )
}

function WebhookModal({ provider, onClose }: { provider: IntegrationProviderInfo; onClose: () => void }) {
  const [info, setInfo] = useState<{ webhookUrl: string; instructions: Record<string, unknown> } | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    integrationsApi.webhookUrl(provider.id).then(setInfo).catch(() => setInfo(null))
  }, [provider.id])

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // ignore
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-bg/80 p-4">
      <div className="card-elevated w-full max-w-lg p-6">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div
              className="flex h-10 w-10 items-center justify-center rounded-lg text-xl"
              style={{ background: `${provider.color}15`, color: provider.color }}
            >
              {provider.icon}
            </div>
            <div>
              <h2 className="text-lg font-semibold text-paper">Webhook {provider.name}</h2>
              <p className="text-xs text-paper-3">URL para receber eventos em tempo real</p>
            </div>
          </div>
          <button onClick={onClose} className="btn-icon p-1">
            <X className="h-5 w-5" />
          </button>
        </div>
        {info ? (
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-paper-2">URL pública</label>
              <div className="flex items-center gap-2 rounded-lg border border-line bg-bg-3 p-2">
                <code className="flex-1 truncate font-mono text-xs text-paper">{info.webhookUrl}</code>
                <button
                  onClick={() => copy(info.webhookUrl)}
                  className="rounded p-1 text-paper-3 hover:bg-bg-2 hover:text-paper"
                  title="Copiar"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-paper-2">Headers esperados</label>
              <pre className="overflow-auto rounded-lg border border-line bg-bg-3 p-3 text-xs text-paper-2">
{`Content-Type: application/json
X-Tenant-Id: <seu-tenant-id>`}
              </pre>
            </div>
            <div className="rounded-lg border border-gold/30 bg-gold/10 p-3 text-xs text-gold">
              <strong className="text-paper">Importante:</strong> configure esta URL no painel do {provider.name} e utilize o
              <code className="mx-1 rounded bg-gold/20 px-1 text-paper">webhookSecret</code> gerado para validar a assinatura.
            </div>
          </div>
        ) : (
          <div className="py-8 text-center text-sm text-paper-3">Carregando...</div>
        )}
        <div className="mt-6 flex justify-end">
          <button onClick={onClose} className="btn-ghost">Fechar</button>
        </div>
      </div>
    </div>
  )
}

function EventsPanel({
  events, loading, onRetry, busy,
}: {
  events: IntegrationEvent[]
  loading: boolean
  onRetry: (id: string) => void
  busy: boolean
}) {
  return (
    <div className="card">
      <div className="flex items-center justify-between border-b border-line p-4">
        <h2 className="flex items-center gap-2 text-base font-semibold text-paper">
          <Activity className="h-4 w-4 text-paper-3" />
          Eventos recentes
        </h2>
        <span className="text-xs text-paper-3">{events.length} evento(s)</span>
      </div>
      {loading && events.length === 0 ? (
        <div className="p-8 text-center text-sm text-paper-3">Carregando eventos...</div>
      ) : events.length === 0 ? (
        <div className="p-8 text-center text-sm text-paper-3">Nenhum evento registrado ainda.</div>
      ) : (
        <div className="max-h-96 overflow-y-auto">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-bg-3 text-xs uppercase text-paper-3">
              <tr>
                <th className="px-4 py-2">Provider</th>
                <th className="px-4 py-2">Evento</th>
                <th className="px-4 py-2">Recebido</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {events.map((e) => (
                <tr key={e.id} className="hover:bg-bg-3">
                  <td className="px-4 py-2 text-xs">{e.provider}</td>
                  <td className="px-4 py-2 text-xs font-medium text-paper-2">{e.eventType}</td>
                  <td className="px-4 py-2 text-xs text-paper-3">{formatDateTime(e.receivedAt)}</td>
                  <td className="px-4 py-2 text-xs">
                    <span className={`inline-flex items-center rounded-full border px-1.5 py-0.5 ${
                      e.status === 'processed' ? 'border-emerald/40 bg-emerald/10 text-emerald'
                      : e.status === 'failed' ? 'border-crimson/30 bg-crimson/10 text-crimson'
                      : e.status === 'dead_letter' ? 'border-crimson/30 bg-crimson/10 text-crimson'
                      : 'border-gold/30 bg-gold/10 text-gold'
                    }`}>
                      {e.status}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-right">
                    {e.status === 'dead_letter' && (
                      <button
                        onClick={() => onRetry(e.id)}
                        disabled={busy}
                        className="rounded p-1 text-crimson hover:bg-crimson/10"
                        title="Reprocessar"
                      >
                        <RefreshCw className="h-3 w-3" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
