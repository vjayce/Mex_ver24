/**
 * Domain types that mirror the Supabase schema in `supabase/schema.sql`.
 * The schema is the source of truth; these types track it 1:1.
 */

export type PresenceStatus = "online" | "away" | "offline";

export interface Profile {
  id: string;
  /** Email is only populated on the authenticated user's own profile. */
  email?: string | null;
  username: string;
  display_name: string;
  emoji: string;
  /** Tailwind gradient class string, e.g. "from-violet-500 to-fuchsia-500". */
  avatar_color: string;
  bio?: string | null;
  status: PresenceStatus;
  last_seen: string;
  created_at: string;
}

export type RoomKind = "channel" | "dm";

export interface Room {
  id: string;
  /** Always populated (schema requires NOT NULL). DM names default to
   * the other user's display name; channel names are user-chosen. */
  name: string;
  description?: string | null;
  emoji: string;
  kind: RoomKind;
  is_private: boolean;
  created_by: string | null;
  created_at: string;
}

export interface RoomMember {
  room_id: string;
  user_id: string;
  joined_at: string;
}

export interface Message {
  id: string;
  room_id: string;
  /** Schema column is `author_id` (not `user_id`). */
  author_id: string;
  body: string;
  reply_to: string | null;
  edited_at: string | null;
  created_at: string;
}

export interface Reaction {
  message_id: string;
  user_id: string;
  emoji: string;
  created_at: string;
}

export type CallKind = "audio" | "video";
export type CallStatus = "completed" | "missed" | "rejected";

export interface CallLog {
  id: string;
  room_id: string;
  /** Schema column is `started_by` (not `caller_id`). The other user
   * is derived at read time from room membership. */
  started_by: string;
  kind: CallKind;
  status: CallStatus;
  started_at: string;
  ended_at: string | null;
}

/** Signaling envelope sent over Supabase Realtime broadcast. */
export type SignalPayload =
  | { type: "invite"; kind: CallKind; callId: string; from: string; to: string }
  | { type: "accept"; callId: string; from: string; to: string }
  | { type: "reject"; callId: string; from: string; to: string; reason?: string }
  | { type: "cancel"; callId: string; from: string; to: string }
  | { type: "hangup"; callId: string; from: string; to: string }
  | { type: "offer"; callId: string; from: string; to: string; sdp: RTCSessionDescriptionInit }
  | { type: "answer"; callId: string; from: string; to: string; sdp: RTCSessionDescriptionInit }
  | { type: "ice"; callId: string; from: string; to: string; candidate: RTCIceCandidateInit };
