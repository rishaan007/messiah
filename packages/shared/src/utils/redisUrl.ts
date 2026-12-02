export interface BullmqRedisConnectionOptions {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db?: number;
  tls?: Record<string, never>;
  maxRetriesPerRequest: null;
}

/**
 * Parses a standard `redis://` or TLS `rediss://` URL into BullMQ connection options,
 * preserving decoded ACL username/password credentials and enabling TLS for `rediss://`.
 */
export function parseBullmqRedisConnection(redisUrl: string): BullmqRedisConnectionOptions {
  const parsedUrl = new URL(redisUrl);
  const dbPath = parsedUrl.pathname.replace(/^\//, "").trim();
  const parsedDb = dbPath ? Number(dbPath) : undefined;

  return {
    host: parsedUrl.hostname,
    port: Number(parsedUrl.port) || 6379,
    username: parsedUrl.username ? decodeURIComponent(parsedUrl.username) : undefined,
    password: parsedUrl.password ? decodeURIComponent(parsedUrl.password) : undefined,
    ...(parsedDb !== undefined && Number.isInteger(parsedDb) && parsedDb >= 0 ? { db: parsedDb } : {}),
    ...(parsedUrl.protocol === "rediss:" ? { tls: {} } : {}),
    maxRetriesPerRequest: null,
  };
}

/**
 * Masks embedded credentials in Redis URLs before emitting startup/diagnostic logs.
 */
export function maskRedisUrlForLogs(redisUrl: string): string {
  try {
    const parsed = new URL(redisUrl);
    if (parsed.password) {
      parsed.password = "REDACTED";
    }
    return parsed.toString();
  } catch {
    return "redis://[invalid-or-redacted]";
  }
}
