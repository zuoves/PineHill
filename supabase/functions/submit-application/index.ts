// Supabase Edge Function: checks the Cloudflare Turnstile token, then saves the application.
// Needs the secret TURNSTILE_SECRET_KEY (Edge Functions → Secrets). Turn OFF "Verify JWT" for this function.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let payload: { listing_id?: number; answers?: unknown; token?: string };
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Bad request" }, 400);
  }
  const { listing_id, answers, token } = payload;
  if (!token) return json({ error: "Please complete the verification check." }, 400);

  const form = new FormData();
  form.append("secret", Deno.env.get("TURNSTILE_SECRET_KEY") ?? "");
  form.append("response", token);
  const ip = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "").trim() || null;
  if (ip) form.append("remoteip", ip);

  const verify = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form })
    .then((r) => r.json())
    .catch(() => ({ success: false }));
  if (!verify.success) return json({ error: "Verification failed. Please try again." }, 400);

  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const db = createClient(Deno.env.get("SUPABASE_URL") ?? "", serviceKey, { auth: { persistSession: false } });
  const { data, error } = await db.rpc("submit_application", { p_listing_id: listing_id, p_answers: answers, p_ip: ip });
  if (error) return json({ error: error.message }, 400);
  return json({ code: data?.code, blacklisted: !!data?.blacklisted, reason: data?.reason ?? null });
});
