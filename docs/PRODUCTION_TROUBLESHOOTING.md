# MESSIAH — Production Render Troubleshooting & Incident Runbook

> **Scope**: Diagnosing boot failures, Docker build issues, Prisma/pgvector migration errors, WebSocket/CORS mismatches, Supabase Auth callbacks, BullMQ/Key Value connectivity, and Local Bridge failures on Render (`singapore`).

---

## 1. Server Boot Fails Immediately on Startup (`[FATAL] Production security configuration violation`)

- **Cause**: Fail-closed `validateProductionSecurityConfig()` ([`env.ts`](file:///Users/rishaankumar/Desktop/messiah/apps/server/src/config/env.ts)) blocked insecure production boot.
- **Checks**:
  1. Confirm `VAULT_ENCRYPTION_KEY` is non-empty, $\ge 32$ chars (64-hex recommended), and **not** the dev example value `0123456789abcdef...`.
  2. Confirm `CORS_ORIGIN` and `MESSIAH_ALLOWED_ORIGINS` are explicit `https://` URLs with zero `*` wildcards.
  3. Confirm `SUPABASE_URL` (for JWKS) or `SUPABASE_JWT_SECRET` (for HS256) is configured.

---

## 2. Worker Fails to Boot or Fails Decrypting API Keys (`[FATAL] Worker requires a unique non-placeholder VAULT_ENCRYPTION_KEY`)

- **Causes**:
  - `VAULT_ENCRYPTION_KEY` missing or set to a placeholder on `messiah-worker`.
  - **Key Mismatch**: `messiah-worker` has a *different* `VAULT_ENCRYPTION_KEY` from `messiah-api`.
- **Fix**: Copy the exact identical 64-hex `VAULT_ENCRYPTION_KEY` into BOTH `messiah-api` and `messiah-worker` and redeploy `messiah-worker`.

---

## 3. Frontend Still Calls `http://localhost:3001` or `ws://localhost:3001` in Production

- **Cause**: Next.js replaces `NEXT_PUBLIC_*` identifiers statically at **`next build` time**, not dynamically at container startup. Either `NEXT_PUBLIC_*` was missing during `messiah-web` build or changed without triggering a fresh Docker build.
- **Checks**:
  1. Ensure `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`, `NEXT_PUBLIC_SUPABASE_URL`, and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` exist in Render -> `messiah-web` -> **Environment**.
  2. Verify `apps/web/Dockerfile` contains matching `ARG` and `ENV` lines before `pnpm --filter @messiah/web... build`.
  3. Click **Manual Deploy -> Clear build cache & deploy** on `messiah-web`.

---

## 4. Prisma Pre-Deploy Migration Errors (`CREATE EXTENSION IF NOT EXISTS vector`)

- **Symptom**: `messiah-api` pre-deploy step fails during migration `9_vector_memory_and_workflows` with extension permission errors.
- **Resolution**:
  1. Temporarily whitelist your admin workstation IP in Render -> `messiah-postgres` -> Networking.
  2. Connect via Render's PSQL command and run:
     ```sql
     CREATE EXTENSION IF NOT EXISTS vector;
     SELECT extname, extversion FROM pg_extension WHERE extname = 'vector';
     ```
  3. Remove your IP from `ipAllowList` cleanly (`ipAllowList: []`) and re-run deploy. **Never** edit applied migration SQL history or execute `prisma migrate reset`.

---

## 5. `pg_restore` Errors with `unrecognized configuration parameter "transaction_timeout"`

- **Cause**: Dump created using PostgreSQL 17/18 client binaries (`pg_dump` v18 emits `SET transaction_timeout = 0;`) and restored into PostgreSQL 16 (`pgvector/pgvector:pg16` or Render `postgresMajorVersion: "16"`).
- **Fix**: Install/run **PostgreSQL 16** client binaries (`pg_dump` 16.x / `pg_restore` 16.x or Docker `pgvector/pgvector:pg16` container) matching the server version.

---

## 6. WebSocket Connections Close Immediately with Code `4403` (`Forbidden Origin`)

- **Cause**: Production `/api/v1/realtime` enforces exact `Origin` matching against `MESSIAH_ALLOWED_ORIGINS` (or `CORS_ORIGIN`).
- **Checks**:
  1. Ensure browser loads `https://app.<your-domain>` and `MESSIAH_ALLOWED_ORIGINS` matches `https://app.<your-domain>` **without trailing slash**.
  2. Ensure `NEXT_PUBLIC_WS_URL` uses **`wss://`** (never `ws://` from HTTPS pages—browsers block mixed content).
  3. Check Render `messiah-api` is configured on TLS custom domain (`api.<your-domain>`).

---

## 7. Supabase Email Confirmation or OAuth Redirects Back to `0.0.0.0:3000` or `/login?error=invalid_auth_code`

- **Checks**:
  1. Verify Supabase Dashboard -> **URL Configuration -> Site URL** matches `https://app.<your-domain>` and **Redirect URLs** includes `https://app.<your-domain>/auth/callback`.
  2. Ensure `apps/web/app/auth/callback/route.ts` uses `resolveSafeCallbackOrigin(request)` behind Render's TLS proxy so trusted `x-forwarded-host` / `x-forwarded-proto` headers or `SITE_URL` / `RENDER_EXTERNAL_URL` produce an explicit `https://` origin while spoofed `x-forwarded-host` values are ignored.
  3. If emails fail or stall under load, configure verified Custom SMTP in Supabase Authentication settings.

---

## 8. `401 INVALID_TOKEN` on Authenticated API Calls Against Supabase `ES256` Projects

- **Cause**: Supabase project migrated/created with asymmetric `ES256` signing keys while backend is misconfigured with wrong `SUPABASE_JWT_SECRET` or missing `SUPABASE_URL`.
- **Checks**:
  1. Verify `SUPABASE_URL` on `messiah-api` equals `https://<your-ref>.supabase.co` cleanly so JWKS verification at `${SUPABASE_URL}/auth/v1/.well-known/jwks.json` succeeds.
  2. Confirm `apps/server/src/plugins/auth.ts` dispatches `ES256`/`RS256` tokens to `remoteJwks` automatically rather than rejecting them against `SUPABASE_JWT_SECRET`.

---

## 9. BullMQ Jobs Stalled, Missing, or Failing TLS on Redis / Key Value

- **Symptoms**: Chat/swarm/workflow jobs queued in Outbox stay `PENDING` or fail TLS handshake.
- **Checks**:
  1. Verify `messiah-keyvalue` uses a **paid tier** (`256mb`+) in `singapore` with `maxmemoryPolicy: noeviction`. Never use `allkeys-lru` on BullMQ.
  2. Verify `messiah-worker` is **Running** in Render Dashboard (`worker` service type) and shares internal `REDIS_URL`.
  3. For external `rediss://` TLS endpoints, verify `@messiah/shared`'s `parseBullmqRedisConnection()` builds `{ tls: {} }`.
  4. Verify `ENABLE_EMBEDDED_WORKER=false` on `messiah-api` if scaling API replicas horizontally.

---

## 10. Rate Limit Triggering Falsely Across All Users (`HTTP 429`)

- **Cause**: Missing private-proxy CIDR `trustProxy` configuration on Fastify behind Render's TLS edge proxy causing all users to share one load-balancer IP.
- **Verify**: Confirm `trustProxy: opts.env.NODE_ENV === "production" ? TRUSTED_PROXY_CIDRS : false` (allowing only loopback, RFC1918 private subnets, and `100.64.0.0/10` proxy peers so untrusted public clients cannot spoof `X-Forwarded-For`) is present in [`apps/server/src/app.ts`](file:///Users/rishaankumar/Desktop/messiah/apps/server/src/app.ts), and adjust `RATE_LIMIT_MAX_PER_MIN` if legitimate traffic bursts exceed `180/min`.
