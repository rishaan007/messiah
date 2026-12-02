# MESSIAH — Production Environment Variables Inventory

> **Security Rule**: Never commit real production credentials, never expose server secrets via `NEXT_PUBLIC_*`, and remember Next.js bakes `NEXT_PUBLIC_*` values at Docker **build time** (rebuild `messiah-web` whenever public URLs change).

---

## 1. Master Production & Staging Variable Matrix

### A. Fastify API & WebSocket Service (`messiah-api` / `apps/server`)

| Variable | Req (Prod) | Secret | Source / Generation | Staging vs Prod | Validation Rule |
|---|---|---|---|---|---|
| `NODE_ENV` | **Required** | No | Render Blueprint (`production`) | Both (`production`) | Must equal `production` to enable strict boot checks, HSTS & secure Origin validation |
| `LOG_LEVEL` | Optional (`info`) | No | Render Blueprint / Env Group | Both (`info`) | Zod enum: `fatal`, `error`, `warn`, `info`, `debug`, `trace` |
| `HOST` | Optional (`0.0.0.0`) | No | Render Blueprint (`0.0.0.0`) | Both | Bind all container interfaces |
| `PORT` | Optional (`3001`) | No | Render Blueprint (`3001`) | Both | Coerced integer port matching Docker `EXPOSE` / proxy |
| `CORS_ORIGIN` | **Required** | No | Exact frontend URL (`https://app.<domain>`) | Distinct per env | Non-empty HTTPS origin; wildcard `*` throws fatal startup error |
| `MESSIAH_ALLOWED_ORIGINS` | **Required** | No | Comma-separated frontend origins (`https://app.<domain>`) | Distinct per env | Non-empty exact origins (`http://`/`https://`); wildcard `*` throws fatal startup error; enforced on HTTP CORS + WebSocket `Origin` header |
| `DATABASE_URL` | **Required** | **Yes** | Render `fromDatabase` (`messiah-postgres` internal `connectionString`) | Distinct DBs | Valid PostgreSQL 16 URI; private VPC only |
| `DATABASE_POOL_MAX` | Optional (`20`) | No | Render Blueprint (`20`) | Higher in Prod | Integer `2..200` |
| `REDIS_URL` | **Required** | **Yes** | Render `fromService` (paid) or Upstash Free `rediss://` URI | Distinct Key Value / Upstash | `redis://` or TLS `rediss://` URI parsed with `parseBullmqRedisConnection` |
| `ENABLE_EMBEDDED_WORKER` | **Env-specific** | No | `"true"` on `$0` free tier; `"false"` when separate `messiah-worker` runs | Free vs Paid | Enables in-process BullMQ worker + periodic outbox sweeper in `messiah-api` |
| `AUTO_MIGRATE_ON_BOOT` | Optional (`false`) | No | `"true"` ONLY on single-instance free tier (lacks `preDeployCommand`); `"false"` on paid multi-replica | Free vs Paid | Runs `pnpm --filter @messiah/db exec prisma migrate deploy` cleanly before Node starts |
| `SUPABASE_URL` | **Required** | No | Supabase Dashboard -> Project Settings -> API | Separate Supabase project preferred | Valid `https://<ref>.supabase.co` URL; powers JWKS asymmetric verification |
| `SUPABASE_JWT_SECRET` | Cond. (HS256) | **Yes** | Supabase Dashboard -> JWT Settings (if using legacy HS256) | Match Supabase project | Optional if Supabase uses asymmetric `ES256` JWKS; required ($\ge 32$ chars) for HS256 |
| `SUPABASE_ANON_KEY` | Optional (Legacy schema field) | Public Key | Leave unset (`apps/web` uses `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`) | Optional | Validated optional string in `ServerEnvSchema` only; not read by runtime code |
| `VAULT_ENCRYPTION_KEY` | **Required** | **Yes** | `openssl rand -hex 32` (64 hex chars) | Separate unique key per env | **Must match `messiah-worker` identically.** Never use dev placeholders (`0123...`) |
| `MESSIAH_METRICS_TOKEN` | **Recommended** | **Yes** | Render `generateValue: true` or `openssl rand -hex 24` | Distinct per env | Enforces `Authorization: Bearer <token>` on `GET /metrics` when set |
| `RATE_LIMIT_MAX_PER_MIN` | Optional (`180`) | No | Render Blueprint (`180`) | Tune to traffic | Integer `10..5000`; Redis-backed distributed limiter with private-CIDR `trustProxy` (`TRUSTED_PROXY_CIDRS`) |
| `VAPID_PUBLIC_KEY` | Optional | No | `npx web-push generate-vapid-keys` | Separate pair if push used | Enables Web Push registration endpoint (`GET /api/v1/notifications/vapid-public-key`) |
| `VAPID_PRIVATE_KEY` | Optional | **Yes** | `npx web-push generate-vapid-keys` | Separate pair if push used | Must pair cleanly with `VAPID_PUBLIC_KEY` |
| `VAPID_SUBJECT` | Optional | No | `mailto:security@<domain>` or `https://app.<domain>` | Set for prod alerts | Default falls back to `mailto:security@messiah.local` if omitted |
| `MCP_ALLOWED_EGRESS_PORTS` | Optional (`443`) | No | Comma-separated ports (e.g. `443,8443`) | Both | Controls allowed HTTPS/SSE egress ports for remote MCP connectors in `@messiah/mcp` |

---

### B. Background Worker (`messiah-worker` / `apps/worker`)

| Variable | Req (Prod) | Secret | Source / Generation | Validation Rule |
|---|---|---|---|---|
| `NODE_ENV` | **Required** | No | Render Blueprint (`production`) | Enables fail-closed startup checks in `worker/src/index.ts` & `vault.ts` |
| `DATABASE_URL` | **Required** | **Yes** | Render `fromDatabase` (`messiah-postgres` internal `connectionString`) | Validated non-empty at production startup |
| `REDIS_URL` | **Required** | **Yes** | Render `fromService` (`messiah-keyvalue` internal `connectionString`) | Validated non-empty; credentials masked in startup log (`maskRedisUrlForLogs`) |
| `VAULT_ENCRYPTION_KEY` | **Required** | **Yes** | Copy **exact same key** from `messiah-api` | Fails closed on startup if missing, `< 32` chars, or matching any dev placeholder |
| `ENCRYPTION_KEY` | Optional alias | **Yes** | Legacy alias only — prefer `VAULT_ENCRYPTION_KEY` | Checked if `VAULT_ENCRYPTION_KEY` omitted |
| `WORKER_CONCURRENCY` | Optional (`5`) | No | Render Blueprint (`5`) | Concurrent BullMQ job slots |
| `MCP_ALLOWED_EGRESS_PORTS` | Optional (`443`) | No | Operator config (`443` default) | Remote MCP port allowlist during worker tool execution |

---

### C. Next.js Web & PWA Frontend (`messiah-web` / `apps/web`)

> **Build-Time Requirement**: Because `@messiah/web` compiles static client chunks inside Docker (`apps/web/Dockerfile`), all four `NEXT_PUBLIC_*` variables MUST be populated BEFORE building (never leave `localhost` values).

| Variable | Req (Prod) | Secret | Source / Origin | Validation Rule |
|---|---|---|---|---|
| `NODE_ENV` | **Required** | No | Render Blueprint (`production`) | Standard Next.js production optimization & secure cookie flags |
| `HOSTNAME` | **Required (`0.0.0.0`)** | No | Dockerfile & Render Blueprint | Ensures standalone `server.js` binds container network interface |
| `PORT` | Optional (`3000`) | No | Render Blueprint (`3000`) | HTTP listen port matching `EXPOSED` port & Render proxy |
| `MESSIAH_NEXT_OUTPUT` | Build-time (`standalone`) | No | Set inside `apps/web/Dockerfile` | Emits `.next/standalone/apps/web/server.js` |
| `NEXT_PUBLIC_API_URL` | **Required** | **No** (Public) | `https://api.<your-domain>` (or Render API URL) | Exact HTTPS API origin without trailing slash |
| `NEXT_PUBLIC_WS_URL` | **Required** | **No** (Public) | `wss://api.<your-domain>/api/v1/realtime` | Secure `wss://` gateway URL matching `messiah-api` |
| `NEXT_PUBLIC_SUPABASE_URL` | **Required** | **No** (Public) | Supabase Project API URL (`https://<ref>.supabase.co`) | Verified non-empty in SSR middleware (`middleware.ts`) & browser client |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | **Required** | **No** (Public) | Supabase Project Publishable / Anon Public Key (`sb_publishable_...` or JWT anon key) | **Do not expose service-role key here** |
| `SITE_URL` / `NEXT_PUBLIC_SITE_URL` / `APP_URL` | Optional (Recommended) | No | Canonical `https://app.<your-domain>` origin | Pins `/auth/callback` redirect host explicitly alongside Render-injected `RENDER_EXTERNAL_URL` |

---

### D. Optional Client, Workstation Bridge, CI Release & Self-Hosted Infrastructure Variables

| Variable | Consumer | Secret | Purpose / Notes |
|---|---|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Self-hosted Docker Compose / Managed DB init | Password is **Secret** | Used when creating Postgres instance in Compose / Render `databases` block |
| `REDIS_PASSWORD` | Self-hosted Docker Compose (`--requirepass`) | **Secret** | Not needed manually on Render Key Value (handled via `fromService` URI) |
| `MESSIAH_WEB_ORIGIN` | `@messiah/desktop` (Tauri 2 Desktop) | No | Overrides desktop web target URL if distributing self-hosted enterprise desktop client |
| `MESSIAH_MOBILE_WEB_URL` | `@messiah/mobile` (Capacitor 8) | No | Points Capacitor shell at `https://app.<your-domain>` during native sync |
| `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | GitHub Actions `.github/workflows/ci-release.yml` | **Secret** | Signs desktop updater manifests/installers cleanly |
| `APPLE_*` / Windows cert secrets | GitHub Actions `.github/workflows/ci-release.yml` | **Secret** | Code-signing and Apple notarization secrets in CI |
| `MESSIAH_VAULT_PASSPHRASE` | `apps/bridge-daemon` (Workstation CLI) | **Secret** | Optional passphrase for encrypted file keystore fallback on headless workstations |
| `MESSIAH_WIN_APPCONTAINER_HELPER` | `apps/bridge-daemon` (Windows workstation) | No | Absolute path to compiled, signed Win32 `messiah-win-appcontainer-helper.exe` |
| `MESSIAH_LINUX_ALLOW_PROXY_ONLY_NET` | `apps/bridge-daemon` (Linux workstation) | No | Opt-in `"true"` enabling Linux `bwrap` HTTP proxy egress mode |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_SIGNED_URL_TTL_SECONDS` | Off-site backup tooling / `.env.production.example` | Storage keys **Secret** | Optional private encrypted bucket config for off-site backup archives; unused inside core v1.0.0 app code |

---

## 2. Frontend Secret Boundary Guarantee

- **Verified by grep across `apps/web`**: Only `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, `NEXT_PUBLIC_SUPABASE_URL`, and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` are accessed in Next.js browser or SSR code.
- **Zero server secrets in `NEXT_PUBLIC_*`**: `VAULT_ENCRYPTION_KEY`, `DATABASE_URL`, `REDIS_URL`, `SUPABASE_JWT_SECRET`, `VAPID_PRIVATE_KEY`, and `MESSIAH_METRICS_TOKEN` never use the `NEXT_PUBLIC_` prefix and are never present in `messiah-web` `render.yaml` environment definitions.
