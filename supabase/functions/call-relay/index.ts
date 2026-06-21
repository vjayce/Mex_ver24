// Supabase Edge Function — Call signaling relay
//
// Deploy with:
//   supabase functions deploy call-relay --no-verify-jwt
//
// This is a *best-effort* relay for WebRTC call signaling. The realtime
// broadcast channel remains the primary transport; this endpoint exists
// for server-side fanout, audit, and to allow future features like
// call recording, push notifications, or moderation.
//
// Request: POST /functions/v1/call-relay
// Body:    { type, callId, from, to, ... }
// Auth:    Bearer <user JWT> — the user must be authenticated and the
//          `from` field must match the authenticated user.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

interface Envelope {
  type: string;
  callId?: string;
  from?: string;
  to?: string;
  reason?: string;
  [k: string]: unknown;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  // 1) Verify the caller's session via their JWT.
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.toLowerCase().startsWith("bearer ")) {
    return new Response(JSON.stringify({ error: "Missing bearer token" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const {
    data: { user },
    error: userErr,
  } = await userClient.auth.getUser();
  if (userErr || !user) {
    return new Response(JSON.stringify({ error: "Invalid session" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  // 2) Parse + lightly validate the envelope.
  let envelope: Envelope;
  try {
    envelope = (await req.json()) as Envelope;
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (!envelope.type || !envelope.callId) {
    return new Response(
      JSON.stringify({ error: "Missing type or callId" }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }
  // Spoofing protection: `from` must match the authenticated user.
  envelope.from = user.id;

  // 3) Fan out: broadcast on Realtime to the per-call topic, exactly like
  //    the client would. This means a single signal flow can power any
  //    client (web, mobile, server-side) subscribed to that channel.
  const adminClient = SERVICE_ROLE_KEY
    ? createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : userClient;

  // Realtime REST endpoint: POST /realtime/v1/api/broadcast
  // Using the REST API so we don't need to keep a websocket open.
  const channel = `call:${envelope.callId}`;
  const realtimeResp = await fetch(
    `${SUPABASE_URL}/realtime/v1/api/broadcast`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SERVICE_ROLE_KEY ?? SUPABASE_ANON_KEY}`,
      },
      body: JSON.stringify({
        messages: [
          {
            topic: channel,
            event: "signal",
            payload: envelope,
          },
        ],
      }),
    }
  ).catch((e) => ({ ok: false, status: 0, _err: String(e) }) as any);

  // 4) Best-effort audit log (optional, no-op if table is missing).
  try {
    await adminClient.from("call_logs").insert({
      room_id: envelope.callId,
      caller_id: envelope.from ?? user.id,
      callee_id: envelope.to ?? user.id,
      kind: envelope.type === "video" ? "video" : "audio",
      status: "ringing",
      started_at: new Date().toISOString(),
      ended_at: null,
    });
  } catch {
    /* audit is best-effort */
  }

  return new Response(
    JSON.stringify({
      ok: true,
      broadcast: realtimeResp.ok ?? realtimeResp.status === 200,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
});
