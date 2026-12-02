import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveSafeCallbackOrigin } from "@/lib/supabase/callbackOrigin";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next") ?? "/";
  const resolvedOrigin = resolveSafeCallbackOrigin(request);

  if (code) {
    try {
      const supabase = await createClient();
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        const isRelative = next.startsWith("/") && !next.startsWith("//");
        const forwardUrl = isRelative ? `${resolvedOrigin}${next}` : `${resolvedOrigin}/`;
        return NextResponse.redirect(forwardUrl);
      }
    } catch {
      // In case of exchange error, redirect to login with error indicator
    }
  }

  return NextResponse.redirect(`${resolvedOrigin}/login?error=invalid_auth_code`);
}
