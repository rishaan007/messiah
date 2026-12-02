# MESSIAH — Production Render Deployment Guide (Singapore)

> **Product:** MESSIAH v1.0.0 (`One intelligence layer. Every agent. Every device.`)
> **Target Region:** `singapore`
> **Free-Tier Blueprint ($0/mo Default):** [`render.yaml`](file:///Users/rishaankumar/Desktop/messiah/render.yaml)
> **Paid HA Upgrade Blueprint:** [`render.paid.yaml`](file:///Users/rishaankumar/Desktop/messiah/docs/render.paid.yaml)

---

## 1. Production Architecture on Render ($0 Free Tier vs Paid HA)

The root [`render.yaml`](file:///Users/rishaankumar/Desktop/messiah/render.yaml) provisions **$0/month Free-Tier compute** (`plan: free`) backed by permanent free external datastores so users can start immediately without paid subscriptions:

- **`messiah-api` (`plan: free`, `singapore`)**: Runs Fastify 5 REST/WS + embedded BullMQ worker (`ENABLE_EMBEDDED_WORKER=true`), periodic transactional outbox sweeper (`5000ms`), and Workflow cron sweeper (`15000ms`). Uses `AUTO_MIGRATE_ON_BOOT=true` because Render Free web services do not support `preDeployCommand`.
- **`messiah-web` (`plan: free`, `singapore`)**: Runs Next.js 16 standalone SSR + installable PWA.
- **External Free Datastores**:
  - **Supabase Free (Auth + PostgreSQL 16 + `pgvector`)**: Avoids Render Free PostgreSQL's 30-day database deletion. **Critical:** use Supabase's **IPv4 Session Pooler** URI (`aws-0-<region>.pooler.supabase.com:5432`, `?sslmode=require&connection_limit=5`) because direct `db.<ref>.supabase.co` resolves IPv6-only on free Supabase projects.
  - **Upstash Free Redis (`rediss://`)**: TLS connection parsed via `parseBullmqRedisConnection()`.
- **Free Tier Trade-Offs**: Render free web services spin down after 15 minutes of inactivity (~30–60s cold wake), and Upstash Free enforces a 500K commands/month limit. Upgrade to [`render.paid.yaml`](file:///Users/rishaankumar/Desktop/messiah/docs/render.paid.yaml) for zero-cold-start instances, private Render VPC datastores, `preDeployCommand`, and a dedicated `messiah-worker`.

### Deployed Services (`render.yaml` Free Default & `docs/render.paid.yaml` Paid Upgrade)

| Render Resource | Free Blueprint (`render.yaml`, $0/mo) | Paid Upgrade (`docs/render.paid.yaml`) |
|---|---|---|
| PostgreSQL 16 + `pgvector` | External **Supabase Free** IPv4 Session Pooler (`:5432`) | Managed `messiah-postgres` (`basic-1gb`, `ipAllowList: []`) |
| Redis / Key Value | External **Upstash Free** (`rediss://`) | Managed `messiah-keyvalue` (`256mb`, `noeviction`, `ipAllowList: []`) |
| `messiah-api` | `plan: free`, `ENABLE_EMBEDDED_WORKER=true`, `AUTO_MIGRATE_ON_BOOT=true`, `/health/ready` | `plan: starter`, `ENABLE_EMBEDDED_WORKER=false`, `preDeployCommand` |
| `messiah-web` | `plan: free`, `/api/health` | `plan: starter`, `/api/health` |
| `messiah-worker` | Embedded inside `messiah-api` (no paid worker) | Private `worker` (`plan: starter`) |

---

## 2. Dockerfile Audit & Monorepo Build Context Requirements

Every Dockerfile in this monorepo requires **`dockerContext: .` (repository root)** because pnpm workspace resolution reads root `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `turbo.json`, and internal workspace packages:

1. **`apps/server/Dockerfile`**:
   - Uses `FROM base AS runner` (preserving Node 24 + `corepack` `pnpm@12.21.0`) so Render's `preDeployCommand` (`pnpm --filter @messiah/db exec prisma migrate deploy`) has both `pnpm` and `@messiah/db`'s `prisma` CLI + migrations available inside the built container.
   - Copies `@messiah/bridge-daemon/package.json` alongside workspace packages because `deviceConnectionGateway.ts` imports `LogRedactor`.
   - Runs as non-root `messiah` user; exposes `3001`; health probe honors `${PORT:-3001}`.
2. **`apps/worker/Dockerfile`**:
   - Installs frozen dependencies filtered for `@messiah/worker...`, generates Prisma Client (`prisma generate`), builds ESM bundle (`dist/index.js`), and boots with non-root `messiah` user.
   - Startup performs fail-closed validation on `DATABASE_URL`, `REDIS_URL`, and `VAULT_ENCRYPTION_KEY` in production while masking Redis credentials from logs (`maskRedisUrlForLogs`).
3. **`apps/web/Dockerfile`**:
   - Declares `ARG` + `ENV` for `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, `NEXT_PUBLIC_SUPABASE_URL`, and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` before `pnpm --filter @messiah/web... build` so Render's Docker BuildKit injects public URLs cleanly into static/client Next.js 16 bundles.
   - Sets `ENV MESSIAH_NEXT_OUTPUT=standalone` and `ENV HOSTNAME=0.0.0.0` so `node apps/web/server.js` listens across container interfaces cleanly.
4. **`.dockerignore` Hygiene**:
   - Excludes `.git`, `.env`, `**/.env`, `.env.*`, `**/.env.*` (preserving `*.example` templates), `node_modules`, `.next`, `dist`, `apps/desktop/src-tauri/target`, `backups`, and `*.dump` from image contexts.

---

## 3. Database Migrations & `pgvector` Setup

1. **Migration Policy**:
   - All schema evolution uses tracked migrations inside `packages/db/prisma/migrations/` (`0_init` through `10_notifications_push_and_sessions`, `12` migrations total including `5_mcp_tool_execution_index`).
   - **NEVER** run `prisma db push` or reset (`prisma migrate reset`) against staging or production.
   - **Paid / Multi-Replica Rule (`docs/render.paid.yaml`)**: **NEVER** embed `prisma migrate deploy` inside `messiah-web`, `messiah-worker`, or multi-replica `messiah-api` startup commands (`AUTO_MIGRATE_ON_BOOT` remains unset/`false`); Render's `preDeployCommand` executes `pnpm --filter @messiah/db exec prisma migrate deploy` once prior to rollout.
   - **Single-Instance Free Tier (`render.yaml`)**: Render Free compute disallows `preDeployCommand`, so [`apps/server/Dockerfile`](file:///Users/rishaankumar/Desktop/messiah/apps/server/Dockerfile) runs `pnpm --filter @messiah/db exec prisma migrate deploy` before booting `server.js` strictly when `AUTO_MIGRATE_ON_BOOT=true` on the single free `messiah-api` container.
2. **Enabling `pgvector` on Render PostgreSQL 16**:
   - Migration `9_vector_memory_and_workflows/migration.sql` executes `CREATE EXTENSION IF NOT EXISTS vector;` and creates GIN lexical + dimension-partitioned HNSW cosine indexes (`idx_memory_embeddings_hnsw_1536`, `idx_memory_embeddings_hnsw_768`).
   - Render PostgreSQL 16 natively includes `pgvector`. If initial `preDeployCommand` reports insufficient privilege on `CREATE EXTENSION`, connect once with Render's admin PSQL URL (temporarily adding your admin CIDR IP in Render Dashboard -> Postgres -> Networking, or from Render Shell) and execute:
     ```sql
     CREATE EXTENSION IF NOT EXISTS vector;
     SELECT extname, extversion FROM pg_extension WHERE extname = 'vector';
     ```
     Remove your temporary admin CIDR immediately after confirming `vector` is installed so `ipAllowList` remains empty (`[]`).

---

## 4. Supabase Auth Dashboard Configuration

Configure the existing Supabase Auth project (`Authentication -> URL Configuration` and `Sign In / Providers`) for your production web domain (e.g., `https://app.<your-domain>`):

1. **Site URL**: `https://app.<your-domain>` (no trailing slash or localhost fallback).
2. **Additional Redirect URLs**:
   - `https://app.<your-domain>/auth/callback`
   - `https://app.<your-domain>/reset-password`
   - `https://app.<your-domain>/**` (optional wildcard for deep post-login `?redirect=` paths)
   - Staging domain (if separate Supabase project or shared): `https://staging.<your-domain>/auth/callback`
3. **Callback & Proxy Handling**:
   - Web callbacks hit `/auth/callback` ([`route.ts`](file:///Users/rishaankumar/Desktop/messiah/apps/web/app/auth/callback/route.ts)), which exchanges the PKCE auth code cleanly while resolving a validated HTTPS origin via `resolveSafeCallbackOrigin()` (`SITE_URL` / `NEXT_PUBLIC_SITE_URL` / `APP_URL` / `RENDER_EXTERNAL_URL` or matching `x-forwarded-host`) and enforcing relative-path open-redirect checks.
   - [`apps/web/proxy.ts`](file:///Users/rishaankumar/Desktop/messiah/apps/web/proxy.ts) validates sessions server-side via `supabase.auth.getUser()` rather than trusting unverified cookie claims.
4. **Email Verification & Password Reset**:
   - Keep **Confirm email** enabled in Supabase `Providers -> Email`.
   - Ensure reset email links target `https://app.<your-domain>/auth/callback?next=/reset-password` (or direct `/reset-password` depending on Supabase email template).
5. **Custom SMTP (Required for Production)**:
   - Supabase's built-in emailer is strictly rate-limited (typically 2–4 emails/hour). Configure **Project Settings -> Authentication -> SMTP Settings** with Resend, Postmark, SendGrid, or AWS SES (custom verified sender domain with SPF/DKIM/DMARC).
6. **JWT Verification (`HS256` vs `ES256` JWKS)**:
   - Newer Supabase projects sign tokens with **asymmetric ECC (`ES256`)** keys discoverable at `${SUPABASE_URL}/auth/v1/.well-known/jwks.json`; legacy projects use symmetric **`HS256`** (`SUPABASE_JWT_SECRET`).
   - `apps/server/src/plugins/auth.ts` checks the token JOSE `alg` header automatically: `HS*` tokens verify with `SUPABASE_JWT_SECRET`, and asymmetric tokens (`ES256`/`RS256`) verify with `SUPABASE_URL` JWKS. Configure `SUPABASE_URL` on `messiah-api` always, and add `SUPABASE_JWT_SECRET` if your Supabase project uses HS256 signing.

---

## 5. Custom Domains, TLS & DNS Routing

| Surface | DNS Record (Provider) | Target / Origin | Notes |
|---|---|---|---|
| **Web App + PWA** | `CNAME` `app.<your-domain>` | `<messiah-web>.onrender.com` | Serve strictly over HTTPS; auto-provisioned Let's Encrypt TLS by Render |
| **API + WebSockets + Bridge WSS** | `CNAME` `api.<your-domain>` | `<messiah-api>.onrender.com` | Handles both `https://api.<your-domain>` and `wss://api.<your-domain>/api/v1/realtime` & `/api/v1/devices/connect` |

- **Exact Production Wiring**:
  - On `messiah-web`: set `NEXT_PUBLIC_API_URL=https://api.<your-domain>` and `NEXT_PUBLIC_WS_URL=wss://api.<your-domain>/api/v1/realtime` (trigger a manual cache-clear rebuild on `messiah-web` after domain DNS verifies so Next.js bakes live TLS origins!).
  - On `messiah-api`: set `CORS_ORIGIN=https://app.<your-domain>` and `MESSIAH_ALLOWED_ORIGINS=https://app.<your-domain>` (comma-separate additional trusted desktop/staging web origins if needed; wildcards `*` are blocked fail-closed).
- **Local Agent Bridge Outbound Connectivity**:
  - Paired workstations run `messiah-bridge start --server wss://api.<your-domain>/api/v1/devices/connect` cleanly outbound over TLS 1.3 port `443`. No inbound firewall ports are opened on user machines.

---

## 6. Deployment Rollout, Rollback & Disaster Recovery

1. **Initial Blueprint Rollout**:
   - Connect GitHub repository in Render -> **New -> Blueprint** -> select `render.yaml`.
   - Supply all `sync: false` secrets securely in the Blueprint wizard—ensuring **`VAULT_ENCRYPTION_KEY` is byte-for-byte identical on `messiah-api` and `messiah-worker`** (generate with `openssl rand -hex 32` and store offline in encrypted secrets management).
2. **Rollback Strategy**:
   - Application rollback: trigger **Rollback** to the prior immutable Docker image build in Render Dashboard (`messiah-api`, `messiah-web`, `messiah-worker`). Avoid backwards schema changes (`DROP COLUMN`, destructive `ALTER`) in forward migrations so the previous application binary remains compatible during rollback.
   - Database recovery: Render automated PITR/daily snapshots plus scheduled off-site encrypted exports via [`backup-postgres.sh`](file:///Users/rishaankumar/Desktop/messiah/infrastructure/scripts/backup-postgres.sh) and [`restore-postgres.sh`](file:///Users/rishaankumar/Desktop/messiah/infrastructure/scripts/restore-postgres.sh) using PostgreSQL 16 client binaries matching `postgresMajorVersion: "16"`. Remember to **encrypt** `.dump` files (e.g., `age` or KMS-SSE encrypted private S3/GCS bucket) before off-site upload because backups include `encrypted_credentials`, `audit_logs`, `memories`, and workflow definitions.
