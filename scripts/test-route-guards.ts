import http from 'http'

process.env.PURGE_ENABLED = 'false'
process.env.NODE_ENV = process.env.NODE_ENV ?? 'test'

let failed = 0
let passed = 0

function assert(cond: unknown, msg: string): void {
  if (cond) {
    console.log(`  ✓ ${msg}`)
    passed++
  } else {
    console.log(`  ✗ FAILED: ${msg}`)
    failed++
  }
}

async function startServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const { default: app } = await import('../api/app.ts')
  const server = http.createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  const baseUrl = `http://127.0.0.1:${port}`
  const close = async () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
  return { baseUrl, close }
}

async function api(baseUrl: string, method: string, path: string, token?: string, body?: unknown): Promise<{ status: number; data: unknown }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data: unknown = await res.json().catch(() => ({}))
  return { status: res.status, data }
}

async function main(): Promise<void> {
  const srv = await startServer()
  try {
    console.log('=== ROUTE GUARDS — SECURITY ===\n')

    const modulesNoAuth = await api(srv.baseUrl, 'GET', '/api/v1/modules/current')
    assert(modulesNoAuth.status === 401, `modules/current exige auth (got ${modulesNoAuth.status})`)

    const integrationsNoAuth = await api(srv.baseUrl, 'GET', '/integrations/providers')
    assert(integrationsNoAuth.status === 401, `integrations/providers exige auth (got ${integrationsNoAuth.status})`)

    const login = await api(srv.baseUrl, 'POST', '/api/v1/auth/login', undefined, { email: 'admin@demo.com', password: 'admin123' })
    assert(login.status === 200, `login OK (status ${login.status})`)
    const token = (login.data as { token?: string }).token
    assert(typeof token === 'string' && token.length > 50, 'token JWT retornado')
    if (!token || typeof token !== 'string') {
      process.exit(1)
    }

    const modulesAuthed = await api(srv.baseUrl, 'GET', '/api/v1/modules/current', token)
    assert(modulesAuthed.status === 200, `modules/current funciona com auth (got ${modulesAuthed.status})`)
    const modulesAuthedData = modulesAuthed.data as { tenantId?: string; enabledModules?: unknown }
    assert(typeof modulesAuthedData.tenantId === 'string' && modulesAuthedData.tenantId.length > 5, 'modules/current retorna tenantId')
    assert(Array.isArray(modulesAuthedData.enabledModules), 'modules/current retorna enabledModules[]')

    const setBusinessType = await api(srv.baseUrl, 'POST', '/api/v1/modules/set-business-type', token, { businessType: 'retail' })
    assert(setBusinessType.status === 200, `modules/set-business-type OK (got ${setBusinessType.status})`)

    const connect = await api(srv.baseUrl, 'POST', '/integrations/connect/ifood', token, { accessToken: 'test-access-token', environment: 'sandbox' })
    assert(connect.status === 200, `integrations/connect exige auth e funciona (got ${connect.status})`)

    const connections = await api(srv.baseUrl, 'GET', '/integrations/connections', token)
    assert(connections.status === 200, `integrations/connections OK (got ${connections.status})`)
    const connItems = (connections.data as { connections?: Array<{ provider: string }> }).connections ?? []
    assert(connItems.some((c) => c.provider === 'ifood'), 'integrations/connections inclui ifood após connect')

    console.log(`\n=== RESULTADO: ${passed} passed, ${failed} failed ===`)
    if (failed > 0) process.exit(1)
  } finally {
    await srv.close()
  }
}

main().catch((err) => {
  console.error('Erro fatal:', err)
  process.exit(1)
})
