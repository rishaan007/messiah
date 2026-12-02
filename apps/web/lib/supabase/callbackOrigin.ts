const VALID_HOST_REGEX = /^[a-z0-9.-]+(:\d+)?$/i;

function isLoopbackOrWildcardHost(host: string): boolean {
  const normalized = host.split(":")[0]?.toLowerCase() || "";
  return (
    normalized === "0.0.0.0" ||
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized === "localhost"
  );
}

/**
 * Resolves the redirect origin for Supabase Auth OAuth/email callbacks without allowing
 * spoofed `x-forwarded-host` or `x-forwarded-proto` headers to cause open redirects or HTTP downgrades.
 */
export function resolveSafeCallbackOrigin(
  request: { url: string; headers: Headers },
  env: Record<string, string | undefined> = process.env
): string {
  const urlOrigin = new URL(request.url).origin;
  const nodeEnv = env.NODE_ENV || "development";
  if (nodeEnv === "development") {
    return urlOrigin;
  }

  const explicitPinnedVars = [env.SITE_URL, env.NEXT_PUBLIC_SITE_URL, env.APP_URL].filter(
    (v): v is string => Boolean(v && v.trim())
  );
  const allConfiguredOrigins = [...explicitPinnedVars, env.RENDER_EXTERNAL_URL].filter(
    (v): v is string => Boolean(v && v.trim())
  );

  const trustedHostMap = new Map<string, string>();
  for (const raw of allConfiguredOrigins) {
    try {
      const u = new URL(raw.trim());
      trustedHostMap.set(u.host.toLowerCase(), u.origin);
    } catch {
      // Ignore malformed env entries
    }
  }

  const reqHost = request.headers.get("host")?.split(",")[0]?.trim().toLowerCase() || "";
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim().toLowerCase() || "";

  // If explicit canonical app origin vars (SITE_URL / APP_URL) are configured, only allow listed hosts.
  if (explicitPinnedVars.length > 0) {
    if (forwardedHost && trustedHostMap.has(forwardedHost)) {
      return trustedHostMap.get(forwardedHost)!;
    }
    if (reqHost && trustedHostMap.has(reqHost)) {
      return trustedHostMap.get(reqHost)!;
    }
    return trustedHostMap.values().next().value || urlOrigin;
  }

  // Otherwise only honor forwardedHost if it matches Host identically (blocks mismatched header injection)
  if (
    forwardedHost &&
    reqHost &&
    forwardedHost === reqHost &&
    VALID_HOST_REGEX.test(forwardedHost) &&
    !isLoopbackOrWildcardHost(forwardedHost)
  ) {
    const scheme = nodeEnv === "production" ? "https" : new URL(request.url).protocol.replace(":", "");
    return `${scheme}://${forwardedHost}`;
  }

  if (reqHost && VALID_HOST_REGEX.test(reqHost) && !isLoopbackOrWildcardHost(reqHost)) {
    const scheme = nodeEnv === "production" ? "https" : new URL(request.url).protocol.replace(":", "");
    return `${scheme}://${reqHost}`;
  }

  if (trustedHostMap.size > 0) {
    return trustedHostMap.values().next().value!;
  }

  return urlOrigin;
}
