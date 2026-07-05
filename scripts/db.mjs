import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import crypto from 'node:crypto'
import pg from 'pg'

const command = process.argv[2] ?? 'migrate'

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) {
  console.error('DATABASE_URL não configurada')
  console.error('Exemplo: export DATABASE_URL=postgresql://user:pass@ep-xxx.region.aws.neon.tech/garciat?sslmode=require')
  process.exit(1)
}

// Neon (e outros serverless Postgres) exigem SSL.
// Detectamos pelo host ou variável explícita.
const isNeon = databaseUrl.includes('.neon.tech')
const useSsl = isNeon || (process.env.PGSSLMODE ?? '').toLowerCase() === 'require' || process.env.NEON === 'true'
const rejectUnauthorized = (process.env.PGSSLMODE ?? '').toLowerCase() === 'verify-full'

const pool = new pg.Pool({
  connectionString: databaseUrl,
  ssl: useSsl ? { rejectUnauthorized } : undefined,
  keepAlive: true,
  application_name: 'garciat-cli',
})

const ensureMigrationsTable = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `)
}

const listMigrationFiles = async () => {
  const dir = path.resolve(process.cwd(), 'migrations')
  const entries = await fs.readdir(dir, { withFileTypes: true })
  return entries
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.sql'))
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name, filePath: path.join(dir, name) }))
}

const getExecuted = async () => {
  const res = await pool.query('SELECT name FROM schema_migrations')
  return new Set(res.rows.map((r) => r.name))
}

const runSqlFile = async (filePath) => {
  const sql = await fs.readFile(filePath, 'utf8')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(sql)
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

const migrate = async () => {
  await ensureMigrationsTable()
  const files = await listMigrationFiles()
  const executed = await getExecuted()

  for (const f of files) {
    if (executed.has(f.name)) continue
    process.stdout.write(`aplicando: ${f.name}... `)
    try {
      await runSqlFile(f.filePath)
      await pool.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f.name])
      console.log('ok')
    } catch (err) {
      console.log('ERRO')
      console.error(err.message)
      throw err
    }
  }
  console.log(`migrations: ${files.length - executed.size} novas aplicadas (${files.length} total)`)
}

const seed = async () => {
  const exists = await pool.query("SELECT 1 FROM tenants WHERE name = 'Depósito Demo' LIMIT 1")
  if (exists.rowCount && exists.rowCount > 0) {
    console.log('seed: tenant demo já existe (skip)')
    return
  }

  const { hashPassword } = await import('../api/shared/security.js')
  const tenantId = crypto.randomUUID()
  const branchId = crypto.randomUUID()
  const ownerId = crypto.randomUUID()

  const ownerPwd = process.env.SEED_OWNER_PASSWORD ?? 'admin123'
  const ownerHash = await hashPassword(ownerPwd)

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])

    // ===== Tenant =====
    // business_type=delivery, enabled_modules conforme InMemoryStore seed
    await client.query(
      `
        INSERT INTO tenants(id, name, business_type, enabled_modules, legal_name, trade_name, tax_id)
        VALUES ($1, $2, 'delivery', $3::jsonb, $4, $5, $6)
      `,
      [
        tenantId,
        'Depósito Demo',
        JSON.stringify([
          'dashboard', 'orders', 'queue', 'marketplace', 'inventory',
          'purchases', 'customers', 'cash', 'fiscal', 'reports',
          'integrations', 'settings',
        ]),
        'Depósito Demo Bebidas LTDA',
        'Depósito Demo',
        '12.345.678/0001-90',
      ],
    )

    // ===== Branch =====
    await client.query(
      'INSERT INTO branches(id, tenant_id, name) VALUES ($1, $2, $3)',
      [branchId, tenantId, 'Matriz'],
    )

    // ===== Owner user =====
    await client.query(
      `
        INSERT INTO users(id, tenant_id, branch_id, name, email, role, password_salt, password_hash, active)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true)
      `,
      [ownerId, tenantId, branchId, 'Admin Demo', 'admin@demo.com', 'OWNER', ownerHash.salt, ownerHash.hash],
    )

    // ===== Units =====
    const units = [
      { code: 'un', label: 'Unidade' },
      { code: 'cx12', label: 'Caixa (12)' },
      { code: 'fd6', label: 'Fardo (6)' },
    ]
    for (const u of units) {
      await client.query('INSERT INTO units(tenant_id, code, label) VALUES ($1,$2,$3)', [tenantId, u.code, u.label])
    }

    // ===== Categories (tenant + sistema) =====
    const cats = [
      { name: 'Cervejas', color: '#f59e0b', icon: 'Beer', pos: 0 },
      { name: 'Refrigerantes', color: '#ef4444', icon: 'CupSoda', pos: 1 },
      { name: 'Águas', color: '#0ea5e9', icon: 'Droplet', pos: 2 },
    ]
    const catIds = new Map()
    for (const c of cats) {
      const id = crypto.randomUUID()
      catIds.set(c.name, id)
      await client.query(
        `
          INSERT INTO categories(id, tenant_id, name, color, icon, position, is_system)
          VALUES ($1, $2, $3, $4, $5, $6, false)
        `,
        [id, tenantId, c.name, c.color, c.icon, c.pos],
      )
    }

    // ===== Products =====
    const products = [
      { sku: 'HEINEKEN-350', name: 'Heineken Lata 350ml', baseUnit: 'un', category: 'Cervejas' },
      { sku: 'BRAHMA-350', name: 'Brahma Lata 350ml', baseUnit: 'un', category: 'Cervejas' },
      { sku: 'COCA-2L', name: 'Coca-Cola 2L', baseUnit: 'un', category: 'Refrigerantes' },
      { sku: 'AGUA-500', name: 'Água Mineral 500ml', baseUnit: 'un', category: 'Águas' },
    ]

    const productRows = []
    for (const p of products) {
      const id = crypto.randomUUID()
      productRows.push({ ...p, id })
      await client.query(
        `
          INSERT INTO products(id, tenant_id, sku, name, base_unit, category_id, active, average_cost_cents)
          VALUES ($1,$2,$3,$4,$5,$6,true,$7)
        `,
        [
          id, tenantId, p.sku, p.name, p.baseUnit,
          catIds.get(p.category) ?? null,
          p.sku === 'AGUA-500' ? 120 : p.sku === 'COCA-2L' ? 600 : 380, // CMV inicial
        ],
      )
    }

    const beerIds = productRows.filter((p) => p.sku === 'HEINEKEN-350' || p.sku === 'BRAHMA-350').map((p) => p.id)
    for (const productId of beerIds) {
      await client.query(
        'INSERT INTO unit_conversions(tenant_id, product_id, unit_code, factor_to_base) VALUES ($1,$2,$3,$4)',
        [tenantId, productId, 'cx12', 12],
      )
      await client.query(
        'INSERT INTO unit_conversions(tenant_id, product_id, unit_code, factor_to_base) VALUES ($1,$2,$3,$4)',
        [tenantId, productId, 'fd6', 6],
      )
    }

    const channels = ['WHATSAPP', 'DELIVERY', 'CATALOGO', 'BALCAO']
    for (const p of productRows) {
      const base = p.sku === 'COCA-2L' ? 1200 : p.sku === 'AGUA-500' ? 250 : 600
      const delivery = Math.round(base * 1.08)
      const catalogo = Math.round(base * 1.03)
      const balcao = Math.round(base * 0.92)

      const priceByChannel = {
        WHATSAPP: base,
        DELIVERY: delivery,
        CATALOGO: catalogo,
        BALCAO: balcao,
      }

      for (const ch of channels) {
        await client.query(
          'INSERT INTO prices(tenant_id, product_id, channel, unit_code, price_cents) VALUES ($1,$2,$3,$4,$5)',
          [tenantId, p.id, ch, 'un', priceByChannel[ch]],
        )
      }

      const isBeer = beerIds.includes(p.id)
      if (isBeer) {
        const cx12 = base * 12 - 300
        const fd6 = base * 6 - 120

        const cx = { WHATSAPP: cx12, DELIVERY: cx12 + 150, CATALOGO: cx12 + 60, BALCAO: cx12 - 100 }
        const fd = { WHATSAPP: fd6, DELIVERY: fd6 + 60, CATALOGO: fd6 + 30, BALCAO: fd6 - 40 }

        for (const ch of channels) {
          await client.query(
            'INSERT INTO prices(tenant_id, product_id, channel, unit_code, price_cents) VALUES ($1,$2,$3,$4,$5)',
            [tenantId, p.id, ch, 'cx12', cx[ch]],
          )
          await client.query(
            'INSERT INTO prices(tenant_id, product_id, channel, unit_code, price_cents) VALUES ($1,$2,$3,$4,$5)',
            [tenantId, p.id, ch, 'fd6', fd[ch]],
          )
        }
      }

      const qty = p.sku === 'AGUA-500' ? 240 : p.sku === 'COCA-2L' ? 80 : 240
      await client.query(
        'INSERT INTO inventory_balances(tenant_id, branch_id, product_id, quantity_base) VALUES ($1,$2,$3,$4)',
        [tenantId, branchId, p.id, qty],
      )
    }

    // ===== Customers =====
    const customers = [
      { name: 'Bar do Zé', phone: '11999990001', address: 'Rua A, 123', lifecycle: 'active' },
      { name: 'Conveniência Central', phone: '11999990002', address: 'Av. B, 456', lifecycle: 'active' },
      { name: 'Cliente Delivery', phone: '11999990003', address: 'Rua C, 789', lifecycle: 'lead' },
    ]
    for (const c of customers) {
      await client.query(
        `
          INSERT INTO customers(tenant_id, name, phone, address, lifecycle, active, updated_at)
          VALUES ($1,$2,$3,$4,$5,true, NOW())
        `,
        [tenantId, c.name, c.phone, c.address, c.lifecycle],
      )
    }

    // ===== Suppliers =====
    const suppliers = [
      { name: 'Ambev S/A', document: '07.526.557/0001-00', email: 'b2b@ambev.com.br', phone: '1140000000', leadTimeDays: 3, paymentTerms: '30/45 DDL' },
      { name: 'Coca-Cola FEMSA', document: '34.110.732/0001-00', email: 'pedidos@cocafemsa.com.br', phone: '1140001111', leadTimeDays: 5, paymentTerms: '28/35 DDL' },
      { name: 'Água Mineral Cristal', document: '44.555.666/0001-77', email: 'comercial@cristal.com.br', phone: '1140002222', leadTimeDays: 7, paymentTerms: 'À vista' },
    ]
    for (const s of suppliers) {
      await client.query(
        `
          INSERT INTO suppliers(id, tenant_id, name, document, email, phone, lead_time_days, payment_terms, active)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true)
        `,
        [crypto.randomUUID(), tenantId, s.name, s.document, s.email, s.phone, s.leadTimeDays, s.paymentTerms],
      )
    }

    await client.query('COMMIT')
    console.log(`seed: ok (tenant=${tenantId}, owner=admin@demo.com / ${ownerPwd})`)
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

if (command === 'migrate') {
  await migrate()
  await pool.end()
  process.exit(0)
}

if (command === 'seed') {
  await migrate()
  await seed()
  await pool.end()
  process.exit(0)
}

if (command === 'status') {
  await ensureMigrationsTable()
  const files = await listMigrationFiles()
  const executed = await getExecuted()
  console.log('Migrations:')
  for (const f of files) {
    const ok = executed.has(f.name) ? '✓' : '…'
    console.log(`  ${ok} ${f.name}`)
  }
  await pool.end()
  process.exit(0)
}

console.error('Uso: node scripts/db.mjs migrate|seed|status')
await pool.end()
process.exit(1)
