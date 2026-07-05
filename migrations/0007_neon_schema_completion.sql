-- ============================================================================
-- 0007_neon_schema_completion.sql
-- ============================================================================
-- Completa o schema para casar 100% com o Type Store (api/infra/store.ts).
-- Necessário para o backend PostgresStore funcionar com Neon.
--
-- Aplica:
--  - Renomeia colunas antigas (cash_sessions/cash_movements) para alinhar com TS
--  - Adiciona colunas que faltavam em tenants, customers, products,
--    inventory_movements, fiscal_documents
--  - Cria tabelas que NUNCA foram criadas (suppliers, purchase_orders,
--    purchase_order_items) — migrations anteriores referenciavam-nas nos
--    índices mas não criavam (bug corrigido aqui)
--
-- Idempotente: pode rodar múltiplas vezes. Seguro para ambiente limpo.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) tenants — adicionar colunas que faltavam
-- ----------------------------------------------------------------------------
ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS business_type      TEXT NOT NULL DEFAULT 'delivery',
  ADD COLUMN IF NOT EXISTS enabled_modules    JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS legal_name         TEXT,
  ADD COLUMN IF NOT EXISTS trade_name         TEXT,
  ADD COLUMN IF NOT EXISTS tax_id             TEXT;

CREATE INDEX IF NOT EXISTS idx_tenants_business_type ON tenants(business_type);

COMMENT ON COLUMN tenants.business_type IS
  'Tipo de negócio do tenant (delivery, retail, etc). Usado para filtrar módulos default.';
COMMENT ON COLUMN tenants.enabled_modules IS
  'Array JSON de ModuleId ativos para este tenant. Frontend consulta para montar sidebar.';

-- ----------------------------------------------------------------------------
-- 2) customers — campos extras (LGPD, marketing, vendas B2B)
-- ----------------------------------------------------------------------------
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS trade_name         TEXT,
  ADD COLUMN IF NOT EXISTS tax_id             TEXT,
  ADD COLUMN IF NOT EXISTS email              TEXT,
  ADD COLUMN IF NOT EXISTS whatsapp           TEXT,
  ADD COLUMN IF NOT EXISTS city               TEXT,
  ADD COLUMN IF NOT EXISTS state              TEXT,
  ADD COLUMN IF NOT EXISTS zip                TEXT,
  ADD COLUMN IF NOT EXISTS tags               JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS lifecycle          TEXT NOT NULL DEFAULT 'lead',
  ADD COLUMN IF NOT EXISTS notes              TEXT,
  ADD COLUMN IF NOT EXISTS credit_limit_cents INTEGER,
  ADD COLUMN IF NOT EXISTS updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Backfill: existing customers devem ter updated_at coerente
UPDATE customers SET updated_at = created_at WHERE updated_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_customers_tenant_lifecycle
  ON customers(tenant_id, lifecycle) WHERE active = true;
CREATE INDEX IF NOT EXISTS idx_customers_tenant_tags_gin
  ON customers USING GIN (tags);
CREATE INDEX IF NOT EXISTS idx_customers_tenant_name_trgm
  ON customers USING GIN (lower(name) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_customers_tenant_phone
  ON customers(tenant_id, phone);

-- ----------------------------------------------------------------------------
-- 3) products — average_cost_cents (CMV)
-- ----------------------------------------------------------------------------
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS average_cost_cents INTEGER NOT NULL DEFAULT 0;

COMMENT ON COLUMN products.average_cost_cents IS
  'Custo médio ponderado (CMV) em centavos. Recalculado a cada entrada via updateProductAverageCost().';

-- ----------------------------------------------------------------------------
-- 4) inventory_movements — unit_cost_cents e unit_revenue_cents (CMV/auditoria)
-- ----------------------------------------------------------------------------
ALTER TABLE inventory_movements
  ADD COLUMN IF NOT EXISTS unit_cost_cents    INTEGER,
  ADD COLUMN IF NOT EXISTS unit_revenue_cents INTEGER;

COMMENT ON COLUMN inventory_movements.unit_cost_cents IS
  'Custo unitário congelado no momento do movimento. Em entradas = custo de aquisição. Em saídas = CMV.';
COMMENT ON COLUMN inventory_movements.unit_revenue_cents IS
  'Receita unitária (vendas). Null em perdas/quebras/ajustes sem receita.';

-- ----------------------------------------------------------------------------
-- 5) cash_sessions — alinhar shape com TS Type Store.CashSession
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  -- Renomear colunas antigas para nomes alinhados com TS (idempotente via IF EXISTS)
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='cash_sessions' AND column_name='opening_float_cents') THEN
    ALTER TABLE cash_sessions RENAME COLUMN opening_float_cents TO opening_cents;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='cash_sessions' AND column_name='closing_declared_cents') THEN
    ALTER TABLE cash_sessions RENAME COLUMN closing_declared_cents TO closing_cents;
  END IF;
END$$;

ALTER TABLE cash_sessions
  ADD COLUMN IF NOT EXISTS register_name     TEXT,
  ADD COLUMN IF NOT EXISTS operator_name     TEXT,
  ADD COLUMN IF NOT EXISTS expected_cents     INTEGER,
  ADD COLUMN IF NOT EXISTS difference_cents  INTEGER,
  ADD COLUMN IF NOT EXISTS status            TEXT NOT NULL DEFAULT 'open',
  ADD COLUMN IF NOT EXISTS notes             TEXT;

-- Backfill: existing sessions devem ter expected_cents = opening_cents
UPDATE cash_sessions SET expected_cents = opening_cents WHERE expected_cents IS NULL;

CREATE INDEX IF NOT EXISTS idx_cash_sessions_tenant_status_open
  ON cash_sessions(tenant_id, branch_id) WHERE status = 'open';

-- ----------------------------------------------------------------------------
-- 6) cash_movements — alinhar shape com TS Type Store.CashMovement
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='cash_movements' AND column_name='cash_session_id') THEN
    ALTER TABLE cash_movements RENAME COLUMN cash_session_id TO session_id;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='cash_movements' AND column_name='movement_type') THEN
    ALTER TABLE cash_movements RENAME COLUMN movement_type TO type;
  END IF;
END$$;

ALTER TABLE cash_movements
  ADD COLUMN IF NOT EXISTS reason   TEXT,
  ADD COLUMN IF NOT EXISTS order_id UUID;

CREATE INDEX IF NOT EXISTS idx_cash_movements_tenant_session
  ON cash_movements(tenant_id, session_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 7) fiscal_documents — campos da NF-e (numero, chave, protocolo, etc)
-- ----------------------------------------------------------------------------
ALTER TABLE fiscal_documents
  ADD COLUMN IF NOT EXISTS numero         TEXT,
  ADD COLUMN IF NOT EXISTS serie          TEXT,
  ADD COLUMN IF NOT EXISTS access_key     TEXT,
  ADD COLUMN IF NOT EXISTS protocol       TEXT,
  ADD COLUMN IF NOT EXISTS authorized_at  TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS xml_url        TEXT,
  ADD COLUMN IF NOT EXISTS pdf_url        TEXT,
  ADD COLUMN IF NOT EXISTS total_cents    INTEGER;

CREATE INDEX IF NOT EXISTS idx_fiscal_documents_tenant_order
  ON fiscal_documents(tenant_id, order_id);

-- ----------------------------------------------------------------------------
-- 8) suppliers — TABELA QUE NUNCA FOI CRIADA
--    (migração 0004 referencia idx_suppliers_tenant mas a tabela não existia)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  document TEXT,
  email TEXT,
  phone TEXT,
  contact_name TEXT,
  address TEXT,
  city TEXT,
  state TEXT,
  zip TEXT,
  payment_terms TEXT,
  lead_time_days INTEGER,
  notes TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS suppliers_tenant_name_uidx
  ON suppliers(tenant_id, lower(name)) WHERE active = true;
CREATE INDEX IF NOT EXISTS idx_suppliers_tenant ON suppliers(tenant_id);

ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS suppliers_tenant_isolation ON suppliers;
CREATE POLICY suppliers_tenant_isolation ON suppliers
  USING (tenant_id = current_setting('app.tenant_id', TRUE)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', TRUE)::uuid);

-- ----------------------------------------------------------------------------
-- 9) purchase_orders — TABELA QUE NUNCA FOI CRIADA
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS purchase_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  supplier_id UUID NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  supplier_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  total_cents INTEGER NOT NULL DEFAULT 0,
  expected_date DATE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  received_at TIMESTAMPTZ,
  received_by UUID,
  created_by UUID NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_po_tenant_created
  ON purchase_orders(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_po_tenant_status
  ON purchase_orders(tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_po_tenant_supplier
  ON purchase_orders(tenant_id, supplier_id);

ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS po_tenant_isolation ON purchase_orders;
CREATE POLICY po_tenant_isolation ON purchase_orders
  USING (tenant_id = current_setting('app.tenant_id', TRUE)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', TRUE)::uuid);

-- ----------------------------------------------------------------------------
-- 10) purchase_order_items — itens com snapshot de produto
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS purchase_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  purchase_order_id UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_name TEXT NOT NULL,
  sku TEXT NOT NULL,
  unit_code TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost_cents INTEGER NOT NULL CHECK (unit_cost_cents >= 0),
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0)
);

CREATE INDEX IF NOT EXISTS idx_po_items_order
  ON purchase_order_items(tenant_id, purchase_order_id);

ALTER TABLE purchase_order_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS po_items_tenant_isolation ON purchase_order_items;
CREATE POLICY po_items_tenant_isolation ON purchase_order_items
  USING (tenant_id = current_setting('app.tenant_id', TRUE)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', TRUE)::uuid);

-- ----------------------------------------------------------------------------
-- 11) pg_trgm — habilita fuzzy search em nomes (opcional, mas recomendado)
-- ----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ----------------------------------------------------------------------------
-- 12) Comentários de auditoria
-- ----------------------------------------------------------------------------
COMMENT ON TABLE suppliers IS
  'Fornecedores do tenant. active=false arquiva, mas preserva histórico de compras.';
COMMENT ON TABLE purchase_orders IS
  'Pedidos de compra. Status: DRAFT → SENT → CONFIRMED → RECEIVED | CANCELED.';
COMMENT ON TABLE purchase_order_items IS
  'Itens do pedido de compra com snapshot de nome/sku (defesa contra renomeação).';
