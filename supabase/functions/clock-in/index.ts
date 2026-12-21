// Supabase Edge Function: the in-game clock-in machine calls this.
// Secret needed (Edge Functions → Secrets): CLOCKIN_SECRET (any long random text,
// the same value as in the Roblox script). Turn OFF "Verify JWT" for this function.
import { createClient } from "npm:@supabase/supabase-js@2";

const SECRET = Deno.env.get("CLOCKIN_SECRET") ?? "";
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (SECRET.length < 16) return json({ error: "CLOCKIN_SECRET is not set (use at least 16 characters)." }, 500);
  if (!sameSecret(req.headers.get("x-clockin-secret") ?? "", SECRET)) return json({ error: "Wrong secret." }, 401);

  let body: { userId?: number; username?: string };
  try { body = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  const userId = Number(body.userId);
  const username = String(body.username ?? "");
  if (!Number.isSafeInteger(userId) || userId <= 0 || !/^[A-Za-z0-9_]{3,20}$/.test(username)) {
    return json({ error: "Bad player." }, 400);
  }

  const db = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
    auth: { persistSession: false },
  });
  const { data, error } = await db.rpc("clock_in", { p_roblox_user_id: userId, p_roblox_username: username });
  if (error) return json({ error: error.message }, 500);
  return json(data);
});
