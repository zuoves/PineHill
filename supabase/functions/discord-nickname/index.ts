// Supabase Edge Function: sets Discord nicknames to "[TAG] Name" for the radio roster.
// Secrets needed (Edge Functions → Secrets): DISCORD_BOT_TOKEN, DISCORD_GUILD_ID.
// Turn OFF "Verify JWT" for this function; it checks the caller itself.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const TOKEN = Deno.env.get("DISCORD_BOT_TOKEN") ?? "";
const GUILD = Deno.env.get("DISCORD_GUILD_ID") ?? "";

type Person = {
  id: number; name: string; discord_id: string | null; nickname_tag: string | null;
  original_nick: string | null; original_captured: boolean;
};

async function discord(method: string, discordId: string, body?: unknown): Promise<{ ok: boolean; status: number; data: any }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`https://discord.com/api/v10/guilds/${GUILD}/members/${discordId}`, {
      method,
      headers: {
        Authorization: `Bot ${TOKEN}`,
        "Content-Type": "application/json",
        "X-Audit-Log-Reason": "Pine Hill radio roster",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (res.status === 429 && attempt < 2) {
      await new Promise((r) => setTimeout(r, Math.ceil((data?.retry_after ?? 1) * 1000) + 100));
      continue;
    }
    return { ok: res.ok, status: res.status, data };
  }
  return { ok: false, status: 429, data: null };
}

function explain(status: number, data: any): string {
  if (status === 404) return "This person is not in the Discord server (check their Discord ID).";
  if (status === 403 || data?.code === 50013) {
    return "The bot is not allowed to rename this person. Server owners can't be renamed, and the bot's role must be above theirs.";
  }
  if (status === 401) return "The Discord bot token is wrong. Check the DISCORD_BOT_TOKEN secret.";
  if (status === 429) return "Discord is rate limiting the bot. Try again in a minute.";
  return data?.message ? `Discord error: ${data.message}` : `Discord error (${status}).`;
}

const stripTag = (nick: string | null | undefined) => {
  const s = (nick ?? "").replace(/^\s*\[[^\]]*\]\s*/, "").trim();
  return s === "" ? null : s;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!TOKEN || !GUILD) return json({ error: "The Discord bot is not set up yet (missing secrets)." }, 500);

  const db = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
    auth: { persistSession: false },
  });

  // Only admins and the site manager may use this.
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: userData } = await db.auth.getUser(jwt);
  const user = userData?.user;
  if (!user) return json({ error: "Please sign in again." }, 401);
  const { data: staff } = await db.from("staff").select("role").eq("id", user.id).maybeSingle();
  if (!staff || !["admin", "site_manager"].includes(staff.role)) return json({ error: "Only admins can change radio tags." }, 403);

  let body: { action?: string; person_id?: number; force?: boolean };
  try { body = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  const { action, person_id, force } = body;

  const { data: person } = await db.from("roster_people")
    .select("id, name, discord_id, nickname_tag, original_nick, original_captured").eq("id", person_id).maybeSingle<Person>();
  if (!person) return json({ error: "Person not found." }, 404);

  const setStatus = (status: string, error: string | null) =>
    db.from("roster_people").update({ sync_status: status, sync_error: error, synced_at: new Date().toISOString() }).eq("id", person.id);

  if (action === "sync") {
    if (!person.discord_id) {
      await setStatus("error", "No Discord ID.");
      return json({ error: "This person has no Discord ID." }, 400);
    }
    if (!person.original_captured) {
      const got = await discord("GET", person.discord_id);
      if (!got.ok) {
        const msg = explain(got.status, got.data);
        await setStatus("error", msg);
        return json({ error: msg }, 400);
      }
      person.original_nick = stripTag(got.data?.nick);
      await db.from("roster_people").update({ original_nick: person.original_nick, original_captured: true }).eq("id", person.id);
    }
    const nick = person.nickname_tag ? `[${person.nickname_tag}] ${person.name}`.slice(0, 32) : person.original_nick;
    const res = await discord("PATCH", person.discord_id, { nick });
    if (!res.ok) {
      const msg = explain(res.status, res.data);
      await setStatus("error", msg);
      return json({ error: msg }, 400);
    }
    await setStatus("ok", null);
    return json({ ok: true, nick });
  }

  if (action === "remove") {
    if (person.discord_id && person.original_captured) {
      const res = await discord("PATCH", person.discord_id, { nick: person.original_nick });
      if (!res.ok && res.status !== 404 && !force) {
        return json({ error: explain(res.status, res.data), can_force: true }, 400);
      }
    }
    await db.from("roster_people").delete().eq("id", person.id);
    return json({ ok: true });
  }

  return json({ error: "Unknown action." }, 400);
});
