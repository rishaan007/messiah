# MESSIAH v1.0.0 — Render Staging & Production Cutover Checklist

> **Objective**: Verify every prerequisite cleanly before enabling external user traffic on Render (`singapore`). Never skip failing gates or reuse staging secrets in production.

---

## 1. Pre-Deployment Preparation Checklist

- [ ] **Git Clean & Immutable Release Tag**: `main` branch contains verified Phase 7 commit + `render.yaml` + hardened Dockerfiles.
- [ ] **Cryptographic Secrets Generated (Separate for Staging vs Production)**:
  - [ ] `VAULT_ENCRYPTION_KEY` generated via `openssl rand -hex 32` and backed up in secure offline KMS / password manager (identical value pasted into BOTH `messiah-api` and `messiah-worker`).
  - [ ] Optional VAPID keys generated via `npx web-push generate-vapid-keys` (or leave all three `VAPID_*` vars unset until push notifications are enabled).
- [ ] **Supabase Project Ready**:
  - [ ] Dedicated production Supabase Auth project created.
  - [ ] Custom SMTP configured (SPF, DKIM, DMARC verified) so email verification & password resets are not throttled.
  - [ ] Confirm email enabled; Site URL set to `https://app.<your-domain>`; Redirect URLs include `https://app.<your-domain>/auth/callback` and `https://app.<your-domain>/reset-password`.
  - [ ] `SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` copied; `SUPABASE_JWT_SECRET` noted if project signs with HS256.
- [ ] **DNS & Domain Names Decided**:
  - [ ] Web origin: `https://app.<your-domain>`
  - [ ] API + WS origin: `https://api.<your-domain>` (`wss://api.<your-domain>/api/v1/realtime`)

---

## 2. Render Blueprint Provisioning (`render.yaml`)

- [ ] **Region Check**: Confirm `messiah-postgres`, `messiah-keyvalue`, `messiah-api`, `messiah-web`, and `messiah-worker` are all created in **`singapore`** (region cannot be altered after creation).
- [ ] **Datastore Access Restriction**: Verify `ipAllowList: []` on BOTH `messiah-postgres` and `messiah-keyvalue` (no public internet endpoints).
- [ ] **Key Value Eviction Policy**: Confirm `messiah-keyvalue` is a paid instance (`256mb` or larger) with `maxmemoryPolicy: noeviction`.
- [ ] **Blueprint Secrets Prompt**: Enter `VAULT_ENCRYPTION_KEY`, Supabase settings, `CORS_ORIGIN`, `MESSIAH_ALLOWED_ORIGINS`, `NEXT_PUBLIC_API_URL`, and `NEXT_PUBLIC_WS_URL` cleanly (`https://` / `wss://`, zero `localhost`, zero wildcard `*`).

---

## 3. Database Extension & Migration Verification

- [ ] **Pre-Deploy Migration Run**: Inspect `messiah-api` pre-deploy build/deploy logs confirming `pnpm --filter @messiah/db exec prisma migrate deploy` completed all 12 migrations (`0_init` .. `10_notifications_push_and_sessions`, including `5_mcp_tool_execution_index`) cleanly.
- [ ] **Confirm `pgvector` Extension & HNSW Indexes**: Using Render's database shell / temporary allowlisted `psql` session (remove CIDR right after!):
  ```sql
  SELECT extname, extversion FROM pg_extension WHERE extname = 'vector';
  SELECT indexname FROM pg_indexes WHERE tablename = 'memory_embeddings';
  ```
  Verify `vector` is installed and `idx_memory_embeddings_hnsw_1536` + `idx_memory_embeddings_hnsw_768` + `idx_memories_lexical_tsv` are present.
- [ ] **Confirm Migration Status**: Verify inside `messiah-api` container or via database shell that `prisma migrate status` shows zero pending or failed migrations.

---

## 4. Custom Domains, Rebuild & Post-Deploy Health Verification

- [ ] **Attach Custom Domains** in Render Dashboard (`app.<your-domain>` on `messiah-web`, `api.<your-domain>` on `messiah-api`) and confirm TLS certificates reach **Issued**.
- [ ] **Rebuild `messiah-web`** if `NEXT_PUBLIC_API_URL` or `NEXT_PUBLIC_WS_URL` changed after DNS verification so Next.js client bundles embed the exact live URLs.
- [ ] **Endpoint Verification**:
  - [ ] `GET https://api.<your-domain>/health/live` -> HTTP `200` `{ status: "alive", version: "1.0.0" }`.
  - [ ] `GET https://api.<your-domain>/health/ready` -> HTTP `200` with `database.status: "healthy"` and `redis.status: "healthy"`.
  - [ ] `GET https://api.<your-domain>/metrics` without header -> HTTP `401 Unauthorized`; with `Authorization: Bearer $MESSIAH_METRICS_TOKEN` -> HTTP `200` showing `messiah_db_up 1`, `messiah_pgvector_enabled 1`, `messiah_redis_up 1`.
  - [ ] `GET https://app.<your-domain>/api/health` -> HTTP `200` `{ status: "ok", service: "messiah-web" }`.
  - [ ] `GET https://app.<your-domain>/manifest.webmanifest` & `/sw.js` -> HTTP `200` (no redirect to `/login`).
- [ ] **Worker Health Logs**: Inspect `messiah-worker` logs confirming:
  - Redis connected (credentials masked in log).
  - `[ChatGenerationWorker] Started BullMQ worker for 'messiah-chat-generation'`.
  - Outbox dispatcher (`5000ms`) and Workflow cron scheduler (`15000ms`) running with zero uncaught errors.

---

## 5. End-to-End Staging Verification Plan (15 Required Live Flows)

Execute EVERY check against the live deployed **staging** environment using real credentials and real paired devices (do **not** mark passing from local mocked tests):

1. **Registration & Authentication**: Sign up fresh user on `/signup`, receive confirmation email via custom SMTP, click verification link -> lands cleanly on `https://app.<staging-domain>/` -> sign in on `/login`, reload `/`, inspect auto-created default workspace.
2. **Provider Connection Vault**: Add a real OpenAI/Anthropic/Gemini key in `/settings/integrations`, click **Test**, confirm live zero-token `models.list` verification passes and DB stores encrypted ciphertext only.
3. **Standard Universal Chat**: Open `/chat`, send prompt streaming tokens live via `wss://api.<staging-domain>/api/v1/realtime`, reload page and verify durable persisted transcript.
4. **Agent Creation**: Create specialized agent in `/agents`, test non-mutating prompt preview, and verify immutable version snapshot created.
5. **Multi-Agent Swarm Execution**: Launch a multi-agent swarm from `/swarms` (or Chat Swarm mode), observe WebSocket updates + 3D Agent Constellation / 2D fallback, confirm synthesized artifact & deliverables.
6. **Memory Save & Retrieval**: Save Workspace and Personal memories on `/memory` (or via chat **Remember**), confirm secret-rejection guard (`422`), run semantic vector retrieval query verifying `pgvector` HNSW match scores and prompt injection into new chat.
7. **Manual Workflow Execution**: Create and publish a DAG workflow in `/workflows`, trigger manually, watch live node progress at `/workflows/runs/[runId]`, verify completion.
8. **Scheduled Workflow Behavior**: Configure an interval cron workflow (`schedule_trigger`), wait cleanly across the scheduled minute boundary, verify `messiah-worker` cron sweeper triggers an automated run once (`misfirePolicy` honored).
9. **MCP Tool Execution & Human Approval**: Connect an external HTTPS Streamable MCP endpoint in `/settings/mcp`, invoke a mutating tool in chat/workflow, verify `/approvals` shows the request, approve once -> confirm execution completes while duplicate click returns conflict/already decided.
10. **Local Agent Bridge Pairing & Status**: On a real workstation (`macOS ARM64`), run `messiah-bridge pair --server https://api.<staging-domain>` and `messiah-bridge start --server wss://api.<staging-domain>/api/v1/devices/connect`; approve pairing in `/settings/devices` and confirm live Online heartbeat.
11. **Bridge Task Approval & Execution**: Configure allowed project root + capability in `/settings/devices/[deviceId]/capabilities`, trigger workstation task from web UI or phone browser, approve on `/approvals`, confirm live output logs stream cleanly and `PathGuard` blocks out-of-root path attempts.
12. **WebSocket Reconnect & State Recovery**: During an active chat/swarm/workflow stream, toggle device network offline for 5s and reconnect; verify ticket renewal, `*.snapshot` state catch-up, and preserved chat draft in offline storage.
13. **Cross-Device Notifications**: Enable notifications in `/settings/notifications` (VAPID Web Push if configured + notification drawer), trigger an approval or workflow completion, verify secret-scrubbed preview, deep-link routing, unread counter decrement, and read sync.
14. **Mobile PWA Installation**: Open `https://app.<staging-domain>` on iPhone Safari ("Add to Home Screen") and Android Chrome ("Install App"); launch standalone home-screen icon, verify `MobileBottomNav`, safe-area padding, and `/offline.html` fallback on airplane mode while confirming `/api/*` data never appears in Cache Storage.
15. **Logout & Session Expiration**: Sign out from header -> verify restricted routes redirect to `/login`, direct API call with revoked/expired JWT returns `401`, and WebSocket `workspace.subscribe` closes/rejects unauthorized tokens cleanly.

---

## 6. Off-Site Backup & Restore Drill Verification

- [ ] Enable Render automated PostgreSQL snapshots.
- [ ] Run PostgreSQL 16 backup test cleanly (`backup-postgres.sh`), encrypt artifact, upload to private off-site object storage, and verify quarterly restore into an isolated scratch DB (`restore-postgres.sh`) checking `vector`, HNSW indexes, `memories`, and `workflow_definitions`.
