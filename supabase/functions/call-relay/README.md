# Call relay (Supabase Edge Function)

This Edge Function is a **best-effort signaling relay** for Mex's WebRTC
calling layer. The realtime broadcast channel remains the primary
transport; this endpoint exists so the same envelope can also flow
through a server-side component for things like audit logs, call
recording hooks, push notifications, or moderation.

The browser client posts every signaling envelope here in addition to
sending it on Realtime broadcast. The function verifies the caller's
JWT, fans the message out on Realtime, and writes a lightweight audit
row.

## Deploy

```bash
# from the project root
supabase functions deploy call-relay --no-verify-jwt
supabase secrets set SUPABASE_URL=https://cecnwbuxhdcvwrnpnfsm.supabase.co
supabase secrets set SUPABASE_ANON_KEY=eyJhbGciOi...
supabase secrets set SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOi...   # optional
```

Then set `VITE_CALL_RELAY_URL` to:

```
https://cecnwbuxhdcvwrnpnfsm.supabase.co/functions/v1/call-relay
```

…and rebuild the frontend. The browser will start POSTing every
signaling envelope to this endpoint automatically.

## Request shape

```jsonc
POST /functions/v1/call-relay
Authorization: Bearer <user JWT>
Content-Type: application/json

{
  "type": "invite" | "accept" | "reject" | "cancel" | "hangup" | "offer" | "answer" | "ice",
  "callId": "<uuid>",
  "from":   "<user uuid>",   // will be overwritten with the JWT user id
  "to":     "<user uuid>",
  // type-specific fields (sdp, candidate, reason, etc.)
}
```

The function responds `200 OK { ok: true, broadcast: true }` on success.

## Notes

- The function is **idempotent and non-blocking**. If it returns an error,
  the realtime broadcast already happened — calls don't break.
- The function **forces `from` = JWT user** to prevent spoofing.
- Without `SUPABASE_SERVICE_ROLE_KEY`, the function uses the user's JWT
  for both the audit insert and the realtime broadcast. Service-role
  is preferred for production so realtime fanout isn't tied to a single
  user's session.
