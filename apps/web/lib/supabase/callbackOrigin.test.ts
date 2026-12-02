import { describe, it, expect } from "vitest";
import { resolveSafeCallbackOrigin } from "./callbackOrigin";

describe("resolveSafeCallbackOrigin", () => {
  it("blocks spoofed mismatched X-Forwarded-Host headers", () => {
    const headers = new Headers({
      host: "app.messiah.dev",
      "x-forwarded-host": "evil.attacker.example",
      "x-forwarded-proto": "http",
    });

    const origin = resolveSafeCallbackOrigin(
      { url: "http://0.0.0.0:3000/auth/callback?code=abc", headers },
      { NODE_ENV: "production" }
    );
    expect(origin).toBe("https://app.messiah.dev");
  });

  it("enforces explicit SITE_URL allowlist when configured and rejects unlisted hosts", () => {
    const headers = new Headers({
      host: "spoofed.example",
      "x-forwarded-host": "spoofed.example",
      "x-forwarded-proto": "http",
    });

    const origin = resolveSafeCallbackOrigin(
      { url: "http://0.0.0.0:3000/auth/callback?code=abc", headers },
      { NODE_ENV: "production", SITE_URL: "https://app.messiah.dev" }
    );
    expect(origin).toBe("https://app.messiah.dev");
  });

  it("accepts matching HTTPS reverse-proxy Host and X-Forwarded-Host in production", () => {
    const headers = new Headers({
      host: "app.messiah.dev",
      "x-forwarded-host": "app.messiah.dev",
      "x-forwarded-proto": "http",
    });

    const origin = resolveSafeCallbackOrigin(
      { url: "http://0.0.0.0:3000/auth/callback?code=abc", headers },
      { NODE_ENV: "production" }
    );
    expect(origin).toBe("https://app.messiah.dev");
  });
});
