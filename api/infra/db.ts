import pg from 'pg'
import type { Pool, PoolConfig } from 'pg'

let pool: Pool | null = null

/**
 * Detecta se a URL do Postgres exige SSL (Neon, Supabase, RDS, etc).
 *
 * Critérios (em ordem):
 *  1. Flag explícita PGSSLMODE=require (ou NEON_SSL=true)
 *  2. Host contém '.neon.tech' (Neon serverless)
 *  3. sslmode=require presente na query string
 */
const requiresSsl = (): boolean => {
  const explicit = (process.env.PGSSLMODE ?? '').toLowerCase()
  if (explicit === 'require' || explicit === 'verify-full' || explicit === 'verify-ca') return true
  if ((process.env.NEON_SSL ?? '').toLowerCase() === 'true') return true
  if ((process.env.NEON ?? '').toLowerCase() === 'true') return true

  const url = process.env.DATABASE_URL ?? ''
  if (url.includes('.neon.tech')) return true
  if (/[?&]sslmode=require/i.test(url)) return true
  return false
}

/**
 * Constrói a config do pool de conexões.
 *
 * Otimizações para serverless (Neon):
 *  - `keepAlive: true` evita que conexões idle sejam mortas pelo proxy
 *    intermediário do Neon (encerra conexões ociosas após ~5min)
 *  - `application_name` aparece no painel do Neon para debug de conexões
 *  - `max` conservador (Neon recomenda <= 10 por app; em dev usamos 8)
 *  - SSL obrigatório quando o provider exigir (Neon, Supabase, RDS, etc)
 */
const buildPoolConfig = (): PoolConfig => {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL não configurada')

  const config: PoolConfig = {
    connectionString: url,
    max: Math.max(2, Math.min(10, Number(process.env.PG_POOL_MAX ?? 8))),
    idleTimeoutMillis: Math.max(1000, Number(process.env.PG_IDLE_TIMEOUT_MS ?? 10_000)),
    connectionTimeoutMillis: Math.max(2000, Number(process.env.PG_CONN_TIMEOUT_MS ?? 10_000)),
    // IMPORTANTE: Neon (e outros serverless Postgres) matam conexões ociosas
    // via proxy. O keepAlive TCP mantém a conexão viva do lado do banco.
    keepAlive: true,
    // Aparece no painel do Neon para debug de "quem está conectado"
    application_name: process.env.PG_APP_NAME ?? 'garciat-api',
  }

  if (requiresSsl()) {
    // Neon: sslmode=require é suficiente. verify-full exige CA custom
    // (não necessário para Neon porque usa certificados válidos).
    config.ssl = {
      rejectUnauthorized: process.env.PGSSLMODE === 'verify-full',
    }
  }

  return config
}

export const getPool = (): Pool | null => {
  const url = process.env.DATABASE_URL
  if (!url) return null

  if (!pool) {
    pool = new pg.Pool(buildPoolConfig())
  }

  return pool
}

export const closePool = async (): Promise<void> => {
  if (!pool) return
  const p = pool
  pool = null
  await p.end()
}
