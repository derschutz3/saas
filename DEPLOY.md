# Deploy — Garciat ERP

Arquitetura: monorepo com 2 serviços independentes.

| Serviço  | Onde             | Porta | URL exemplo                  |
| -------- | ---------------- | ----- | ---------------------------- |
| Frontend | Vercel           | 443   | `https://garciat.vercel.app` |
| Backend  | Render           | 10000 | `https://garciat-api.onrender.com` |
| Database | Neon             | 5432  | (connection string interna)  |

O frontend faz proxy das chamadas `/api/*` para o backend via
[next.config.mjs](../apps/erp-web/next.config.mjs) (rewrite) usando
`NEXT_PUBLIC_API_URL`.

---

## 1) Banco de dados (Neon Postgres)

1. Crie uma conta em [console.neon.tech](https://console.neon.tech)
2. Crie um projeto (região sugerida: AWS US East 2 ou South America East)
3. Copie a **Connection string** do painel (formato *pooled*, com `?sslmode=require`)
4. Guarde — você vai usar no passo 3 (Render)

> Por que Neon? Serverless Postgres com branching, scale-to-zero, e o
> backend já está preparado (`api/infra/db.ts` com SSL/keepAlive
> automáticos quando detecta host `.neon.tech`).

---

## 2) Frontend (Vercel)

1. Crie uma conta em [vercel.com](https://vercel.com) (login com GitHub)
2. **Add New Project** → importe o repositório
3. Configurações:
   - **Framework Preset**: Next.js (auto-detectado)
   - **Root Directory**: `apps/erp-web` (clique em "Edit" para alterar)
   - **Build Command**: `npm run build` (default)
   - **Install Command**: `npm install` (default)
4. **Environment Variables** (importantes):
   | Nome                  | Valor                                      |
   | --------------------- | ------------------------------------------ |
   | `NEXT_PUBLIC_API_URL` | `https://garciat-api.onrender.com` (Render) |
5. Deploy

> A Vercel detecta o `vercel.json` na raiz e usa `rootDirectory: "apps/erp-web"`
> automaticamente. O `framework: "nextjs"` garante o build correto.

---

## 3) Backend (Render)

### Opção A: Blueprint (recomendado, 1 clique)

1. Crie uma conta em [render.com](https://render.com) (login com GitHub)
2. **New** → **Blueprint** → aponte para o repositório
3. Render detecta o [render.yaml](../render.yaml) e provisiona automaticamente
4. No painel do serviço criado, defina manualmente:
   - `DATABASE_URL` = connection string do Neon
   - `CORS_ORIGINS` = URL do frontend na Vercel (ex: `https://garciat.vercel.app`)
5. Anote a URL pública do serviço (algo como `https://garciat-api.onrender.com`)
6. Volte na Vercel e atualize `NEXT_PUBLIC_API_URL` com essa URL → redeploy

### Opção B: Manual

1. **New** → **Web Service** → conecte o repositório
2. Configurações:
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `npm run server:start`
   - **Plan**: Free (ou Starter para evitar sleep)
3. **Environment Variables**: copie do `.env.example` preenchendo:
   - `DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`
   - `STORE_BACKEND=postgres`
   - `NEON=true`
   - `CORS_ORIGINS=https://garciat.vercel.app`
   - etc.
4. **Health Check Path**: `/api/health`
5. Create Web Service

> O `server:start` usa `tsx api/server.ts` (zero build step, TS roda direto).
> `tsx` já está nas dependencies do projeto.

---

## 4) Migrações e seed do banco

Após deploy do backend, rode as migrations uma única vez:

```bash
# No seu computador local, com DATABASE_URL apontando para o Neon:
export DATABASE_URL="postgresql://...neon.tech/garciat?sslmode=require"
npm run db:migrate   # aplica 0001..0007
npm run db:seed      # popula tenant demo
npm run db:status    # confirma migrations aplicadas
```

> **Importante**: o seed cria um tenant demo com usuário
> `admin@demo.com` / `admin123`. **Troque a senha antes de ir para produção!**

Para mudar a senha do seed, use `SEED_OWNER_PASSWORD=outra-coisa npm run db:seed`.

---

## 5) Verificação final

1. Abra a URL do frontend na Vercel
2. Faça login com `admin@demo.com` / `admin123`
3. Verifique:
   - Dashboard carrega KPIs
   - Pedidos/Clientes/Estoque funcionam
   - Sidebar mostra todos os módulos

### Troubleshooting

| Sintoma                                  | Causa provável                                  | Solução                                              |
| ---------------------------------------- | ----------------------------------------------- | ---------------------------------------------------- |
| Frontend 500 em todas as rotas           | `NEXT_PUBLIC_API_URL` errado na Vercel          | Verificar env var, redeploy                          |
| `CORS` errors no console do browser      | `CORS_ORIGINS` não inclui a URL da Vercel       | Adicionar URL exata (com `https://`, sem `/` final)  |
| `P1001` / `ECONNREFUSED` no backend      | `DATABASE_URL` errado ou Neon inacessível       | Conferir string no Neon, testar com `db:status`      |
| Login retorna 401                        | `JWT_SECRET` mudou entre deploys                | Definir o mesmo `JWT_SECRET` em todos os ambientes   |
| Erro "Session not found"                 | Banco vazio (seed não rodou)                    | `npm run db:seed`                                    |

---

## Estrutura de arquivos de deploy

```
.
├── vercel.json              # config frontend (Vercel)
├── render.yaml              # config backend (Render)
├── DEPLOY.md                # este arquivo
├── .env.example             # template de env vars
├── apps/erp-web/            # frontend Next.js
│   ├── next.config.mjs      # rewrites /api/* → NEXT_PUBLIC_API_URL
│   └── package.json
└── api/                     # backend Express
    ├── server.ts            # entry point
    └── infra/db.ts          # pool Postgres (Neon-aware)
```
