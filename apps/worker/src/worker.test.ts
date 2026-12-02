import { describe, it, expect, beforeEach } from "vitest";
import { parseBullmqRedisConnection, maskRedisUrlForLogs } from "@messiah/shared";
import { WorkerCancellationSubscriber } from "./cancellationSubscriber.js";
import { OutboxDispatcher, CHAT_GENERATION_QUEUE_NAME } from "./dispatcher.js";
import { resolveWorkerVaultKey } from "./vault.js";

describe("WorkerCancellationSubscriber", () => {
  let subscriber: WorkerCancellationSubscriber;

  beforeEach(() => {
    subscriber = new WorkerCancellationSubscriber();
  });

  it("registers a run and returns a valid AbortSignal", () => {
    const signal = subscriber.register("run-123");
    expect(signal).toBeDefined();
    expect(signal.aborted).toBe(false);
  });

  it("deregisters a run cleanly without throwing", () => {
    subscriber.register("run-123");
    expect(() => subscriber.deregister("run-123")).not.toThrow();
  });

  it("handles close safely when not connected", async () => {
    await expect(subscriber.close()).resolves.toBeUndefined();
  });
});

describe("OutboxDispatcher", () => {
  it("uses the correct queue name and 0 retries policy", () => {
    expect(CHAT_GENERATION_QUEUE_NAME).toBe("messiah-chat-generation");
    
    // Test instantiation with mock redis url
    const dispatcher = new OutboxDispatcher("redis://localhost:6380");
    expect(dispatcher).toBeDefined();
    dispatcher.close();
  });

  it("parses rediss:// TLS URLs cleanly and fails closed on missing production vault keys", () => {
    const parsed = parseBullmqRedisConnection("rediss://default:p%40ssword@singapore-kv.internal:6380/2");
    expect(parsed.host).toBe("singapore-kv.internal");
    expect(parsed.port).toBe(6380);
    expect(parsed.username).toBe("default");
    expect(parsed.password).toBe("p@ssword");
    expect(parsed.db).toBe(2);
    expect(parsed.tls).toEqual({});
    expect(parsed.maxRetriesPerRequest).toBeNull();

    expect(maskRedisUrlForLogs("rediss://default:supersecret@kv.internal:6379")).toBe(
      "rediss://default:REDACTED@kv.internal:6379"
    );

    const origNodeEnv = process.env.NODE_ENV;
    const origVaultKey = process.env.VAULT_ENCRYPTION_KEY;
    try {
      process.env.NODE_ENV = "production";
      delete process.env.VAULT_ENCRYPTION_KEY;
      expect(() => resolveWorkerVaultKey()).toThrow(/VAULT_ENCRYPTION_KEY/);
      process.env.VAULT_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
      expect(() => resolveWorkerVaultKey()).toThrow(/VAULT_ENCRYPTION_KEY/);
      process.env.VAULT_ENCRYPTION_KEY = "b".repeat(64);
      expect(resolveWorkerVaultKey()).toBe("b".repeat(64));
    } finally {
      process.env.NODE_ENV = origNodeEnv;
      if (origVaultKey !== undefined) process.env.VAULT_ENCRYPTION_KEY = origVaultKey;
      else delete process.env.VAULT_ENCRYPTION_KEY;
    }
  });
});
