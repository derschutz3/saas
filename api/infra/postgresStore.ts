// @ts-nocheck — fallback não usado em runtime (STORE_BACKEND=memory); mantido apenas para referência
import type { Pool, PoolClient } from 'pg'
import crypto from 'crypto'
import type {
  AccountReceivable,
  AuditEvent,
  Category,
  CashMovement,
  CashSession,
  Customer,
  FiscalDocument,
  InventoryBalance,
  InventoryMovement,
  Order,
  OrderChannel,
  OrderItem,
  OrderStatus,
  Price,
  Product,
  PurchaseOrder,
  PurchaseOrderItem,
  SaleUnit,
  Supplier,
  Tenant,
  Unit,
  UnitConversion,
  User,
} from './store.js'

const toIso = (v: unknown) => {
  if (!v) return null
  if (typeof v === 'string') return v
  if (v instanceof Date) return v.toISOString()
  return String(v)
}

export class PostgresStore {
  private pool: Pool
  private client: PoolClient | null

  constructor(params: { pool: Pool; client?: PoolClient | null }) {
    this.pool = params.pool
    this.client = params.client ?? null
  }

  async transaction<T>(tenantId: string, fn: (tx: PostgresStore) => Promise<T>): Promise<T> {
    if (this.client) return fn(this)
    const client = await this.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
      const tx = new PostgresStore({ pool: this.pool, client })
      const out = await fn(tx)
      await client.query('COMMIT')
      return out
    } catch (err) {
      await client.query('ROLLBACK')
      throw err
    } finally {
      client.release()
    }
  }

  private async withTenantClient<T>(tenantId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.client) return fn(this.client)
    return this.transaction(tenantId, (tx) => fn(tx.client as PoolClient))
  }

  /** Helper: executa query usando o client atual (deve estar dentro de transaction). */
  private async query(sql: string, params: unknown[] = []): Promise<{ rows: Record<string, unknown>[] }> {
    if (!this.client) throw new Error('query() só pode ser chamado dentro de transaction()')
    const res = await this.client.query(sql, params)
    return { rows: res.rows as Record<string, unknown>[] }
  }

  /** Helper: sincroniza permissões de módulos do usuário em uma transação. */
  private async syncUserModulePermissions(userId: string, tenantId: string, modules: string[]): Promise<void> {
    if (!this.client) throw new Error('syncUserModulePermissions() só pode ser chamado dentro de transaction()')
    // Deleta existentes
    await this.client.query(
      `DELETE FROM user_module_permissions WHERE user_id = $1::uuid AND tenant_id = $2::uuid`,
      [userId, tenantId],
    )
    // Insere novos
    if (modules.length === 0) return
    const values: string[] = []
    const params: unknown[] = []
    let p = 1
    for (const m of modules) {
      values.push(`($${p++}::uuid, $${p++}::uuid, $${p++})`)
      params.push(userId, tenantId, m)
    }
    await this.client.query(
      `INSERT INTO user_module_permissions (user_id, tenant_id, module_id) VALUES ${values.join(', ')}`,
      params,
    )
  }

  async getDefaultTenantId(): Promise<string | null> {
    const res = await this.pool.query('SELECT id FROM tenants ORDER BY created_at ASC LIMIT 1')
    return (res.rows[0]?.id as string | undefined) ?? null
  }

  async getTenant(tenantId: string): Promise<Tenant | null> {
    return this.withTenantClient(tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT id, name, business_type, enabled_modules, legal_name, trade_name, tax_id, created_at
          FROM tenants
          WHERE id = $1::uuid
          LIMIT 1
        `,
        [tenantId],
      )
      const r = res.rows[0]
      if (!r) return null
      const enabledModules = Array.isArray(r.enabled_modules) ? r.enabled_modules : []
      return {
        id: r.id,
        name: r.name,
        businessType: r.business_type,
        enabledModules,
        legalName: r.legal_name ?? null,
        tradeName: r.trade_name ?? null,
        taxId: r.tax_id ?? null,
        createdAt: toIso(r.created_at) as string,
      }
    })
  }

  async updateTenant(tenantId: string, patch: Partial<Tenant>): Promise<Tenant | null> {
    return this.withTenantClient(tenantId, async (client) => {
      const sets: string[] = []
      const params: unknown[] = [tenantId]
      let p = 2

      if (patch.name !== undefined) {
        sets.push(`name = $${p++}`)
        params.push(patch.name)
      }
      if (patch.businessType !== undefined) {
        sets.push(`business_type = $${p++}`)
        params.push(patch.businessType)
      }
      if (patch.enabledModules !== undefined) {
        sets.push(`enabled_modules = $${p++}::jsonb`)
        params.push(JSON.stringify(patch.enabledModules))
      }
      if (patch.legalName !== undefined) {
        sets.push(`legal_name = $${p++}`)
        params.push(patch.legalName)
      }
      if (patch.tradeName !== undefined) {
        sets.push(`trade_name = $${p++}`)
        params.push(patch.tradeName)
      }
      if (patch.taxId !== undefined) {
        sets.push(`tax_id = $${p++}`)
        params.push(patch.taxId)
      }

      if (sets.length > 0) {
        await client.query(
          `
            UPDATE tenants
            SET ${sets.join(', ')}
            WHERE id = $1::uuid
          `,
          params,
        )
      }

      const res = await client.query(
        `
          SELECT id, name, business_type, enabled_modules, legal_name, trade_name, tax_id, created_at
          FROM tenants
          WHERE id = $1::uuid
          LIMIT 1
        `,
        [tenantId],
      )
      const r = res.rows[0]
      if (!r) return null
      const enabledModules = Array.isArray(r.enabled_modules) ? r.enabled_modules : []
      return {
        id: r.id,
        name: r.name,
        businessType: r.business_type,
        enabledModules,
        legalName: r.legal_name ?? null,
        tradeName: r.trade_name ?? null,
        taxId: r.tax_id ?? null,
        createdAt: toIso(r.created_at) as string,
      }
    })
  }

  async setTenantModules(tenantId: string, modules: string[]): Promise<Tenant | null> {
    return this.updateTenant(tenantId, { enabledModules: modules } as Partial<Tenant>)
  }

  async enableModule(tenantId: string, moduleId: string): Promise<Tenant | null> {
    const tenant = await this.getTenant(tenantId)
    if (!tenant) return null
    const next = Array.from(new Set([...(tenant.enabledModules ?? []), moduleId]))
    return this.setTenantModules(tenantId, next)
  }

  async disableModule(tenantId: string, moduleId: string): Promise<Tenant | null> {
    const tenant = await this.getTenant(tenantId)
    if (!tenant) return null
    const next = (tenant.enabledModules ?? []).filter((m) => m !== moduleId)
    return this.setTenantModules(tenantId, next)
  }

  async audit(event: Omit<AuditEvent, 'id' | 'createdAt'>) {
    await this.withTenantClient(event.tenantId, async (client) => {
      await client.query(
        `
          INSERT INTO audit_events(tenant_id, user_id, action, entity_type, entity_id, metadata)
          VALUES ($1,$2,$3,$4,$5,$6)
        `,
        [event.tenantId, event.userId, event.action, event.entityType, event.entityId, JSON.stringify(event.metadata ?? {})],
      )
    })
  }

  async listAuditEvents(params: { tenantId: string; entityType?: string; entityId?: string }): Promise<AuditEvent[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT id, tenant_id, user_id, action, entity_type, entity_id, created_at, metadata
          FROM audit_events
          WHERE tenant_id = $1
            AND ($2::text IS NULL OR entity_type = $2)
            AND ($3::uuid IS NULL OR entity_id = $3::uuid)
          ORDER BY created_at DESC
          LIMIT 200
        `,
        [params.tenantId, params.entityType ?? null, params.entityId ?? null],
      )
      return res.rows.map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        userId: r.user_id,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        createdAt: toIso(r.created_at) as string,
        metadata: (r.metadata ?? {}) as Record<string, unknown>,
      }))
    })
  }

  /** Helper: carrega usuário + módulos efetivos (já resolvendo herança). */
  private async loadUserRow(client: { query: typeof import('pg').Client.prototype.query }, tenantId: string, whereClause: string, whereParams: unknown[]): Promise<User | null> {
    const res = await client.query(
      `
        SELECT id, tenant_id, branch_id, name, email, role, password_salt, password_hash, active
        FROM users
        WHERE tenant_id = $1::uuid AND ${whereClause}
        LIMIT 1
      `,
      [tenantId, ...whereParams],
    )
    const r = res.rows[0]
    if (!r) return null
    // Carrega override de módulos (se houver)
    const permRes = await client.query(
      `SELECT module_id FROM user_module_permissions WHERE user_id = $1::uuid ORDER BY module_id`,
      [r.id],
    )
    const perms = permRes.rows.map((p) => p.module_id as string)
    return {
      id: r.id,
      tenantId: r.tenant_id,
      branchId: r.branch_id,
      name: r.name,
      email: r.email,
      role: r.role,
      passwordSalt: r.password_salt,
      passwordHash: r.password_hash,
      active: r.active,
      // null = sem override (herda do tenant)
      // lista = override explícito (pode ser [] = bloqueia tudo)
      enabledModules: permRes.rows.length === 0 ? null : perms,
    }
  }

  async findUserByEmail(params: { tenantId: string; email: string }): Promise<User | undefined> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const user = await this.loadUserRow(client, params.tenantId, 'lower(email) = lower($2)', [params.email])
      return user ?? undefined
    })
  }

  async getUser(params: { tenantId: string; userId: string }): Promise<User | undefined> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const user = await this.loadUserRow(client, params.tenantId, 'id = $2::uuid', [params.userId])
      return user ?? undefined
    })
  }

  async getUserById(params: { tenantId: string; userId: string }): Promise<User | null> {
    return this.getUser(params).then((u) => u ?? null)
  }

  async listUsers(params: { tenantId: string; includeInactive?: boolean }): Promise<User[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      // PERF: 1 round-trip: usa json_agg com LEFT JOIN para trazer módulos inline.
      const sql = `
        SELECT u.id, u.tenant_id, u.branch_id, u.name, u.email, u.role, u.password_salt, u.password_hash, u.active,
          COALESCE(
            (SELECT json_agg(ump.module_id ORDER BY ump.module_id)
             FROM user_module_permissions ump
             WHERE ump.user_id = u.id),
            '[]'::json
          ) AS module_perms
        FROM users u
        WHERE u.tenant_id = $1::uuid
          ${params.includeInactive ? '' : 'AND u.active = true'}
        ORDER BY u.name ASC
      `
      const res = await client.query(sql, [params.tenantId])
      return res.rows.map((r) => {
        const perms = (r.module_perms ?? []) as string[]
        return {
          id: r.id,
          tenantId: r.tenant_id,
          branchId: r.branch_id,
          name: r.name,
          email: r.email,
          role: r.role,
          passwordSalt: r.password_salt,
          passwordHash: r.password_hash,
          active: r.active,
          // null se vazio (herda tenant), senão lista
          enabledModules: perms.length === 0 ? null : perms,
        }
      })
    })
  }

  async createUser(params: Omit<User, 'id'>): Promise<User> {
    return this.transaction(params.tenantId, async (tx) => {
      const id = (await import('crypto')).randomUUID()
      const enabledModules = params.enabledModules ?? null
      await tx.query(
        `INSERT INTO users (id, tenant_id, branch_id, name, email, role, password_salt, password_hash, active)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9)`,
        [
          id,
          params.tenantId,
          params.branchId,
          params.name,
          params.email,
          params.role,
          params.passwordSalt,
          params.passwordHash,
          params.active,
        ],
      )
      // Se há override explícito, sincroniza
      if (Array.isArray(enabledModules)) {
        await tx.syncUserModulePermissions(id, params.tenantId, enabledModules)
      }
      const created = await tx.getUser({ tenantId: params.tenantId, userId: id })
      if (!created) throw new Error('Falha ao criar usuário')
      return created
    }) as unknown as Promise<User>
  }

  async updateUser(params: { tenantId: string; userId: string; patch: Partial<Omit<User, 'id' | 'tenantId'>> }): Promise<User | null> {
    return this.transaction(params.tenantId, async (tx) => {
      const { patch } = params
      // Campos dinâmicos do UPDATE
      const sets: string[] = []
      const values: unknown[] = []
      let idx = 1
      const map: Record<string, string> = {
        branchId: 'branch_id',
        name: 'name',
        email: 'email',
        role: 'role',
        passwordSalt: 'password_salt',
        passwordHash: 'password_hash',
        active: 'active',
      }
      for (const [k, v] of Object.entries(patch)) {
        if (k === 'enabledModules') continue // tratado abaixo
        const col = map[k]
        if (!col) continue
        sets.push(`${col} = $${idx++}`)
        values.push(v)
      }
      if (sets.length > 0) {
        values.push(params.userId, params.tenantId)
        await tx.query(
          `UPDATE users SET ${sets.join(', ')} WHERE id = $${idx++}::uuid AND tenant_id = $${idx++}::uuid`,
          values,
        )
      }
      // Sincroniza módulos (null = remove override, [] = explicit empty, lista = replace)
      if ('enabledModules' in patch) {
        const v = patch.enabledModules
        if (v === null || v === undefined) {
          await tx.query(
            `DELETE FROM user_module_permissions WHERE user_id = $1::uuid AND tenant_id = $2::uuid`,
            [params.userId, params.tenantId],
          )
        } else if (Array.isArray(v)) {
          await tx.syncUserModulePermissions(params.userId, params.tenantId, v)
        }
      }
      return await tx.getUser({ tenantId: params.tenantId, userId: params.userId }).then((u) => u ?? null)
    }) as unknown as Promise<User | null>
  }

  async deleteUser(params: { tenantId: string; userId: string }): Promise<{ deletedId: string }> {
    return this.transaction(params.tenantId, async (tx) => {
      const res = await tx.query(
        `DELETE FROM users WHERE id = $1::uuid AND tenant_id = $2::uuid RETURNING id`,
        [params.userId, params.tenantId],
      )
      if (res.rows.length === 0) throw new Error('Usuário não encontrado')
      return { deletedId: res.rows[0].id as string }
    }) as unknown as Promise<{ deletedId: string }>
  }

  async listUserModulePermissions(params: { tenantId: string; userId: string }): Promise<string[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `SELECT module_id FROM user_module_permissions WHERE user_id = $1::uuid AND tenant_id = $2::uuid ORDER BY module_id`,
        [params.userId, params.tenantId],
      )
      return res.rows.map((r) => r.module_id as string)
    })
  }

  async resolveUserEnabledModules(params: { tenantId: string; userId: string }): Promise<string[] | 'tenant'> {
    const u = await this.getUser({ tenantId: params.tenantId, userId: params.userId })
    if (!u) return 'tenant'
    if (u.enabledModules === null) return 'tenant'
    return u.enabledModules
  }

  async listCustomers(params: { tenantId: string; query?: string }): Promise<Customer[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const q = params.query?.trim().toLowerCase()
      const like = q ? `%${q}%` : null
      const res = await client.query(
        `
          SELECT id, tenant_id, name, phone, address, active, created_at
          FROM customers
          WHERE tenant_id = $1 AND active = true
            AND ($2::text IS NULL OR lower(name) LIKE $2 OR lower(phone) LIKE $2)
          ORDER BY created_at DESC
          LIMIT 50
        `,
        [params.tenantId, like],
      )
      return res.rows.map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        name: r.name,
        phone: r.phone,
        address: r.address,
        active: r.active,
        createdAt: toIso(r.created_at) as string,
      }))
    })
  }

  async findCustomerByPhone(params: { tenantId: string; phone: string }): Promise<Customer | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const phone = params.phone.trim().toLowerCase()
      const res = await client.query(
        `
          SELECT id, tenant_id, name, phone, address, active, created_at
          FROM customers
          WHERE tenant_id = $1 AND lower(phone) = $2
          LIMIT 1
        `,
        [params.tenantId, phone],
      )
      const r = res.rows[0]
      if (!r) return null
      return {
        id: r.id,
        tenantId: r.tenant_id,
        name: r.name,
        phone: r.phone,
        address: r.address,
        active: r.active,
        createdAt: toIso(r.created_at) as string,
      }
    })
  }

  async createCustomer(params: Omit<Customer, 'id' | 'createdAt' | 'active'>): Promise<Customer> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const id = crypto.randomUUID()
      const res = await client.query(
        `
          INSERT INTO customers(
            id, tenant_id, name, trade_name, tax_id, email, phone, whatsapp,
            address, city, state, zip, tags, lifecycle, notes,
            credit_limit_cents, active, updated_at
          )
          VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15, $16, true, NOW()
          )
          RETURNING id, tenant_id, name, trade_name, tax_id, email, phone, whatsapp,
                    address, city, state, zip, tags, lifecycle, notes,
                    credit_limit_cents, active, created_at, updated_at
        `,
        [
          id,
          params.tenantId,
          params.name,
          params.tradeName ?? null,
          params.taxId ?? null,
          params.email ?? null,
          params.phone,
          params.whatsapp ?? null,
          params.address,
          params.city ?? null,
          params.state ?? null,
          params.zip ?? null,
          JSON.stringify(params.tags ?? []),
          params.lifecycle ?? 'lead',
          params.notes ?? null,
          params.creditLimitCents ?? null,
        ],
      )
      return this.mapCustomerRow(res.rows[0])
    })
  }

  async listCustomers(params: { tenantId: string; query?: string; limit?: number }): Promise<Customer[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const q = params.query?.trim().toLowerCase()
      const like = q ? `%${q}%` : null
      const res = await client.query(
        `
          SELECT id, tenant_id, name, trade_name, tax_id, email, phone, whatsapp,
                 address, city, state, zip, tags, lifecycle, notes,
                 credit_limit_cents, active, created_at, updated_at
          FROM customers
          WHERE tenant_id = $1 AND active = true
            AND ($2::text IS NULL OR lower(name) LIKE $2 OR lower(phone) LIKE $2)
          ORDER BY name ASC
          LIMIT $3
        `,
        [params.tenantId, like, params.limit ?? 200],
      )
      return res.rows.map((r) => this.mapCustomerRow(r))
    })
  }

  async getCustomer(params: { tenantId: string; customerId: string }): Promise<Customer | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT id, tenant_id, name, trade_name, tax_id, email, phone, whatsapp,
                 address, city, state, zip, tags, lifecycle, notes,
                 credit_limit_cents, active, created_at, updated_at
          FROM customers
          WHERE tenant_id = $1 AND id = $2::uuid
          LIMIT 1
        `,
        [params.tenantId, params.customerId],
      )
      return res.rows[0] ? this.mapCustomerRow(res.rows[0]) : null
    })
  }

  async updateCustomer(params: { tenantId: string; customerId: string; patch: Partial<Customer> }): Promise<Customer | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const p = params.patch
      const fields: string[] = []
      const values: unknown[] = []
      let i = 1
      if (p.name !== undefined) { fields.push(`name = $${i++}`); values.push(p.name) }
      if (p.tradeName !== undefined) { fields.push(`trade_name = $${i++}`); values.push(p.tradeName) }
      if (p.taxId !== undefined) { fields.push(`tax_id = $${i++}`); values.push(p.taxId) }
      if (p.email !== undefined) { fields.push(`email = $${i++}`); values.push(p.email) }
      if (p.phone !== undefined) { fields.push(`phone = $${i++}`); values.push(p.phone) }
      if (p.whatsapp !== undefined) { fields.push(`whatsapp = $${i++}`); values.push(p.whatsapp) }
      if (p.address !== undefined) { fields.push(`address = $${i++}`); values.push(p.address) }
      if (p.city !== undefined) { fields.push(`city = $${i++}`); values.push(p.city) }
      if (p.state !== undefined) { fields.push(`state = $${i++}`); values.push(p.state) }
      if (p.zip !== undefined) { fields.push(`zip = $${i++}`); values.push(p.zip) }
      if (p.tags !== undefined) { fields.push(`tags = $${i++}::jsonb`); values.push(JSON.stringify(p.tags)) }
      if (p.lifecycle !== undefined) { fields.push(`lifecycle = $${i++}`); values.push(p.lifecycle) }
      if (p.notes !== undefined) { fields.push(`notes = $${i++}`); values.push(p.notes) }
      if (p.creditLimitCents !== undefined) { fields.push(`credit_limit_cents = $${i++}`); values.push(p.creditLimitCents) }
      if (p.active !== undefined) { fields.push(`active = $${i++}`); values.push(p.active) }
      if (fields.length === 0) {
        return this.getCustomer({ tenantId: params.tenantId, customerId: params.customerId })
      }
      fields.push(`updated_at = NOW()`)
      values.push(params.tenantId)
      values.push(params.customerId)
      await client.query(
        `UPDATE customers SET ${fields.join(', ')}
          WHERE tenant_id = $${i++} AND id = $${i}::uuid`,
        values,
      )
      return this.getCustomer({ tenantId: params.tenantId, customerId: params.customerId })
    })
  }

  private mapCustomerRow(r: Record<string, unknown>): Customer {
    return {
      id: String(r.id),
      tenantId: String(r.tenant_id),
      name: String(r.name),
      tradeName: (r.trade_name as string | null) ?? null,
      taxId: (r.tax_id as string | null) ?? null,
      email: (r.email as string | null) ?? null,
      phone: (r.phone as string | null) ?? '',
      whatsapp: (r.whatsapp as string | null) ?? null,
      address: (r.address as string | null) ?? null,
      city: (r.city as string | null) ?? null,
      state: (r.state as string | null) ?? null,
      zip: (r.zip as string | null) ?? null,
      tags: Array.isArray(r.tags) ? (r.tags as string[]) : [],
      lifecycle: (r.lifecycle as Customer['lifecycle']) ?? 'lead',
      notes: (r.notes as string | null) ?? null,
      creditLimitCents: r.credit_limit_cents == null ? null : Number(r.credit_limit_cents),
      active: Boolean(r.active),
      createdAt: toIso(r.created_at) as string,
      updatedAt: toIso(r.updated_at) as string,
    }
  }

  async listProducts(params: { tenantId: string; query?: string }): Promise<Product[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const q = params.query?.trim().toLowerCase()
      const like = q ? `%${q}%` : null
      const res = await client.query(
        `
          SELECT id, tenant_id, sku, name, base_unit, active, created_at, category_id
          FROM products
          WHERE tenant_id = $1 AND active = true
            AND ($2::text IS NULL OR lower(name) LIKE $2 OR lower(sku) LIKE $2)
          ORDER BY created_at DESC
          LIMIT 200
        `,
        [params.tenantId, like],
      )
      return res.rows.map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        sku: r.sku,
        name: r.name,
        baseUnit: r.base_unit,
        active: r.active,
        categoryId: r.category_id,
        createdAt: toIso(r.created_at) as string,
      }))
    })
  }

  // PERF: versão paginada — usa COUNT(*) OVER() para retornar total + items em 1 round-trip.
  async listProductsPaged(params: { tenantId: string; query?: string; categoryId?: string | null; includeArchived?: boolean; limit: number; offset: number }): Promise<{ items: Product[]; total: number; limit: number; offset: number }> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const q = params.query?.trim().toLowerCase()
      const like = q ? `%${q}%` : null
      const archivedFilter = params.includeArchived ? '' : 'AND active = true'
      const res = await client.query(
        `
          SELECT
            id, tenant_id, sku, name, base_unit, active, created_at, category_id,
            COUNT(*) OVER() AS __total
          FROM products
          WHERE tenant_id = $1
            ${archivedFilter}
            AND ($2::text IS NULL OR category_id = $2::uuid)
            AND ($3::text IS NULL OR lower(name) LIKE $3 OR lower(sku) LIKE $3)
          ORDER BY created_at DESC
          LIMIT $4 OFFSET $5
        `,
        [
          params.tenantId,
          params.categoryId ?? null,
          like,
          params.limit,
          params.offset,
        ],
      )
      const items: Product[] = res.rows.map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        sku: r.sku,
        name: r.name,
        baseUnit: r.base_unit,
        active: r.active,
        categoryId: r.category_id,
        createdAt: toIso(r.created_at) as string,
      }))
      const total = res.rows.length > 0 ? Number(res.rows[0].__total) : 0
      return { items, total, limit: params.limit, offset: params.offset }
    })
  }

  async listUnits(params: { tenantId: string }): Promise<Unit[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query('SELECT tenant_id, code, label, created_at FROM units WHERE tenant_id = $1 ORDER BY code ASC', [
        params.tenantId,
      ])
      return res.rows.map((r) => ({
        tenantId: r.tenant_id,
        code: r.code,
        label: r.label,
        createdAt: toIso(r.created_at) as string,
      }))
    })
  }

  async getProduct(params: { tenantId: string; productId: string }): Promise<Product | undefined> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT id, tenant_id, sku, name, base_unit, active, created_at, category_id, COALESCE(average_cost_cents, 0) AS average_cost_cents
        FROM products
        WHERE tenant_id = $1 AND id = $2::uuid
        LIMIT 1
      `,
      [params.tenantId, params.productId],
    )
    const r = res.rows[0]
    if (!r) return undefined
    return {
      id: r.id,
      tenantId: r.tenant_id,
      sku: r.sku,
      name: r.name,
      baseUnit: r.base_unit,
      active: r.active,
      categoryId: r.category_id,
      averageCostCents: Number(r.average_cost_cents ?? 0),
      createdAt: toIso(r.created_at) as string,
    }
  })
  }

  async createProduct(params: Omit<Product, 'id' | 'createdAt'>): Promise<Product> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const id = crypto.randomUUID()
      const res = await client.query(
        `
          INSERT INTO products(id, tenant_id, sku, name, base_unit, active, category_id, average_cost_cents)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
          RETURNING id, tenant_id, sku, name, base_unit, active, created_at, category_id, average_cost_cents
        `,
        [id, params.tenantId, params.sku, params.name, params.baseUnit, params.active, params.categoryId, params.averageCostCents ?? 0],
      )
      const r = res.rows[0]
      return {
        id: r.id,
        tenantId: r.tenant_id,
        sku: r.sku,
        name: r.name,
        baseUnit: r.base_unit,
        active: r.active,
        categoryId: r.category_id,
        averageCostCents: Number(r.average_cost_cents ?? 0),
        createdAt: toIso(r.created_at) as string,
      }
    })
  }

  async getPrice(params: { tenantId: string; productId: string; channel: OrderChannel; unitCode: string }): Promise<number | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT price_cents
          FROM prices
          WHERE tenant_id = $1 AND product_id = $2::uuid AND channel = $3 AND unit_code = $4
          LIMIT 1
        `,
        [params.tenantId, params.productId, params.channel, params.unitCode],
      )
      const r = res.rows[0]
      return r ? Number(r.price_cents) : null
    })
  }

  async upsertPrice(params: { tenantId: string; productId: string; unitCode: string; channel: OrderChannel; priceCents: number }) {
    return this.withTenantClient(params.tenantId, async (client) => {
      await client.query(
        `INSERT INTO prices(tenant_id, product_id, channel, unit_code, price_cents)
         VALUES ($1, $2::uuid, $3, $4, $5)
         ON CONFLICT (tenant_id, product_id, channel, unit_code)
         DO UPDATE SET price_cents = EXCLUDED.price_cents`,
        [params.tenantId, params.productId, params.channel, params.unitCode, params.priceCents],
      )
    })
  }

  async getUnit(params: { tenantId: string; code: string }): Promise<Unit | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `SELECT tenant_id, code, label, created_at FROM units WHERE tenant_id = $1 AND code = $2 LIMIT 1`,
        [params.tenantId, params.code],
      )
      const r = res.rows[0]
      return r ? { tenantId: r.tenant_id, code: r.code, label: r.label, createdAt: toIso(r.created_at) as string } : null
    })
  }

  async createUnit(params: { tenantId: string; code: string; label: string }): Promise<Unit> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `INSERT INTO units(tenant_id, code, label) VALUES ($1, $2, $3)
         ON CONFLICT (tenant_id, code) DO UPDATE SET label = EXCLUDED.label
         RETURNING tenant_id, code, label, created_at`,
        [params.tenantId, params.code, params.label],
      )
      const r = res.rows[0]
      return { tenantId: r.tenant_id, code: r.code, label: r.label, createdAt: toIso(r.created_at) as string }
    })
  }

  async upsertUnitConversion(params: { tenantId: string; productId: string; unitCode: string; factorToBase: number }) {
    return this.withTenantClient(params.tenantId, async (client) => {
      await client.query(
        `INSERT INTO unit_conversions(tenant_id, product_id, unit_code, factor_to_base)
         VALUES ($1, $2::uuid, $3, $4)
         ON CONFLICT (tenant_id, product_id, unit_code)
         DO UPDATE SET factor_to_base = EXCLUDED.factor_to_base`,
        [params.tenantId, params.productId, params.unitCode, params.factorToBase],
      )
    })
  }

  async getSaleUnits(params: { tenantId: string; productId: string }): Promise<SaleUnit[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const product = await this.getProduct(params)
      if (!product) return []

      const [unitsRes, convRes, priceRes] = await Promise.all([
        client.query('SELECT code, label, created_at FROM units WHERE tenant_id = $1', [params.tenantId]),
        client.query(
          'SELECT unit_code, factor_to_base FROM unit_conversions WHERE tenant_id = $1 AND product_id = $2::uuid',
          [params.tenantId, params.productId],
        ),
        client.query(
          'SELECT channel, unit_code, price_cents FROM prices WHERE tenant_id = $1 AND product_id = $2::uuid',
          [params.tenantId, params.productId],
        ),
      ])

      const unitIndex = new Map<string, { code: string; label: string }>(
        unitsRes.rows.map((r) => [r.code, { code: r.code, label: r.label }] as const),
      )

      const conversions = convRes.rows.map(
        (r): UnitConversion => ({
          tenantId: params.tenantId,
          productId: params.productId,
          unitCode: r.unit_code,
          factorToBase: Number(r.factor_to_base),
        }),
      )

      const prices = priceRes.rows.map(
        (r): Price => ({
          tenantId: params.tenantId,
          productId: params.productId,
          channel: r.channel,
          unitCode: r.unit_code,
          priceCents: Number(r.price_cents),
        }),
      )

      const unitCodes = [product.baseUnit, ...conversions.map((c) => c.unitCode)]
      const uniqueCodes = Array.from(new Set(unitCodes))

      const channels: OrderChannel[] = ['BALCAO', 'WHATSAPP', 'CATALOGO', 'DELIVERY']
      const saleUnits: SaleUnit[] = []

      for (const code of uniqueCodes) {
        const u = unitIndex.get(code)
        if (!u) continue
        const factor = code === product.baseUnit ? 1 : conversions.find((c) => c.unitCode === code)?.factorToBase ?? null
        if (!factor) continue

        const out: Record<OrderChannel, number> = { BALCAO: 0, WHATSAPP: 0, CATALOGO: 0, DELIVERY: 0 }
        for (const ch of channels) {
          const p = prices.find((x) => x.unitCode === code && x.channel === ch)
          out[ch] = p?.priceCents ?? 0
        }

        saleUnits.push({ unitCode: code, label: u.label, factorToBase: factor, prices: out })
      }

      return saleUnits
    })
  }

  async getInventoryBalance(params: { tenantId: string; branchId: string; productId: string }): Promise<InventoryBalance | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT tenant_id, branch_id, product_id, quantity_base, updated_at
          FROM inventory_balances
          WHERE tenant_id = $1 AND branch_id = $2::uuid AND product_id = $3::uuid
          LIMIT 1
        `,
        [params.tenantId, params.branchId, params.productId],
      )
      const r = res.rows[0]
      if (!r) return null
      return {
        tenantId: r.tenant_id,
        branchId: r.branch_id,
        productId: r.product_id,
        quantityBase: Number(r.quantity_base),
        updatedAt: toIso(r.updated_at) as string,
      }
    })
  }

  async upsertInventoryBalance(params: {
    tenantId: string
    branchId: string
    productId: string
    quantityBase: number
  }): Promise<InventoryBalance> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `
          INSERT INTO inventory_balances(tenant_id, branch_id, product_id, quantity_base, updated_at)
          VALUES ($1,$2::uuid,$3::uuid,$4,NOW())
          ON CONFLICT (tenant_id, branch_id, product_id)
          DO UPDATE SET quantity_base = EXCLUDED.quantity_base, updated_at = NOW()
          RETURNING tenant_id, branch_id, product_id, quantity_base, updated_at
        `,
        [params.tenantId, params.branchId, params.productId, Math.round(params.quantityBase)],
      )
      const r = res.rows[0]
      return {
        tenantId: r.tenant_id,
        branchId: r.branch_id,
        productId: r.product_id,
        quantityBase: Number(r.quantity_base),
        updatedAt: toIso(r.updated_at) as string,
      }
    })
  }

  async addInventoryMovement(m: Omit<InventoryMovement, 'id' | 'createdAt'>): Promise<InventoryMovement> {
    return this.withTenantClient(m.tenantId, async (client) => {
      const id = crypto.randomUUID()
      const res = await client.query(
        `
          INSERT INTO inventory_movements(
            id, tenant_id, branch_id, product_id, movement_type, quantity_base, ref_type, ref_id, reason, created_by, unit_cost_cents, unit_revenue_cents
          )
          VALUES ($1,$2,$3::uuid,$4::uuid,$5,$6,$7,$8::uuid,$9,$10::uuid,$11,$12)
          RETURNING id, tenant_id, branch_id, product_id, movement_type, quantity_base, ref_type, ref_id, reason, created_at, created_by, unit_cost_cents, unit_revenue_cents
        `,
        [
          id,
          m.tenantId,
          m.branchId,
          m.productId,
          m.movementType,
          Math.round(m.quantityBase),
          m.refType,
          m.refId,
          m.reason,
          m.createdBy,
          m.unitCostCents,
          m.unitRevenueCents,
        ],
      )
      const r = res.rows[0]
      return {
        id: r.id,
        tenantId: r.tenant_id,
        branchId: r.branch_id,
        productId: r.product_id,
        movementType: r.movement_type,
        quantityBase: Number(r.quantity_base),
        refType: r.ref_type,
        refId: r.ref_id,
        reason: r.reason,
        createdAt: toIso(r.created_at) as string,
        createdBy: r.created_by,
        unitCostCents: r.unit_cost_cents != null ? Number(r.unit_cost_cents) : null,
        unitRevenueCents: r.unit_revenue_cents != null ? Number(r.unit_revenue_cents) : null,
      }
    })
  }

  async listInventoryBalances(params: { tenantId: string; branchId: string; productIds?: string[] }): Promise<Array<{ productId: string; quantityBase: number }>> {
    return this.withTenantClient(params.tenantId, async (client) => {
      let query = `SELECT product_id, quantity_base FROM inventory_balances WHERE tenant_id = $1 AND branch_id = $2`
      const values: unknown[] = [params.tenantId, params.branchId]
      if (params.productIds && params.productIds.length > 0) {
        query += ` AND product_id = ANY($${3}::uuid[])`
        values.push(params.productIds)
      }
      const res = await client.query(query, values)
      return res.rows.map((r) => ({ productId: String(r.product_id), quantityBase: Number(r.quantity_base) }))
    })
  }

  async listInventoryMovements(params: { tenantId: string; branchId: string; productId?: string; from?: string; to?: string }): Promise<InventoryMovement[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT id, tenant_id, branch_id, product_id, movement_type, quantity_base, ref_type, ref_id, reason, created_at, created_by, unit_cost_cents, unit_revenue_cents
          FROM inventory_movements
          WHERE tenant_id = $1 AND branch_id = $2::uuid
            AND ($3::uuid IS NULL OR product_id = $3::uuid)
            AND ($4::timestamptz IS NULL OR created_at >= $4)
            AND ($5::timestamptz IS NULL OR created_at <= $5)
          ORDER BY created_at DESC
          LIMIT 500
        `,
        [params.tenantId, params.branchId, params.productId ?? null, params.from ?? null, params.to ?? null],
      )
      return res.rows.map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        branchId: r.branch_id,
        productId: r.product_id,
        movementType: r.movement_type,
        quantityBase: Number(r.quantity_base),
        refType: r.ref_type,
        refId: r.ref_id,
        reason: r.reason,
        createdAt: toIso(r.created_at) as string,
        createdBy: r.created_by,
        unitCostCents: r.unit_cost_cents != null ? Number(r.unit_cost_cents) : null,
        unitRevenueCents: r.unit_revenue_cents != null ? Number(r.unit_revenue_cents) : null,
      }))
    })
  }

  // PERF: versão paginada — usa COUNT(*) OVER() para retornar total + items em 1 round-trip.
  async listInventoryMovementsPaged(params: { tenantId: string; branchId: string; productId?: string; type?: string; from?: string; to?: string; limit: number; offset: number }): Promise<{ items: InventoryMovement[]; total: number; limit: number; offset: number }> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT
            id, tenant_id, branch_id, product_id, movement_type, quantity_base, ref_type, ref_id, reason, created_at, created_by, unit_cost_cents, unit_revenue_cents,
            COUNT(*) OVER() AS __total
          FROM inventory_movements
          WHERE tenant_id = $1 AND branch_id = $2::uuid
            AND ($3::uuid IS NULL OR product_id = $3::uuid)
            AND ($4::text IS NULL OR movement_type = $4)
            AND ($5::timestamptz IS NULL OR created_at >= $5)
            AND ($6::timestamptz IS NULL OR created_at <= $6)
          ORDER BY created_at DESC
          LIMIT $7 OFFSET $8
        `,
        [
          params.tenantId,
          params.branchId,
          params.productId ?? null,
          params.type ?? null,
          params.from ?? null,
          params.to ?? null,
          params.limit,
          params.offset,
        ],
      )
      const items: InventoryMovement[] = res.rows.map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        branchId: r.branch_id,
        productId: r.product_id,
        movementType: r.movement_type,
        quantityBase: Number(r.quantity_base),
        refType: r.ref_type,
        refId: r.ref_id,
        reason: r.reason,
        createdAt: toIso(r.created_at) as string,
        createdBy: r.created_by,
        unitCostCents: r.unit_cost_cents != null ? Number(r.unit_cost_cents) : null,
        unitRevenueCents: r.unit_revenue_cents != null ? Number(r.unit_revenue_cents) : null,
      }))
      const total = res.rows.length > 0 ? Number(res.rows[0].__total) : 0
      return { items, total, limit: params.limit, offset: params.offset }
    })
  }

  async updateProductAverageCost(params: { tenantId: string; productId: string; quantityIn: number; unitCostInCents: number }) {
    return this.withTenantClient(params.tenantId, async (client) => {
      // Carrega média atual (COALESCE: tolera coluna inexistente retornando 0)
      const cur = await client.query(
        `SELECT COALESCE(average_cost_cents, 0) AS avg FROM products WHERE tenant_id = $1 AND id = $2::uuid`,
        [params.tenantId, params.productId],
      )
      const currentAvg = cur.rows[0] ? Number(cur.rows[0].avg) : 0
      const stock = await client.query(
        `SELECT COALESCE(SUM(quantity_base), 0) AS qty FROM inventory_balances WHERE tenant_id = $1 AND product_id = $2::uuid`,
        [params.tenantId, params.productId],
      )
      const currentStock = Number(stock.rows[0]?.qty ?? 0)
      const inQty = params.quantityIn
      const costIn = params.unitCostInCents
      const totalQty = currentStock + inQty
      const newAvg = totalQty > 0 ? Math.round((currentStock * currentAvg + inQty * costIn) / totalQty) : costIn
      await client.query(
        `UPDATE products SET average_cost_cents = $3 WHERE tenant_id = $1 AND id = $2::uuid`,
        [params.tenantId, params.productId, newAvg],
      )
      return { averageCostCents: newAvg }
    })
  }

  private mapOrderRow(r: any, items: OrderItem[]): Order {
    return {
      id: r.id,
      tenantId: r.tenant_id,
      branchId: r.branch_id,
      channel: r.channel,
      customerName: r.customer_name,
      customerPhone: r.customer_phone,
      deliveryAddress: r.delivery_address,
      status: r.status,
      subtotalCents: Number(r.subtotal_cents),
      totalCents: Number(r.total_cents),
      createdAt: toIso(r.created_at) as string,
      updatedAt: toIso(r.updated_at) as string,
      createdBy: r.created_by,
      items,
    }
  }

  private mapOrderItemRow(r: any): OrderItem {
    return {
      id: r.id,
      productId: r.product_id,
      productName: r.product_name,
      unitCode: r.unit_code,
      unitLabel: r.unit_label,
      quantity: Number(r.quantity),
      quantityBase: Number(r.quantity_base),
      unitPriceCents: Number(r.unit_price_cents),
      totalCents: Number(r.total_cents),
    }
  }

  private async getOrderWithItems(client: PoolClient, tenantId: string, orderId: string): Promise<Order | null> {
    const [oRes, iRes] = await Promise.all([
      client.query(
        `
          SELECT id, tenant_id, branch_id, channel, customer_name, customer_phone, delivery_address,
                 status, subtotal_cents, total_cents, created_at, updated_at, created_by
          FROM orders
          WHERE tenant_id = $1 AND id = $2::uuid
          LIMIT 1
        `,
        [tenantId, orderId],
      ),
      client.query(
        `
          SELECT id, product_id, product_name, unit_code, unit_label, quantity, quantity_base, unit_price_cents, total_cents
          FROM order_items
          WHERE tenant_id = $1 AND order_id = $2::uuid
          ORDER BY id ASC
        `,
        [tenantId, orderId],
      ),
    ])
    const o = oRes.rows[0]
    if (!o) return null
    const items = iRes.rows.map((r) => this.mapOrderItemRow(r))
    return this.mapOrderRow(o, items)
  }

  async createOrder(o: Omit<Order, 'id' | 'createdAt' | 'updatedAt'>): Promise<Order> {
    return this.withTenantClient(o.tenantId, async (client) => {
      const orderId = crypto.randomUUID()
      await client.query(
        `
          INSERT INTO orders(
            id, tenant_id, branch_id, channel, customer_name, customer_phone, delivery_address, status,
            subtotal_cents, total_cents, created_by, updated_at
          )
          VALUES ($1,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10,$11::uuid,NOW())
        `,
        [
          orderId,
          o.tenantId,
          o.branchId,
          o.channel,
          o.customerName,
          o.customerPhone,
          o.deliveryAddress,
          o.status,
          Math.round(o.subtotalCents),
          Math.round(o.totalCents),
          o.createdBy,
        ],
      )

      for (const it of o.items) {
        await client.query(
          `
            INSERT INTO order_items(
              id, tenant_id, order_id, product_id, product_name, unit_code, unit_label,
              quantity, quantity_base, unit_price_cents, total_cents
            )
            VALUES ($1,$2,$3::uuid,$4::uuid,$5,$6,$7,$8,$9,$10,$11)
          `,
          [
            it.id,
            o.tenantId,
            orderId,
            it.productId,
            it.productName,
            it.unitCode,
            it.unitLabel,
            Math.round(it.quantity),
            Math.round(it.quantityBase),
            Math.round(it.unitPriceCents),
            Math.round(it.totalCents),
          ],
        )
      }

      const created = await this.getOrderWithItems(client, o.tenantId, orderId)
      if (!created) throw new Error('order create failed')
      return created
    })
  }

  async getOrder(params: { tenantId: string; orderId: string }): Promise<Order | null> {
    return this.withTenantClient(params.tenantId, (client) => this.getOrderWithItems(client, params.tenantId, params.orderId))
  }

  async updateOrderStatus(params: { tenantId: string; orderId: string; status: OrderStatus }): Promise<Order | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      await client.query('UPDATE orders SET status = $1, updated_at = NOW() WHERE tenant_id = $2 AND id = $3::uuid', [
        params.status,
        params.tenantId,
        params.orderId,
      ])
      return this.getOrderWithItems(client, params.tenantId, params.orderId)
    })
  }

  async listOrders(params: { tenantId: string; branchId: string; status?: OrderStatus; channel?: OrderChannel }): Promise<Order[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const oRes = await client.query(
        `
          SELECT id, tenant_id, branch_id, channel, customer_name, customer_phone, delivery_address,
                 status, subtotal_cents, total_cents, created_at, updated_at, created_by
          FROM orders
          WHERE tenant_id = $1 AND branch_id = $2::uuid
            AND ($3::text IS NULL OR status = $3)
            AND ($4::text IS NULL OR channel = $4)
          ORDER BY created_at DESC
          LIMIT 200
        `,
        [params.tenantId, params.branchId, params.status ?? null, params.channel ?? null],
      )

      const orderIds = oRes.rows.map((r) => r.id as string)
      if (orderIds.length === 0) return []

      const iRes = await client.query(
        `
          SELECT id, tenant_id, order_id, product_id, product_name, unit_code, unit_label, quantity, quantity_base, unit_price_cents, total_cents
          FROM order_items
          WHERE tenant_id = $1 AND order_id = ANY($2::uuid[])
        `,
        [params.tenantId, orderIds],
      )

      const itemsByOrder = new Map<string, OrderItem[]>()
      for (const r of iRes.rows) {
        const orderId = r.order_id as string
        const arr = itemsByOrder.get(orderId) ?? []
        arr.push(this.mapOrderItemRow(r))
        itemsByOrder.set(orderId, arr)
      }

      return oRes.rows.map((r) => this.mapOrderRow(r, itemsByOrder.get(r.id) ?? []))
    })
  }

  async listAllOrdersForTenant(params: { tenantId: string; status?: OrderStatus; channel?: OrderChannel; limit?: number }): Promise<Order[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const oRes = await client.query(
        `
          SELECT id, tenant_id, branch_id, channel, customer_name, customer_phone, delivery_address,
                 status, subtotal_cents, total_cents, created_at, updated_at, created_by
          FROM orders
          WHERE tenant_id = $1
            AND ($2::text IS NULL OR status = $2)
            AND ($3::text IS NULL OR channel = $3)
          ORDER BY created_at DESC
          LIMIT $4
        `,
        [params.tenantId, params.status ?? null, params.channel ?? null, params.limit ?? 100000],
      )

      const orderIds = oRes.rows.map((r) => r.id as string)
      if (orderIds.length === 0) return []

      const iRes = await client.query(
        `
          SELECT id, tenant_id, order_id, product_id, product_name, unit_code, unit_label, quantity, quantity_base, unit_price_cents, total_cents
          FROM order_items
          WHERE tenant_id = $1 AND order_id = ANY($2::uuid[])
        `,
        [params.tenantId, orderIds],
      )

      const itemsByOrder = new Map<string, OrderItem[]>()
      for (const r of iRes.rows) {
        const orderId = r.order_id as string
        const arr = itemsByOrder.get(orderId) ?? []
        arr.push(this.mapOrderItemRow(r))
        itemsByOrder.set(orderId, arr)
      }

      return oRes.rows.map((r) => this.mapOrderRow(r, itemsByOrder.get(r.id) ?? []))
    })
  }

  async createReceivable(params: Omit<AccountReceivable, 'id' | 'createdAt' | 'settledAt'>): Promise<AccountReceivable> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const id = crypto.randomUUID()
      const res = await client.query(
        `
          INSERT INTO accounts_receivable(
            id, tenant_id, branch_id, order_id, amount_cents, status, due_date, settled_at
          )
          VALUES ($1,$2,$3::uuid,$4::uuid,$5,$6,$7::timestamptz,NULL)
          RETURNING id, tenant_id, branch_id, order_id, amount_cents, status, due_date, created_at, settled_at
        `,
        [id, params.tenantId, params.branchId, params.orderId, params.amountCents, params.status, params.dueDate],
      )
      const r = res.rows[0]
      return {
        id: r.id,
        tenantId: r.tenant_id,
        branchId: r.branch_id,
        orderId: r.order_id,
        amountCents: Number(r.amount_cents),
        status: r.status,
        dueDate: toIso(r.due_date) as string,
        createdAt: toIso(r.created_at) as string,
        settledAt: toIso(r.settled_at),
      }
    })
  }

  async listReceivables(params: {
    tenantId: string
    branchId: string
    status?: AccountReceivable['status']
  }): Promise<AccountReceivable[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT id, tenant_id, branch_id, order_id, amount_cents, status, due_date, created_at, settled_at
          FROM accounts_receivable
          WHERE tenant_id = $1 AND branch_id = $2::uuid
            AND ($3::text IS NULL OR status = $3)
          ORDER BY created_at DESC
          LIMIT 200
        `,
        [params.tenantId, params.branchId, params.status ?? null],
      )
      return res.rows.map((r) => ({
        id: r.id,
        tenantId: r.tenant_id,
        branchId: r.branch_id,
        orderId: r.order_id,
        amountCents: Number(r.amount_cents),
        status: r.status,
        dueDate: toIso(r.due_date) as string,
        createdAt: toIso(r.created_at) as string,
        settledAt: toIso(r.settled_at),
      }))
    })
  }

  async settleReceivable(params: { tenantId: string; receivableId: string }): Promise<AccountReceivable | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `
          UPDATE accounts_receivable
          SET status = 'SETTLED', settled_at = NOW()
          WHERE tenant_id = $1 AND id = $2::uuid
          RETURNING id, tenant_id, branch_id, order_id, amount_cents, status, due_date, created_at, settled_at
        `,
        [params.tenantId, params.receivableId],
      )
      const r = res.rows[0]
      if (!r) return null
      return {
        id: r.id,
        tenantId: r.tenant_id,
        branchId: r.branch_id,
        orderId: r.order_id,
        amountCents: Number(r.amount_cents),
        status: r.status,
        dueDate: toIso(r.due_date) as string,
        createdAt: toIso(r.created_at) as string,
        settledAt: toIso(r.settled_at),
      }
    })
  }

  async getOpenCashSession(params: { tenantId: string; branchId: string }): Promise<CashSession | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT id, tenant_id, branch_id, opened_at, closed_at,
                 register_name, operator_name, opening_cents, closing_cents,
                 expected_cents, difference_cents, status, notes
          FROM cash_sessions
          WHERE tenant_id = $1 AND branch_id = $2::uuid AND status = 'open'
          ORDER BY opened_at DESC
          LIMIT 1
        `,
        [params.tenantId, params.branchId],
      )
      const r = res.rows[0]
      if (!r) return null
      return this.mapCashSessionRow(r)
    })
  }

  async openCashSession(params: Omit<CashSession, 'id' | 'openedAt' | 'closedAt' | 'closingCents' | 'differenceCents' | 'expectedCents' | 'status'>): Promise<CashSession> {
    return this.transaction(params.tenantId, async (tx) => {
      const client = tx.client as PoolClient
      const id = crypto.randomUUID()
      const res = await client.query(
        `
          INSERT INTO cash_sessions(
            id, tenant_id, branch_id, register_name, operator_name,
            opening_cents, expected_cents, status, notes
          )
          VALUES ($1, $2, $3::uuid, $4, $5, $6, $6, 'open', $7)
          RETURNING id, tenant_id, branch_id, opened_at, closed_at,
                    register_name, operator_name, opening_cents, closing_cents,
                    expected_cents, difference_cents, status, notes
        `,
        [
          id,
          params.tenantId,
          params.branchId,
          params.registerName ?? null,
          params.operatorName ?? null,
          Math.round(params.openingCents),
          params.notes ?? null,
        ],
      )
      return this.mapCashSessionRow(res.rows[0])
    }) as unknown as Promise<CashSession>
  }

  async closeCashSession(params: { tenantId: string; sessionId: string; closingCents: number; notes?: string | null }): Promise<CashSession | null> {
    return this.transaction(params.tenantId, async (tx) => {
      const client = tx.client as PoolClient
      // Recalcula expected_cents baseado nos movimentos
      const expRes = await client.query(
        `
          SELECT COALESCE(SUM(amount_cents), 0) AS sum_movements
            FROM cash_movements
           WHERE tenant_id = $1 AND session_id = $2
        `,
        [params.tenantId, params.sessionId],
      )
      const session = await client.query(
        `SELECT opening_cents FROM cash_sessions WHERE tenant_id = $1 AND id = $2 AND status = 'open'`,
        [params.tenantId, params.sessionId],
      )
      if (session.rows.length === 0) return null
      const expected = Number(session.rows[0].opening_cents) + Number(expRes.rows[0]?.sum_movements ?? 0)
      const diff = Math.round(params.closingCents) - expected

      // Faz append nas notas se vier notes de fechamento
      let noteUpdate = ''
      const noteParams: unknown[] = []
      if (params.notes) {
        noteUpdate = `, notes = COALESCE(notes, '') || $${(noteParams.push(`\n[Fechamento] ${params.notes}`), noteParams.length)}::text`
      }

      const res = await client.query(
        `
          UPDATE cash_sessions
             SET closed_at = NOW(),
                 closing_cents = $1,
                 expected_cents = $2,
                 difference_cents = $3,
                 status = 'closed'
                 ${noteUpdate}
           WHERE tenant_id = $4 AND id = $5::uuid
           RETURNING id, tenant_id, branch_id, opened_at, closed_at,
                     register_name, operator_name, opening_cents, closing_cents,
                     expected_cents, difference_cents, status, notes
        `,
        [Math.round(params.closingCents), expected, diff, params.tenantId, params.sessionId, ...noteParams],
      )
      return res.rows[0] ? this.mapCashSessionRow(res.rows[0]) : null
    }) as unknown as Promise<CashSession | null>
  }

  async listCashSessions(params: { tenantId: string; branchId?: string; status?: 'open' | 'closed' | 'all' }): Promise<CashSession[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const conds: string[] = ['tenant_id = $1']
      const values: unknown[] = [params.tenantId]
      if (params.branchId) { conds.push(`branch_id = $${values.length + 1}::uuid`); values.push(params.branchId) }
      if (params.status && params.status !== 'all') { conds.push(`status = $${values.length + 1}`); values.push(params.status) }
      const res = await client.query(
        `
          SELECT id, tenant_id, branch_id, opened_at, closed_at,
                 register_name, operator_name, opening_cents, closing_cents,
                 expected_cents, difference_cents, status, notes
          FROM cash_sessions
          WHERE ${conds.join(' AND ')}
          ORDER BY opened_at DESC
          LIMIT 200
        `,
        values,
      )
      return res.rows.map((r) => this.mapCashSessionRow(r))
    })
  }

  async getCashSession(params: { tenantId: string; sessionId: string }): Promise<CashSession | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT id, tenant_id, branch_id, opened_at, closed_at,
                 register_name, operator_name, opening_cents, closing_cents,
                 expected_cents, difference_cents, status, notes
          FROM cash_sessions
          WHERE tenant_id = $1 AND id = $2::uuid
          LIMIT 1
        `,
        [params.tenantId, params.sessionId],
      )
      return res.rows[0] ? this.mapCashSessionRow(res.rows[0]) : null
    })
  }

  async computeCashExpectedCents(params: { tenantId: string; sessionId: string }): Promise<number> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const sessionRes = await client.query(
        `SELECT opening_cents FROM cash_sessions WHERE tenant_id = $1 AND id = $2::uuid`,
        [params.tenantId, params.sessionId],
      )
      if (sessionRes.rows.length === 0) return 0
      const movRes = await client.query(
        `SELECT COALESCE(SUM(amount_cents), 0) AS total FROM cash_movements
          WHERE tenant_id = $1 AND session_id = $2::uuid`,
        [params.tenantId, params.sessionId],
      )
      return Number(sessionRes.rows[0].opening_cents) + Number(movRes.rows[0]?.total ?? 0)
    })
  }

  private mapCashSessionRow(r: Record<string, unknown>): CashSession {
    return {
      id: String(r.id),
      tenantId: String(r.tenant_id),
      registerName: (r.register_name as string | null) ?? null,
      operatorName: (r.operator_name as string | null) ?? null,
      openingCents: Number(r.opening_cents),
      closingCents: r.closing_cents == null ? null : Number(r.closing_cents),
      expectedCents: r.expected_cents == null ? null : Number(r.expected_cents),
      differenceCents: r.difference_cents == null ? null : Number(r.difference_cents),
      status: (r.status as 'open' | 'closed') ?? 'open',
      notes: (r.notes as string | null) ?? null,
      openedAt: toIso(r.opened_at) as string,
      closedAt: toIso(r.closed_at),
    }
  }

  async addCashMovement(m: Omit<CashMovement, 'id' | 'createdAt'>): Promise<CashMovement> {
    return this.withTenantClient(m.tenantId, async (client) => {
      const id = crypto.randomUUID()
      const res = await client.query(
        `
          INSERT INTO cash_movements(
            id, tenant_id, branch_id, session_id, type, amount_cents,
            reason, ref_type, ref_id, order_id, created_by
          )
          VALUES ($1, $2, $3::uuid, $4::uuid, $5, $6, $7, $8, $9::uuid, $10::uuid, $11::uuid)
          RETURNING id, tenant_id, branch_id, session_id, type, amount_cents,
                    reason, ref_type, ref_id, order_id, created_at, created_by
        `,
        [
          id,
          m.tenantId,
          m.branchId,
          m.sessionId,
          m.type,
          Math.round(m.amountCents),
          m.reason ?? null,
          m.refType,
          m.refId,
          m.orderId,
          m.createdBy,
        ],
      )
      return this.mapCashMovementRow(res.rows[0])
    })
  }

  async listCashMovements(params: { tenantId: string; sessionId?: string }): Promise<CashMovement[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const conds: string[] = ['tenant_id = $1']
      const values: unknown[] = [params.tenantId]
      if (params.sessionId) {
        conds.push(`session_id = $${values.length + 1}::uuid`)
        values.push(params.sessionId)
      }
      const res = await client.query(
        `
          SELECT id, tenant_id, branch_id, session_id, type, amount_cents,
                 reason, ref_type, ref_id, order_id, created_at, created_by
          FROM cash_movements
          WHERE ${conds.join(' AND ')}
          ORDER BY created_at DESC
          LIMIT 300
        `,
        values,
      )
      return res.rows.map((r) => this.mapCashMovementRow(r))
    })
  }

  private mapCashMovementRow(r: Record<string, unknown>): CashMovement {
    return {
      id: String(r.id),
      tenantId: String(r.tenant_id),
      sessionId: String(r.session_id),
      type: r.type as CashMovement['type'],
      amountCents: Number(r.amount_cents),
      reason: (r.reason as string | null) ?? null,
      refType: (r.ref_type as CashMovement['refType']) ?? null,
      refId: r.ref_id ? String(r.ref_id) : null,
      orderId: r.order_id ? String(r.order_id) : null,
      createdAt: toIso(r.created_at) as string,
      createdBy: r.created_by ? String(r.created_by) : null,
    }
  }

  async createFiscalDocument(params: Omit<FiscalDocument, 'id' | 'createdAt' | 'updatedAt'>): Promise<FiscalDocument> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const id = crypto.randomUUID()
      const res = await client.query(
        `
          INSERT INTO fiscal_documents(
            id, tenant_id, branch_id, order_id, doc_type, status,
            error_message, numero, serie, access_key, protocol,
            authorized_at, xml_url, pdf_url, total_cents, updated_at
          )
          VALUES ($1,$2,$3::uuid,$4::uuid,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,NOW())
          RETURNING id, tenant_id, branch_id, order_id, doc_type, status,
                    error_message, numero, serie, access_key, protocol,
                    authorized_at, xml_url, pdf_url, total_cents,
                    created_at, updated_at
        `,
        [
          id,
          params.tenantId,
          params.branchId,
          params.orderId,
          params.docType,
          params.status,
          params.errorMessage ?? null,
          params.numero ?? null,
          params.serie ?? null,
          params.accessKey ?? null,
          params.protocol ?? null,
          params.authorizedAt ?? null,
          params.xmlUrl ?? null,
          params.pdfUrl ?? null,
          params.totalCents ?? null,
        ],
      )
      return this.mapFiscalDocumentRow(res.rows[0])
    })
  }

  async listFiscalDocuments(params: { tenantId: string; branchId?: string; status?: FiscalDocument['status'] }): Promise<FiscalDocument[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const conds: string[] = ['tenant_id = $1']
      const values: unknown[] = [params.tenantId]
      if (params.branchId) { conds.push(`branch_id = $${values.length + 1}::uuid`); values.push(params.branchId) }
      if (params.status) { conds.push(`status = $${values.length + 1}`); values.push(params.status) }
      const res = await client.query(
        `
          SELECT id, tenant_id, branch_id, order_id, doc_type, status,
                 error_message, numero, serie, access_key, protocol,
                 authorized_at, xml_url, pdf_url, total_cents,
                 created_at, updated_at
          FROM fiscal_documents
          WHERE ${conds.join(' AND ')}
          ORDER BY created_at DESC
          LIMIT 200
        `,
        values,
      )
      return res.rows.map((r) => this.mapFiscalDocumentRow(r))
    })
  }

  async getFiscalDocument(params: { tenantId: string; fiscalDocumentId: string }): Promise<FiscalDocument | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT id, tenant_id, branch_id, order_id, doc_type, status,
                 error_message, numero, serie, access_key, protocol,
                 authorized_at, xml_url, pdf_url, total_cents,
                 created_at, updated_at
          FROM fiscal_documents
          WHERE tenant_id = $1 AND id = $2::uuid
          LIMIT 1
        `,
        [params.tenantId, params.fiscalDocumentId],
      )
      return res.rows[0] ? this.mapFiscalDocumentRow(res.rows[0]) : null
    })
  }

  async updateFiscalDocument(params: {
    tenantId: string
    fiscalDocumentId: string
    patch: Partial<FiscalDocument>
  }): Promise<FiscalDocument | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const p = params.patch
      const fields: string[] = []
      const values: unknown[] = []
      let i = 1
      if (p.status !== undefined) { fields.push(`status = $${i++}`); values.push(p.status) }
      if (p.errorMessage !== undefined) { fields.push(`error_message = $${i++}`); values.push(p.errorMessage) }
      if (p.numero !== undefined) { fields.push(`numero = $${i++}`); values.push(p.numero) }
      if (p.serie !== undefined) { fields.push(`serie = $${i++}`); values.push(p.serie) }
      if (p.accessKey !== undefined) { fields.push(`access_key = $${i++}`); values.push(p.accessKey) }
      if (p.protocol !== undefined) { fields.push(`protocol = $${i++}`); values.push(p.protocol) }
      if (p.authorizedAt !== undefined) { fields.push(`authorized_at = $${i++}`); values.push(p.authorizedAt) }
      if (p.xmlUrl !== undefined) { fields.push(`xml_url = $${i++}`); values.push(p.xmlUrl) }
      if (p.pdfUrl !== undefined) { fields.push(`pdf_url = $${i++}`); values.push(p.pdfUrl) }
      if (p.totalCents !== undefined) { fields.push(`total_cents = $${i++}`); values.push(p.totalCents) }
      if (fields.length === 0) {
        return this.getFiscalDocument({ tenantId: params.tenantId, fiscalDocumentId: params.fiscalDocumentId })
      }
      fields.push(`updated_at = NOW()`)
      values.push(params.tenantId)
      values.push(params.fiscalDocumentId)
      await client.query(
        `UPDATE fiscal_documents SET ${fields.join(', ')}
          WHERE tenant_id = $${i++} AND id = $${i}::uuid`,
        values,
      )
      return this.getFiscalDocument({ tenantId: params.tenantId, fiscalDocumentId: params.fiscalDocumentId })
    })
  }

  async listPendingFiscalDocuments(params: { tenantId: string }): Promise<FiscalDocument[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT id, tenant_id, branch_id, order_id, doc_type, status,
                 error_message, numero, serie, access_key, protocol,
                 authorized_at, xml_url, pdf_url, total_cents,
                 created_at, updated_at
          FROM fiscal_documents
          WHERE tenant_id = $1 AND status = 'PENDING'
          ORDER BY created_at ASC
          LIMIT 50
        `,
        [params.tenantId],
      )
      return res.rows.map((r) => this.mapFiscalDocumentRow(r))
    })
  }

  private mapFiscalDocumentRow(r: Record<string, unknown>): FiscalDocument {
    return {
      id: String(r.id),
      tenantId: String(r.tenant_id),
      branchId: String(r.branch_id),
      orderId: r.order_id ? String(r.order_id) : null,
      docType: r.doc_type as FiscalDocument['docType'],
      status: r.status as FiscalDocument['status'],
      errorMessage: (r.error_message as string | null) ?? null,
      numero: (r.numero as string | null) ?? null,
      serie: (r.serie as string | null) ?? null,
      accessKey: (r.access_key as string | null) ?? null,
      protocol: (r.protocol as string | null) ?? null,
      authorizedAt: toIso(r.authorized_at),
      xmlUrl: (r.xml_url as string | null) ?? null,
      pdfUrl: (r.pdf_url as string | null) ?? null,
      totalCents: r.total_cents == null ? null : Number(r.total_cents),
      createdAt: toIso(r.created_at) as string,
      updatedAt: toIso(r.updated_at) as string,
    }
  }

  // ===== Categorias — implementação Postgres =====
  // ID determinístico da categoria "Sem categoria" (per-tenant). Usado pelo seed
  // e por `ensureSystemCategory` para criar a categoria de sistema idempotentemente.
  private static readonly SYSTEM_CATEGORY_SLUG = '__system_uncategorized__'

  /**
   * Garante que existe uma categoria de sistema "Sem categoria" para o tenant.
   * Idempotente: chamada múltiplas vezes não duplica.
   *
   * SECURITY: a categoria é criada com is_system=true e position=-1 para que
   * sempre apareça por último em listagens ordenadas.
   */
  private async ensureSystemCategory(tenantId: string, client: PoolClient): Promise<string> {
    const systemId = `${PostgresStore.SYSTEM_CATEGORY_SLUG}-${tenantId}`
    await client.query(
      `
        INSERT INTO categories(id, tenant_id, name, description, color, icon, position, is_system, archived_at)
        VALUES ($1, $2, 'Sem categoria', 'Itens sem categoria definida', '#64748b', 'Package', -1, true, NULL)
        ON CONFLICT (id) DO NOTHING
      `,
      [systemId, tenantId],
    )
    return systemId
  }

  private mapCategoryRow(r: Record<string, unknown>): Category {
    return {
      id: String(r.id),
      tenantId: String(r.tenant_id),
      name: String(r.name),
      description: (r.description as string | null) ?? null,
      color: (r.color as string | null) ?? null,
      icon: (r.icon as string | null) ?? null,
      position: Number(r.position ?? 0),
      isSystem: Boolean(r.is_system),
      archivedAt: toIso(r.archived_at),
      createdAt: toIso(r.created_at) as string,
      updatedAt: toIso(r.updated_at) as string,
    }
  }

  async listCategories(params: { tenantId: string; includeArchived?: boolean }): Promise<Category[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      await this.ensureSystemCategory(params.tenantId, client)
      const archived = params.includeArchived ? '' : 'AND archived_at IS NULL'
      const res = await client.query(
        `
          SELECT id, tenant_id, name, description, color, icon, position, is_system,
                 archived_at, created_at, updated_at
          FROM categories
          WHERE tenant_id = $1 ${archived}
          ORDER BY is_system ASC, position ASC, lower(name) ASC
        `,
        [params.tenantId],
      )
      return res.rows.map((r) => this.mapCategoryRow(r))
    })
  }

  async getCategory(params: { tenantId: string; categoryId: string }): Promise<Category | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      await this.ensureSystemCategory(params.tenantId, client)
      const res = await client.query(
        `
          SELECT id, tenant_id, name, description, color, icon, position, is_system,
                 archived_at, created_at, updated_at
          FROM categories
          WHERE tenant_id = $1 AND id = $2
          LIMIT 1
        `,
        [params.tenantId, params.categoryId],
      )
      const r = res.rows[0]
      return r ? this.mapCategoryRow(r) : null
    })
  }

  async getSystemCategoryId(params: { tenantId: string }): Promise<string | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const systemId = await this.ensureSystemCategory(params.tenantId, client)
      return systemId
    })
  }

  async createCategory(params: {
    tenantId: string
    name: string
    description?: string | null
    color?: string | null
    icon?: string | null
    createdBy: string
  }): Promise<Category> {
    return this.transaction(params.tenantId, async (tx) => {
      const name = params.name.trim()
      if (!name) throw new Error('Nome da categoria é obrigatório')
      if (name.length > 80) throw new Error('Nome da categoria muito longo (máx 80)')

      const client = tx.client as PoolClient
      await this.ensureSystemCategory(params.tenantId, client)

      // Unicidade: case-insensitive, não-arquivada
      const dup = await client.query(
        `SELECT id FROM categories WHERE tenant_id = $1 AND lower(name) = lower($2) AND archived_at IS NULL LIMIT 1`,
        [params.tenantId, name],
      )
      if (dup.rows.length > 0) {
        throw new Error(`Já existe uma categoria com o nome "${name}"`)
      }

      // Próxima posição (max position + 1, apenas não-sistema não-arquivada)
      const posRes = await client.query(
        `SELECT COALESCE(MAX(position), 0) AS max_pos
           FROM categories
          WHERE tenant_id = $1 AND is_system = false AND archived_at IS NULL`,
        [params.tenantId],
      )
      const nextPos = Number(posRes.rows[0]?.max_pos ?? 0) + 1

      const id = crypto.randomUUID()
      const res = await client.query(
        `
          INSERT INTO categories(id, tenant_id, name, description, color, icon, position, is_system)
          VALUES ($1, $2, $3, $4, $5, $6, $7, false)
          RETURNING id, tenant_id, name, description, color, icon, position, is_system,
                    archived_at, created_at, updated_at
        `,
        [id, params.tenantId, name, params.description ?? null, params.color ?? null, params.icon ?? null, nextPos],
      )
      return this.mapCategoryRow(res.rows[0])
    }) as unknown as Promise<Category>
  }

  async updateCategory(params: {
    tenantId: string
    categoryId: string
    patch: Partial<Pick<Category, 'name' | 'description' | 'color' | 'icon' | 'position'>>
    updatedBy: string
  }): Promise<Category | null> {
    return this.transaction(params.tenantId, async (tx) => {
      const client = tx.client as PoolClient
      const cur = await client.query(
        `SELECT * FROM categories WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
        [params.tenantId, params.categoryId],
      )
      const row = cur.rows[0]
      if (!row) return null

      const isSystem = Boolean(row.is_system)
      const fields: string[] = []
      const values: unknown[] = []
      let i = 1
      const p = params.patch

      // Categoria de sistema: nome e posição travados. Só descrição/cor/ícone.
      if (!isSystem) {
        if (p.name !== undefined) {
          const name = String(p.name).trim()
          if (!name) throw new Error('Nome da categoria é obrigatório')
          if (name.length > 80) throw new Error('Nome da categoria muito longo (máx 80)')
          // Unicidade
          const dup = await client.query(
            `SELECT id FROM categories
              WHERE tenant_id = $1 AND id <> $2 AND lower(name) = lower($3) AND archived_at IS NULL
              LIMIT 1`,
            [params.tenantId, params.categoryId, name],
          )
          if (dup.rows.length > 0) throw new Error(`Já existe uma categoria com o nome "${name}"`)
          fields.push(`name = $${i++}`)
          values.push(name)
        }
        if (p.position !== undefined) {
          fields.push(`position = $${i++}`)
          values.push(p.position)
        }
      }
      if (p.description !== undefined) {
        fields.push(`description = $${i++}`)
        values.push(p.description)
      }
      if (p.color !== undefined) {
        fields.push(`color = $${i++}`)
        values.push(p.color)
      }
      if (p.icon !== undefined) {
        fields.push(`icon = $${i++}`)
        values.push(p.icon)
      }

      if (fields.length === 0) {
        // nada para atualizar — retorna atual
        return this.mapCategoryRow(row)
      }

      fields.push(`updated_at = NOW()`)
      values.push(params.tenantId, params.categoryId)
      const res = await client.query(
        `UPDATE categories SET ${fields.join(', ')}
          WHERE tenant_id = $${i++}::uuid AND id = $${i}::uuid
          RETURNING id, tenant_id, name, description, color, icon, position, is_system,
                    archived_at, created_at, updated_at`,
        values,
      )
      return this.mapCategoryRow(res.rows[0])
    }) as unknown as Promise<Category | null>
  }

  async archiveCategory(params: { tenantId: string; categoryId: string; updatedBy: string }): Promise<Category | null> {
    return this.transaction(params.tenantId, async (tx) => {
      const client = tx.client as PoolClient
      const cur = await client.query(
        `SELECT is_system, archived_at FROM categories WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
        [params.tenantId, params.categoryId],
      )
      const row = cur.rows[0]
      if (!row) return null
      if (row.is_system) throw new Error('Categoria padrão do sistema não pode ser arquivada')
      if (row.archived_at) {
        // já arquivada — retorna atual
        const full = await client.query(
          `SELECT * FROM categories WHERE tenant_id = $1 AND id = $2`,
          [params.tenantId, params.categoryId],
        )
        return this.mapCategoryRow(full.rows[0])
      }
      const res = await client.query(
        `UPDATE categories SET archived_at = NOW(), updated_at = NOW()
          WHERE tenant_id = $1 AND id = $2
          RETURNING id, tenant_id, name, description, color, icon, position, is_system,
                    archived_at, created_at, updated_at`,
        [params.tenantId, params.categoryId],
      )
      return this.mapCategoryRow(res.rows[0])
    }) as unknown as Promise<Category | null>
  }

  async restoreCategory(params: { tenantId: string; categoryId: string; updatedBy: string }): Promise<Category | null> {
    return this.transaction(params.tenantId, async (tx) => {
      const client = tx.client as PoolClient
      const res = await client.query(
        `UPDATE categories SET archived_at = NULL, updated_at = NOW()
          WHERE tenant_id = $1 AND id = $2
          RETURNING id, tenant_id, name, description, color, icon, position, is_system,
                    archived_at, created_at, updated_at`,
        [params.tenantId, params.categoryId],
      )
      return res.rows[0] ? this.mapCategoryRow(res.rows[0]) : null
    }) as unknown as Promise<Category | null>
  }

  async deleteCategory(params: {
    tenantId: string
    categoryId: string
    fallbackCategoryId: string | null
    updatedBy: string
  }): Promise<{ deletedId: string; movedItems: number }> {
    return this.transaction(params.tenantId, async (tx) => {
      const client = tx.client as PoolClient
      const cur = await client.query(
        `SELECT is_system FROM categories WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
        [params.tenantId, params.categoryId],
      )
      const row = cur.rows[0]
      if (!row) throw new Error('Categoria não encontrada')
      if (row.is_system) throw new Error('Categoria padrão do sistema não pode ser excluída')

      // Regra: pelo menos 1 categoria não-arquivada e não-sistema deve restar
      const activeNonSystem = await client.query(
        `SELECT COUNT(*)::int AS n
           FROM categories
          WHERE tenant_id = $1 AND id <> $2 AND is_system = false AND archived_at IS NULL`,
        [params.tenantId, params.categoryId],
      )
      if (Number(activeNonSystem.rows[0]?.n ?? 0) === 0) {
        throw new Error('Não é possível excluir a única categoria restante. Crie outra antes.')
      }

      // Resolve fallback (null = "Sem categoria" = categoria de sistema)
      let fallbackId: string
      if (params.fallbackCategoryId === null) {
        fallbackId = await this.ensureSystemCategory(params.tenantId, client)
      } else {
        const fb = await client.query(
          `SELECT id FROM categories WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
          [params.tenantId, params.fallbackCategoryId],
        )
        if (fb.rows.length === 0) throw new Error('Categoria de fallback inválida')
        fallbackId = String(fb.rows[0].id)
      }

      // Move produtos para o fallback
      const movRes = await client.query(
        `UPDATE products SET category_id = $1 WHERE tenant_id = $2 AND category_id = $3`,
        [fallbackId, params.tenantId, params.categoryId],
      )
      const movedItems = movRes.rowCount ?? 0

      // Deleta categoria
      await client.query(`DELETE FROM categories WHERE tenant_id = $1 AND id = $2`, [
        params.tenantId,
        params.categoryId,
      ])
      return { deletedId: params.categoryId, movedItems }
    }) as unknown as Promise<{ deletedId: string; movedItems: number }>
  }

  async reorderCategories(params: { tenantId: string; orderedIds: string[]; updatedBy: string }): Promise<Category[]> {
    return this.transaction(params.tenantId, async (tx) => {
      const client = tx.client as PoolClient
      let pos = 0
      for (const id of params.orderedIds) {
        await client.query(
          `UPDATE categories SET position = $1, updated_at = NOW()
            WHERE tenant_id = $2 AND id = $3 AND is_system = false`,
          [pos++, params.tenantId, id],
        )
      }
      const all = await this.listCategories({ tenantId: params.tenantId, includeArchived: true })
      return all
    }) as unknown as Promise<Category[]>
  }

  async bulkMoveProducts(params: {
    tenantId: string
    productIds: string[]
    targetCategoryId: string | null
    updatedBy: string
  }): Promise<number> {
    return this.transaction(params.tenantId, async (tx) => {
      const client = tx.client as PoolClient
      let targetId: string
      if (params.targetCategoryId === null) {
        targetId = await this.ensureSystemCategory(params.tenantId, client)
      } else {
        const cat = await client.query(
          `SELECT id FROM categories
            WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL
            LIMIT 1`,
          [params.tenantId, params.targetCategoryId],
        )
        if (cat.rows.length === 0) throw new Error('Categoria destino inválida ou arquivada')
        targetId = String(cat.rows[0].id)
      }
      if (params.productIds.length === 0) return 0
      const res = await client.query(
        `UPDATE products SET category_id = $1
          WHERE tenant_id = $2 AND id = ANY($3::uuid[])`,
        [targetId, params.tenantId, params.productIds],
      )
      return res.rowCount ?? 0
    }) as unknown as Promise<number>
  }

  async countProductsByCategory(params: { tenantId: string; categoryId: string | null }): Promise<number> {
    return this.withTenantClient(params.tenantId, async (client) => {
      // null = "Sem categoria" = categoria de sistema
      if (params.categoryId === null) {
        const systemId = await this.ensureSystemCategory(params.tenantId, client)
        const res = await client.query(
          `SELECT COUNT(*)::int AS n FROM products
            WHERE tenant_id = $1 AND active = true AND category_id = $2`,
          [params.tenantId, systemId],
        )
        return Number(res.rows[0]?.n ?? 0)
      }
      const res = await client.query(
        `SELECT COUNT(*)::int AS n FROM products
          WHERE tenant_id = $1 AND active = true AND category_id = $2`,
        [params.tenantId, params.categoryId],
      )
      return Number(res.rows[0]?.n ?? 0)
    })
  }

  async updateProduct(params: {
    tenantId: string
    productId: string
    patch: Partial<Pick<Product, 'name' | 'baseUnit' | 'categoryId' | 'active' | 'sku' | 'averageCostCents'>>
  }): Promise<Product | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const p = params.patch
      // monta UPDATE dinâmico
      const fields: string[] = []
      const values: unknown[] = []
      let i = 1
      if (p.sku !== undefined) { fields.push(`sku = $${i++}`); values.push(p.sku) }
      if (p.name !== undefined) { fields.push(`name = $${i++}`); values.push(p.name) }
      if (p.baseUnit !== undefined) { fields.push(`base_unit = $${i++}`); values.push(p.baseUnit) }
      if (p.categoryId !== undefined) { fields.push(`category_id = $${i++}`); values.push(p.categoryId) }
      if (p.active !== undefined) { fields.push(`active = $${i++}`); values.push(p.active) }
      if (p.averageCostCents !== undefined) { fields.push(`average_cost_cents = $${i++}`); values.push(p.averageCostCents) }
      if (fields.length === 0) {
        // nada a atualizar — só retorna atual
        const res = await client.query(
          `SELECT * FROM products WHERE tenant_id = $1 AND id = $2::uuid`,
          [params.tenantId, params.productId],
        )
        return res.rows[0] ? this.mapProduct(res.rows[0]) : null
      }
      values.push(params.tenantId)
      values.push(params.productId)
      const res = await client.query(
        `UPDATE products SET ${fields.join(', ')}
          WHERE tenant_id = $${i++} AND id = $${i}::uuid
          RETURNING *`,
        values,
      )
      return res.rows[0] ? this.mapProduct(res.rows[0]) : null
    })
  }

  private mapProduct(row: Record<string, unknown>): Product {
    return {
      id: String(row.id),
      tenantId: String(row.tenant_id),
      sku: String(row.sku),
      name: String(row.name),
      baseUnit: String(row.base_unit),
      categoryId: row.category_id ? String(row.category_id) : null,
      active: Boolean(row.active),
      averageCostCents: Number(row.average_cost_cents ?? 0),
      createdAt: String(row.created_at),
    }
  }

  // ===== Suppliers =====
  private mapSupplierRow(r: Record<string, unknown>): Supplier {
    return {
      id: String(r.id),
      tenantId: String(r.tenant_id),
      name: String(r.name),
      document: (r.document as string | null) ?? null,
      email: (r.email as string | null) ?? null,
      phone: (r.phone as string | null) ?? null,
      contactName: (r.contact_name as string | null) ?? null,
      address: (r.address as string | null) ?? null,
      city: (r.city as string | null) ?? null,
      state: (r.state as string | null) ?? null,
      zip: (r.zip as string | null) ?? null,
      paymentTerms: (r.payment_terms as string | null) ?? null,
      leadTimeDays: r.lead_time_days == null ? null : Number(r.lead_time_days),
      notes: (r.notes as string | null) ?? null,
      active: Boolean(r.active),
      createdAt: toIso(r.created_at) as string,
      updatedAt: toIso(r.updated_at) as string,
    }
  }

  async listSuppliers(params: { tenantId: string; query?: string; includeArchived?: boolean }): Promise<Supplier[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const archived = params.includeArchived ? '' : 'AND active = true'
      const q = params.query?.trim().toLowerCase()
      const like = q ? `%${q}%` : null
      const res = await client.query(
        `
          SELECT id, tenant_id, name, document, email, phone, contact_name, address,
                 city, state, zip, payment_terms, lead_time_days, notes, active,
                 created_at, updated_at
          FROM suppliers
          WHERE tenant_id = $1 ${archived}
            AND ($2::text IS NULL OR lower(name) LIKE $2 OR lower(coalesce(document, '')) LIKE $2)
          ORDER BY lower(name) ASC
          LIMIT 200
        `,
        [params.tenantId, like],
      )
      return res.rows.map((r) => this.mapSupplierRow(r))
    })
  }

  async getSupplier(params: { tenantId: string; supplierId: string }): Promise<Supplier | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const res = await client.query(
        `
          SELECT id, tenant_id, name, document, email, phone, contact_name, address,
                 city, state, zip, payment_terms, lead_time_days, notes, active,
                 created_at, updated_at
          FROM suppliers WHERE tenant_id = $1 AND id = $2::uuid LIMIT 1
        `,
        [params.tenantId, params.supplierId],
      )
      return res.rows[0] ? this.mapSupplierRow(res.rows[0]) : null
    })
  }

  async createSupplier(params: Omit<Supplier, 'id' | 'createdAt' | 'updatedAt'>): Promise<Supplier> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const name = params.name.trim()
      if (!name) throw new Error('Nome do fornecedor é obrigatório')
      const dup = await client.query(
        `SELECT id FROM suppliers WHERE tenant_id = $1 AND lower(name) = lower($2) AND active = true LIMIT 1`,
        [params.tenantId, name],
      )
      if (dup.rows.length > 0) throw new Error(`Já existe um fornecedor com o nome "${name}"`)
      const id = crypto.randomUUID()
      const res = await client.query(
        `
          INSERT INTO suppliers(
            id, tenant_id, name, document, email, phone, contact_name, address,
            city, state, zip, payment_terms, lead_time_days, notes, active
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
          RETURNING id, tenant_id, name, document, email, phone, contact_name, address,
                    city, state, zip, payment_terms, lead_time_days, notes, active,
                    created_at, updated_at
        `,
        [
          id, params.tenantId, name, params.document ?? null, params.email ?? null,
          params.phone ?? null, params.contactName ?? null, params.address ?? null,
          params.city ?? null, params.state ?? null, params.zip ?? null,
          params.paymentTerms ?? null, params.leadTimeDays ?? null, params.notes ?? null,
          params.active,
        ],
      )
      return this.mapSupplierRow(res.rows[0])
    })
  }

  async updateSupplier(params: { tenantId: string; supplierId: string; patch: Partial<Omit<Supplier, 'id' | 'tenantId' | 'createdAt'>> }): Promise<Supplier | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const p = params.patch
      const fields: string[] = []
      const values: unknown[] = []
      let i = 1
      if (p.name !== undefined) {
        const name = String(p.name).trim()
        if (!name) throw new Error('Nome do fornecedor é obrigatório')
        const dup = await client.query(
          `SELECT id FROM suppliers WHERE tenant_id = $1 AND id <> $2 AND lower(name) = lower($3) AND active = true LIMIT 1`,
          [params.tenantId, params.supplierId, name],
        )
        if (dup.rows.length > 0) throw new Error(`Já existe um fornecedor com o nome "${name}"`)
        fields.push(`name = $${i++}`); values.push(name)
      }
      if (p.document !== undefined) { fields.push(`document = $${i++}`); values.push(p.document) }
      if (p.email !== undefined) { fields.push(`email = $${i++}`); values.push(p.email) }
      if (p.phone !== undefined) { fields.push(`phone = $${i++}`); values.push(p.phone) }
      if (p.contactName !== undefined) { fields.push(`contact_name = $${i++}`); values.push(p.contactName) }
      if (p.address !== undefined) { fields.push(`address = $${i++}`); values.push(p.address) }
      if (p.city !== undefined) { fields.push(`city = $${i++}`); values.push(p.city) }
      if (p.state !== undefined) { fields.push(`state = $${i++}`); values.push(p.state) }
      if (p.zip !== undefined) { fields.push(`zip = $${i++}`); values.push(p.zip) }
      if (p.paymentTerms !== undefined) { fields.push(`payment_terms = $${i++}`); values.push(p.paymentTerms) }
      if (p.leadTimeDays !== undefined) { fields.push(`lead_time_days = $${i++}`); values.push(p.leadTimeDays) }
      if (p.notes !== undefined) { fields.push(`notes = $${i++}`); values.push(p.notes) }
      if (p.active !== undefined) { fields.push(`active = $${i++}`); values.push(p.active) }
      if (fields.length === 0) {
        return this.getSupplier({ tenantId: params.tenantId, supplierId: params.supplierId })
      }
      fields.push(`updated_at = NOW()`)
      values.push(params.tenantId); values.push(params.supplierId)
      await client.query(
        `UPDATE suppliers SET ${fields.join(', ')} WHERE tenant_id = $${i++} AND id = $${i}::uuid`,
        values,
      )
      return this.getSupplier({ tenantId: params.tenantId, supplierId: params.supplierId })
    })
  }

  async archiveSupplier(params: { tenantId: string; supplierId: string }): Promise<Supplier | null> {
    return this.updateSupplier({ tenantId: params.tenantId, supplierId: params.supplierId, patch: { active: false } })
  }

  async restoreSupplier(params: { tenantId: string; supplierId: string }): Promise<Supplier | null> {
    return this.updateSupplier({ tenantId: params.tenantId, supplierId: params.supplierId, patch: { active: true } })
  }

  async deleteSupplier(params: { tenantId: string; supplierId: string }): Promise<{ deletedId: string }> {
    return this.withTenantClient(params.tenantId, async (client) => {
      // Regra: bloqueia se houver pedidos de compra
      const usage = await client.query(
        `SELECT COUNT(*)::int AS n FROM purchase_orders WHERE tenant_id = $1 AND supplier_id = $2`,
        [params.tenantId, params.supplierId],
      )
      if (Number(usage.rows[0]?.n ?? 0) > 0) {
        throw new Error('Fornecedor possui pedidos de compra. Arquive-o em vez de excluir.')
      }
      await client.query(`DELETE FROM suppliers WHERE tenant_id = $1 AND id = $2::uuid`, [params.tenantId, params.supplierId])
      return { deletedId: params.supplierId }
    })
  }

  // ===== Purchase Orders =====
  private mapPurchaseOrderRow(r: Record<string, unknown>, items: PurchaseOrderItem[]): PurchaseOrder {
    return {
      id: String(r.id),
      tenantId: String(r.tenant_id),
      supplierId: String(r.supplier_id),
      supplierName: String(r.supplier_name),
      status: r.status as PurchaseOrder['status'],
      items,
      totalCents: Number(r.total_cents),
      expectedDate: (r.expected_date as string | null) ?? null,
      notes: (r.notes as string | null) ?? null,
      createdAt: toIso(r.created_at) as string,
      updatedAt: toIso(r.updated_at) as string,
      receivedAt: toIso(r.received_at),
      receivedBy: r.received_by ? String(r.received_by) : null,
      createdBy: String(r.created_by),
    }
  }

  private mapPurchaseOrderItemRow(r: Record<string, unknown>): PurchaseOrderItem {
    return {
      productId: String(r.product_id),
      productName: String(r.product_name),
      sku: String(r.sku),
      unitCode: String(r.unit_code),
      quantity: Number(r.quantity),
      unitCostCents: Number(r.unit_cost_cents),
      totalCents: Number(r.total_cents),
    }
  }

  async listPurchaseOrders(params: { tenantId: string; status?: 'DRAFT' | 'SENT' | 'CONFIRMED' | 'RECEIVED' | 'CANCELED' | 'all'; supplierId?: string }): Promise<PurchaseOrder[]> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const conds: string[] = ['po.tenant_id = $1']
      const values: unknown[] = [params.tenantId]
      if (params.status && params.status !== 'all') { conds.push(`po.status = $${values.length + 1}`); values.push(params.status) }
      if (params.supplierId) { conds.push(`po.supplier_id = $${values.length + 1}::uuid`); values.push(params.supplierId) }
      const ordersRes = await client.query(
        `
          SELECT po.id, po.tenant_id, po.supplier_id, po.supplier_name, po.status,
                 po.total_cents, po.expected_date, po.notes, po.created_at, po.updated_at,
                 po.received_at, po.received_by, po.created_by
          FROM purchase_orders po
          WHERE ${conds.join(' AND ')}
          ORDER BY po.created_at DESC
          LIMIT 200
        `,
        values,
      )
      if (ordersRes.rows.length === 0) return []
      const ids = ordersRes.rows.map((r) => String(r.id))
      const itemsRes = await client.query(
        `SELECT tenant_id, purchase_order_id, product_id, product_name, sku, unit_code,
                quantity, unit_cost_cents, total_cents
         FROM purchase_order_items
         WHERE tenant_id = $1 AND purchase_order_id = ANY($2::uuid[])
         ORDER BY purchase_order_id, sku`,
        [params.tenantId, ids],
      )
      const itemsByOrder = new Map<string, PurchaseOrderItem[]>()
      for (const r of itemsRes.rows) {
        const list = itemsByOrder.get(String(r.purchase_order_id)) ?? []
        list.push(this.mapPurchaseOrderItemRow(r))
        itemsByOrder.set(String(r.purchase_order_id), list)
      }
      return ordersRes.rows.map((r) => this.mapPurchaseOrderRow(r, itemsByOrder.get(String(r.id)) ?? []))
    })
  }

  async getPurchaseOrder(params: { tenantId: string; orderId: string }): Promise<PurchaseOrder | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const orderRes = await client.query(
        `
          SELECT id, tenant_id, supplier_id, supplier_name, status, total_cents, expected_date, notes,
                 created_at, updated_at, received_at, received_by, created_by
          FROM purchase_orders WHERE tenant_id = $1 AND id = $2::uuid LIMIT 1
        `,
        [params.tenantId, params.orderId],
      )
      if (orderRes.rows.length === 0) return null
      const itemsRes = await client.query(
        `SELECT tenant_id, purchase_order_id, product_id, product_name, sku, unit_code,
                quantity, unit_cost_cents, total_cents
         FROM purchase_order_items WHERE tenant_id = $1 AND purchase_order_id = $2::uuid`,
        [params.tenantId, params.orderId],
      )
      return this.mapPurchaseOrderRow(orderRes.rows[0], itemsRes.rows.map((r) => this.mapPurchaseOrderItemRow(r)))
    })
  }

  async createPurchaseOrder(
    params: Omit<PurchaseOrder, 'id' | 'createdAt' | 'updatedAt' | 'totalCents' | 'receivedAt' | 'receivedBy' | 'supplierName'> & {
      items: Array<Omit<PurchaseOrderItem, 'productName' | 'sku' | 'totalCents'>>
    },
  ): Promise<PurchaseOrder> {
    return this.transaction(params.tenantId, async (tx) => {
      const client = tx.client as PoolClient
      // Carrega supplier para snapshot
      const sup = await client.query(
        `SELECT name FROM suppliers WHERE tenant_id = $1 AND id = $2::uuid LIMIT 1`,
        [params.tenantId, params.supplierId],
      )
      if (sup.rows.length === 0) throw new Error('Fornecedor não encontrado')

      // Carrega produtos para snapshot
      const productIds = params.items.map((it) => it.productId)
      const productsRes = await client.query(
        `SELECT id, name, sku FROM products WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
        [params.tenantId, productIds],
      )
      const productById = new Map(productsRes.rows.map((r) => [String(r.id), { name: String(r.name), sku: String(r.sku) }]))
      for (const it of params.items) {
        if (!productById.has(it.productId)) {
          throw new Error(`Produto ${it.productId} não encontrado`)
        }
      }

      // totalCents
      const totalCents = params.items.reduce((acc, it) => acc + it.unitCostCents * it.quantity, 0)

      const id = crypto.randomUUID()
      const orderRes = await client.query(
        `
          INSERT INTO purchase_orders(
            id, tenant_id, supplier_id, supplier_name, status, total_cents,
            expected_date, notes, created_by
          ) VALUES ($1, $2, $3::uuid, $4, $5, $6, $7, $8, $9::uuid)
          RETURNING id, tenant_id, supplier_id, supplier_name, status, total_cents,
                    expected_date, notes, created_at, updated_at,
                    received_at, received_by, created_by
        `,
        [
          id, params.tenantId, params.supplierId, String(sup.rows[0].name), params.status,
          totalCents, params.expectedDate ?? null, params.notes ?? null, params.createdBy,
        ],
      )

      // Insere items com snapshot
      for (const it of params.items) {
        const p = productById.get(it.productId)!
        const total = it.unitCostCents * it.quantity
        await client.query(
          `
            INSERT INTO purchase_order_items(
              tenant_id, purchase_order_id, product_id, product_name, sku,
              unit_code, quantity, unit_cost_cents, total_cents
            ) VALUES ($1, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, $9)
          `,
          [params.tenantId, id, it.productId, p.name, p.sku, it.unitCode, it.quantity, it.unitCostCents, total],
        )
      }
      // Retorna com items
      const items: PurchaseOrderItem[] = params.items.map((it) => {
        const p = productById.get(it.productId)!
        return {
          productId: it.productId,
          productName: p.name,
          sku: p.sku,
          unitCode: it.unitCode,
          quantity: it.quantity,
          unitCostCents: it.unitCostCents,
          totalCents: it.unitCostCents * it.quantity,
        }
      })
      return this.mapPurchaseOrderRow(orderRes.rows[0], items)
    }) as unknown as Promise<PurchaseOrder>
  }

  async updatePurchaseOrderStatus(params: {
    tenantId: string
    orderId: string
    status: PurchaseOrder['status']
    expectedDate?: string | null
    notes?: string | null
    receivedBy?: string | null
  }): Promise<PurchaseOrder | null> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const fields: string[] = ['status = $1', 'updated_at = NOW()']
      const values: unknown[] = [params.status]
      let i = 2
      if (params.expectedDate !== undefined) { fields.push(`expected_date = $${i++}`); values.push(params.expectedDate) }
      if (params.notes !== undefined) { fields.push(`notes = $${i++}`); values.push(params.notes) }
      if (params.receivedBy !== undefined) { fields.push(`received_by = $${i++}::uuid`); values.push(params.receivedBy) }
      values.push(params.tenantId); values.push(params.orderId)
      await client.query(
        `UPDATE purchase_orders SET ${fields.join(', ')} WHERE tenant_id = $${i++} AND id = $${i}::uuid`,
        values,
      )
      return this.getPurchaseOrder({ tenantId: params.tenantId, orderId: params.orderId })
    })
  }

  async deletePurchaseOrder(params: { tenantId: string; orderId: string }): Promise<{ deletedId: string }> {
    return this.withTenantClient(params.tenantId, async (client) => {
      const cur = await client.query(
        `SELECT status FROM purchase_orders WHERE tenant_id = $1 AND id = $2::uuid`,
        [params.tenantId, params.orderId],
      )
      if (cur.rows.length === 0) throw new Error('Pedido não encontrado')
      if (cur.rows[0].status === 'RECEIVED') {
        throw new Error('Pedido já recebido não pode ser excluído (preserva auditoria)')
      }
      await client.query(`DELETE FROM purchase_orders WHERE tenant_id = $1 AND id = $2::uuid`, [params.tenantId, params.orderId])
      return { deletedId: params.orderId }
    })
  }

  async receivePurchaseOrder(params: { tenantId: string; orderId: string; branchId: string; receivedBy: string }): Promise<{ order: PurchaseOrder; movementsCreated: number }> {
    return this.transaction(params.tenantId, async (tx) => {
      const client = tx.client as PoolClient
      const orderRes = await client.query(
        `SELECT status FROM purchase_orders WHERE tenant_id = $1 AND id = $2::uuid FOR UPDATE`,
        [params.tenantId, params.orderId],
      )
      if (orderRes.rows.length === 0) throw new Error('Pedido não encontrado')
      if (orderRes.rows[0].status === 'RECEIVED') throw new Error('Pedido já foi recebido')

      const itemsRes = await client.query(
        `SELECT product_id, product_name, quantity, unit_cost_cents
         FROM purchase_order_items WHERE tenant_id = $1 AND purchase_order_id = $2::uuid`,
        [params.tenantId, params.orderId],
      )

      // Cria inventory_movements de ENTRADA para cada item
      for (const it of itemsRes.rows) {
        await client.query(
          `
            INSERT INTO inventory_movements(
              id, tenant_id, branch_id, product_id, movement_type, quantity_base,
              ref_type, ref_id, reason, created_by, unit_cost_cents, unit_revenue_cents
            ) VALUES (
              $1, $2, $3::uuid, $4::uuid, 'PURCHASE_IN', $5, 'PURCHASE_ORDER', $6::uuid, $7, $8::uuid, $9, NULL
            )
          `,
          [
            crypto.randomUUID(), params.tenantId, params.branchId, String(it.product_id),
            Number(it.quantity), params.orderId, `Recebimento de pedido de compra`,
            params.receivedBy, Number(it.unit_cost_cents),
          ],
        )
        // Atualiza/atualiza inventory_balances
        await client.query(
          `
            INSERT INTO inventory_balances(tenant_id, branch_id, product_id, quantity_base, updated_at)
            VALUES ($1, $2::uuid, $3::uuid, $4, NOW())
            ON CONFLICT (tenant_id, branch_id, product_id)
            DO UPDATE SET quantity_base = inventory_balances.quantity_base + EXCLUDED.quantity_base, updated_at = NOW()
          `,
          [params.tenantId, params.branchId, String(it.product_id), Number(it.quantity)],
        )
        // Atualiza CMV (average_cost_cents) do produto
        const productId = String(it.product_id)
        const cur = await client.query(
          `SELECT COALESCE(average_cost_cents, 0) AS avg FROM products WHERE tenant_id = $1 AND id = $2::uuid`,
          [params.tenantId, productId],
        )
        const stock = await client.query(
          `SELECT COALESCE(SUM(quantity_base), 0) AS qty FROM inventory_balances
            WHERE tenant_id = $1 AND product_id = $2::uuid`,
          [params.tenantId, productId],
        )
        const currentAvg = cur.rows[0] ? Number(cur.rows[0].avg) : 0
        const currentStock = Number(stock.rows[0]?.qty ?? 0) - Number(it.quantity) // antes desta entrada
        const inQty = Number(it.quantity)
        const costIn = Number(it.unit_cost_cents)
        const totalQty = currentStock + inQty
        const newAvg = totalQty > 0 ? Math.round((currentStock * currentAvg + inQty * costIn) / totalQty) : costIn
        await client.query(
          `UPDATE products SET average_cost_cents = $3 WHERE tenant_id = $1 AND id = $2::uuid`,
          [params.tenantId, productId, newAvg],
        )
      }

      // Marca como RECEIVED
      await client.query(
        `UPDATE purchase_orders SET status = 'RECEIVED', received_at = NOW(), received_by = $1::uuid, updated_at = NOW()
          WHERE tenant_id = $2 AND id = $3::uuid`,
        [params.receivedBy, params.tenantId, params.orderId],
      )
      const order = await this.getPurchaseOrder({ tenantId: params.tenantId, orderId: params.orderId })
      return { order: order!, movementsCreated: itemsRes.rows.length }
    }) as unknown as Promise<{ order: PurchaseOrder; movementsCreated: number }>
  }
}
