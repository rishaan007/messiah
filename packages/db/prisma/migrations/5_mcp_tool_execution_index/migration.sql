-- Update Single Active Run Concurrency Index to include AWAITING_APPROVAL
-- Executed in its own migration transaction after 5_mcp_tool_execution commits ALTER TYPE "RunStatus" ADD VALUE 'AWAITING_APPROVAL' (PostgreSQL SQLSTATE 55P04).
DROP INDEX IF EXISTS "idx_generation_runs_single_active_per_thread";
CREATE UNIQUE INDEX "idx_generation_runs_single_active_per_thread" ON "generation_runs" ("thread_id") WHERE status IN ('PENDING', 'STREAMING', 'AWAITING_APPROVAL');
