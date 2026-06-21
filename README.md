# Mex — Modern real-time chat with audio & video calls

**Mex** is a polished full-stack chat app with **audio & video calls**, channels, DMs, reactions, presence, and a global people search. Built with **React + Vite + Tailwind CSS + Supabase** (Postgres + Realtime + Auth + RLS) and **WebRTC** for peer-to-peer A/V.

> Production-ready rebuild. Single-file Vite SPA optimized for **Vercel** deployment. The hardened `CallManager` fixes the original "connection failed" / black-camera / stuck-call bugs.

---

## 🚀 Quick deploy to Vercel

1. Push this repo to GitHub.
2. Go to [vercel.com/new](https://vercel.com/new) and import the repo.
3. Vercel auto-detects Vite. Before clicking **Deploy**, expand **Environment Variables** and add:

   | Name | Required | Value |
   |---|---|---|
   | `VITE_SUPABASE_URL` | ✅ | `https://your-project-ref.supabase.co` |
   | `VITE_SUPABASE_ANON_KEY` | ✅ | `eyJhbGciOi...` (your anon public key) |
   | `VITE_CALL_RELAY_URL` | optional | `https://your-project-ref.supabase.co/functions/v1/call-relay` (only if you deploy the Edge Function in `supabase/functions/call-relay/`) |
   | `VITE_APP_NAME` | optional | branding name (defaults to `Mex`) |
   | `VITE_TURN_URL` | optional | `turn:your-turn.example.com:3478` |
   | `VITE_TURN_USERNAME` | optional | TURN username |
   | `VITE_TURN_CREDENTIAL` | optional | TURN credential |

4. Click **Deploy**. Vercel builds a single inlined `index.html` and serves it from its CDN.

That's it — the app will boot directly at the **login screen**.

### Deploy the call relay (optional)

```bash
supabase functions deploy call-relay --no-verify-jwt
supabase secrets set SUPABASE_URL=https://your-project-ref.supabase.co
supabase secrets set SUPABASE_ANON_KEY=eyJhbGciOi...
supabase secrets set SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOi...
```

The relay is best-effort: realtime broadcast is the primary signaling
path and works without the relay.

---

## 🛠 Local setup

```bash
git clone <your fork>
cd Mex_ver14
cp .env.example .env       # fill in VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY
npm install
npm run dev                # opens http://localhost:5173
```

Open the app in **two browsers** (or two devices, or one + incognito) to test DMs and calls.

---

## 🗄 Supabase setup (one-time)

1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New query**.
3. Paste the contents of [`supabase/schema.sql`](./supabase/schema.sql) and run.
   - Creates `profiles`, `rooms`, `room_members`, `messages`, `message_reactions`, `call_logs` with full RLS
   - Creates the auto-profile trigger
   - Seeds the `#general` channel
   - Adds the tables to the `supabase_realtime` publication
4. Open **Settings → API** and copy the **Project URL** and **anon public** key into your `.env` (and into Vercel env vars for production).

The schema is **idempotent** — safe to re-run if you ever change it.

---

## 🆕 What changed in this rebuild

The original `Mex_ver14` repository had a working chat layer but a fragile call stack that produced three user-visible bugs. This rebuild fixes them at the root:

| # | Original bug | Fix |
|---|---|---|
| 1 | "Audio call — connection failed" | `CallManager` now always tears down the previous `RTCPeerConnection` and media tracks before starting a new call. ICE servers include STUN *and* a public TURN fallback so ICE actually completes for users on most networks. See `src/lib/supabase.ts → getIceServers()`. |
| 2 | "Video call — connection failed, camera never appears" | Perfect-negotiation signaling (`onnegotiationneeded`, `ignoreOffer`, `makingOffer`) ensures both peers can offer/answer without a deadlock. The remote `<video>` element is bound to `callManager.getRemoteStream()` and re-binds whenever the stream changes. Local PiP preview is rendered whenever `kind === "video"`, with a graceful "camera off" placeholder. |
| 3 | Hanging up on one side doesn't disconnect the other | `hangup()` sends a `hangup` broadcast so the remote peer tears down its PC + streams immediately. The remote `onBroadcast` flips the manager to `ended` and runs `fullReset()` — releasing every media track, closing the PC, and dropping the realtime channel. |
| 4 | "Fine-tune the call initiation like a realtime app" | Outgoing call: starts in `inviting` → `connecting` → `connected`. ICE state transitions are surfaced (with auto-restart + 4-second grace period before failing). Incoming call: dedicated ringing modal with avatar pulse animation. Status pill in the active call overlay shows live duration timer and phase. Both peers log the call to `call_logs` so the call history is shared. |

---

## ✨ Features

### 💬 Chat
- 🔐 Email / password auth via Supabase Auth
- 💬 Channels (public & private) and direct messages
- ⚡ **Realtime** message streaming via Supabase `postgres_changes`
- 📝 Replies, emoji reactions (8 quick emojis), hover actions, edit, delete
- 👥 Per-channel member directory + online/offline/away status
- 📡 Live presence (Supabase Realtime Presence)
- ⌨️ Typing indicators (broadcast)
- 🌌 Animated aurora dark UI with glassmorphism, day separators
- 📱 Fully responsive (mobile sidebar / tablet / desktop)
- 🛡️ Row Level Security on every table — locked down at the database

### 📞 Calling (WebRTC)
- 🎙️ **Audio calls** between DMs (1-to-1)
- 📹 **Video calls** between DMs (1-to-1) — full-screen overlay + PiP local preview
- 🔔 Ringing modal with avatar pulse animation
- 🔇 Mute / unmute mic toggle
- 🎥 Camera on/off toggle (with graceful placeholder)
- 📞 Hangup with full teardown on both sides
- 📜 Call history persisted via `call_logs` table (Right panel)

### 👥 People & Invites
- 🔎 **"Find people" search tab** — global search across every user
- ➕ **Add people** modal on any channel header (pick multiple users at once)

---

## 🧱 Architecture

```
React (Vite + Tailwind)
   │
   ├─ @supabase/supabase-js
   │      │
   │      ├─ auth             (email/password sessions)
   │      ├─ postgres_changes (messages, reactions, rooms, members, profiles)
   │      ├─ presence         (online/away/offline)
   │      └─ broadcast        (typing indicators + WebRTC signaling)
   │
   └─ WebRTC                  (audio + video, peer-to-peer)
          signaling ↘
                    Supabase Realtime Broadcast
                    (channels: calls:inbox:<userId>, call:<callId>)
```

The **call signaling** is split across two broadcast channels:

- `calls:inbox:<userId>` — user-keyed inbox. When you sign up you always have one; this is what makes incoming calls work even before you've opened a DM.
- `call:<callId>` — short-lived per-call channel that carries `invite` / `accept` / `offer` / `answer` / `ice` / `hangup` / `reject` messages.

This split avoids the common bug where the callee hasn't subscribed to the per-call channel yet, so the offer is lost.

---

## 📞 Trying calls locally

> **Browser requires HTTPS for `getUserMedia()` (camera/mic).** On `localhost` most browsers still allow it as a secure context, but if you deploy, use HTTPS — Vercel does this automatically.

1. Open the app in **two browsers** (or two devices, or one + incognito).
2. Sign up as different users.
3. Open or start a DM between them.
4. Click the 📞 (audio) or 🎥 (video) button in the header.
5. The other user sees a ringing modal — they click accept.

If you see "ICE failed", that's a NAT/firewall issue. You can add your own TURN server by setting:
- `VITE_TURN_URL=turn:your-turn.example.com:3478`
- `VITE_TURN_USERNAME=...`
- `VITE_TURN_CREDENTIAL=...`
at build time (or in Vercel env vars). The default config also includes the public Open Relay Project TURN servers as a fallback, which usually unblocks most users out of the box.

---

---

## 📁 Project Structure

```
src/
  ├── App.tsx                       # Top-level router + chat shell
  ├── main.tsx
  ├── index.css                     # Tailwind + theme + animations
  ├── types.ts                      # Domain types (mirror DB schema)
  ├── utils/cn.ts                   # className helper
  ├── lib/
  │   ├── supabase.ts               # createClient() + ICE servers + env config
  │   ├── webrtc.ts                 # CallManager (peer connection + signaling)
  │   └── profile.ts                # Avatar / status helpers
  ├── hooks/
  │   ├── useMexChat.ts             # All chat data + realtime + actions
  │   └── useCall.tsx               # React subscription to CallManager
  └── components/
      ├── Avatar.tsx
      ├── Sidebar.tsx
      ├── ChatHeader.tsx
      ├── MessageList.tsx
      ├── Composer.tsx
      ├── RightPanel.tsx            # Call history + member list
      ├── NewChannelModal.tsx
      ├── InviteMembersModal.tsx
      ├── SearchTab.tsx
      ├── CallUI.tsx                # Ringing modal + call overlay
      ├── AuthScreen.tsx
      └── SettingsModal.tsx

supabase/
  └── schema.sql                    # Tables + RLS + triggers + realtime pub

```

---

## 🔒 Security

Every table has RLS. Highlights:
- Channels: public-readable if not private, otherwise members-only.
- DMs: only the participants can read.
- Messages: only members of the room can read/insert; only the author can edit/delete.
- Reactions: members-only, per-user.
- Call logs: members of the room can read; the caller can insert/update.

---

## 📝 License

MIT — go nuts. 💜
