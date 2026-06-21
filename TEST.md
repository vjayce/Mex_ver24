# Mex — UI ↔ Schema verification checklist

This document walks through every user action and verifies it matches
the schema (RLS, triggers, RPCs) and the WebRTC call flow.

## Schema artifacts

| Object | Purpose |
|---|---|
| `public.profiles` | Auto-created on signup via `handle_new_user()` trigger |
| `public.rooms` | Channel or DM rooms |
| `public.room_members` | Membership junction |
| `public.messages` | Chat messages |
| `public.message_reactions` | Per-user emoji reactions |
| `public.call_logs` | Call history (one row per call outcome) |
| `public.create_dm_room(uuid)` | Atomic DM creation, bypasses RLS |
| `public.join_room(uuid)` | Self-join a channel the user can see |
| `public.welcome_to_general()` | Trigger: posts welcome message to first user in #general |

## Action ↔ Schema verification

### Auth
| Action | Schema path | RLS check |
|---|---|---|
| Sign up | `auth.users` insert → `handle_new_user()` trigger → `profiles` insert | `auth.uid() = id` ✅ |
| Sign in | `auth.getSession` reads session | n/a |
| Sign out | `auth.signOut()` clears session | n/a |

### Channels
| Action | UI call | DB op | RLS |
|---|---|---|---|
| Load `#general` (seeded) | `refreshRoomsAndMembers` | `SELECT rooms` | `can_read_room` → true (public channel) ✅ |
| Auto-join `#general` on first load | `useEffect` → `rpc('join_room', {p_room: id})` | SECURITY DEFINER inserts `room_members` | bypasses via SECURITY DEFINER ✅ |
| Create channel | `createChannel(name, isPrivate)` | `INSERT rooms` + `INSERT room_members(room, user)` | rooms: `auth.role() = 'authenticated'` ✅; room_members: `r.created_by = auth.uid()` ✅ |
| Open channel | `setActiveRoomId(id)` | realtime subscribes to `messages` | `can_read_room` ✅ |

### Direct messages
| Action | UI call | DB op | RLS |
|---|---|---|---|
| Open or create DM | `openOrCreateDM(otherUserId)` → `rpc('create_dm_room', {p_other})` | SECURITY DEFINER inserts `rooms` (kind='dm') + `room_members (me, other)` atomically | bypasses via SECURITY DEFINER ✅ |

### Messages
| Action | UI call | DB op | RLS |
|---|---|---|---|
| Load messages | `select messages where room_id=...` | `SELECT` | `can_read_room` ✅ |
| Send message | `sendMessage(body, replyTo)` | `INSERT messages` | `user_id = auth.uid()` AND `can_read_room` ✅ |
| Edit own message | `editMessage(id, body)` | `UPDATE messages` | `user_id = auth.uid()` ✅ |
| Delete own message | `deleteMessage(id)` | `DELETE messages` | `user_id = auth.uid()` ✅ |

### Reactions
| Action | UI call | DB op | RLS |
|---|---|---|---|
| Toggle reaction | `toggleReaction(messageId, emoji)` | `INSERT` or `DELETE message_reactions` | `user_id = auth.uid()` AND message's room is readable ✅ |

### Calls (the part that was broken)
| Action | UI call | WebRTC | Schema |
|---|---|---|---|
| Start audio call (caller) | `callManager.startCall({me, remote, kind:'audio'})` | Acquires mic via `getUserMedia({audio:true})`, creates PC, sends `invite` via relay+broadcast | `call_logs` row inserted with `caller_id=me, status='active'` on connect |
| Start video call (caller) | Same with `kind:'video'` | Acquires mic+cam, PiP preview visible immediately | Same |
| Receive invite (callee) | `useMexChat` `calls:inbox:${userId}` channel receives broadcast | Sets `incomingCall` in hook AND calls `callManager.onIncomingInvite` so manager state is in sync | — |
| Callee accepts | `callManager.accept({me})` | Acquires media, creates PC, sends `accept`, kicks off SDP exchange | — |
| **Mute / Unmute** | `callManager.setMuted(!muted)` | Sets `audioTrack.enabled = !muted` (track NOT stopped) | — |
| **Camera on/off** | `callManager.setCameraOff(!off)` | Sets `videoTrack.enabled = !off` (track NOT stopped) | — |
| Hangup | `callManager.hangup()` | Sends `hangup` broadcast → remote tears down → both sides `fullReset()` (release tracks, close PC, drop channel) | `call_logs` row updated with `status='ended'` |
| Reject invite | `callManager.reject(callId, from, 'rejected')` | Sends `reject` → caller logs `status='rejected'` | — |

### Key fixes in this rebuild

1. **RLS for `room_members` insert** — was too restrictive (only creator
   could add members), preventing DM creation and #general auto-join.
   Now: user can self-insert into any room they can see, OR the channel
   creator can insert anyone.

2. **Atomic DM creation** — added `create_dm_room(uuid)` SECURITY
   DEFINER function that creates the DM room and adds both members in
   a single transaction. Replaces the broken two-row insert.

3. **Auto-join #general** — added `join_room(uuid)` SECURITY DEFINER
   function. `useMexChat` now auto-joins any public channel the user
   can see but isn't yet a member of.

4. **Welcome message** — added `welcome_to_general()` trigger on
   `room_members` insert. When the first user joins #general, a welcome
   message is posted (RLS-friendly: the message's `user_id` matches
   `auth.uid()`).

5. **`call_logs` RLS** — both sides can now insert/update (not just
   the caller). This lets the callee log "rejected" / "missed" rows.

6. **WebRTC: media-first, then phase** — local media is acquired
   **before** the phase transitions to "inviting" so the `<video>`
   element always has a stream to bind to. Previously the UI would
   render the call overlay before `localStream` existed.

7. **WebRTC: stream version bumping** — every time a track is added
   or removed, `localStreamVersion` / `remoteStreamVersion` bump,
   forcing the `<video>` ref-callbacks to re-bind. This is the fix for
   "camera view never opens" and "mute/camera toggles don't respond".

8. **WebRTC: mute / camera-off only flips `track.enabled`** — never
   stops the track. Toggling back on is instant and doesn't trigger
   another permission prompt.

9. **WebRTC: hangup always broadcasts** — both sides release media
   and close the PC synchronously.

10. **Polite flag in `CallState`** — exposed so `useMexChat.logCall`
    can record the correct caller_id regardless of who initiated the
    call.
