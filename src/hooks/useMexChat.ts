import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getSupabase,
  getStoredConfig,
  hasRuntimeOverride,
  saveConfig,
  clearConfig,
  resetSupabase,
  testConnection,
} from "../lib/supabase";
import { callManager } from "../lib/webrtc";
import type {
  CallKind,
  CallLog,
  CallStatus,
  Message,
  PresenceStatus,
  Profile,
  Reaction,
  Room,
  RoomMember,
} from "../types";

/**
 * The full Mex chat hook.
 *
 * One hook owns:
 *   - runtime backend override (env vars are the primary source; the
 *     Settings modal lets an authenticated user override at runtime)
 *   - auth (sign in / sign up / sign out)
 *   - realtime channels, presence, typing indicators
 *   - rooms, members, messages, reactions
 *   - DMs (auto-created between two users)
 *   - call_logs (so call history persists)
 *
 * It also subscribes to call signaling and surfaces incoming invites
 * to the UI via the `incomingCall` field.
 */

export interface IncomingCall {
  callId: string;
  kind: CallKind;
  from: string;
  fromUsername?: string | null;
  fromAvatarColor?: string | null;
}

export interface MexChatState {
  // connection (env var or runtime override)
  config: { url: string; anonKey: string } | null;
  isConfigured: boolean;
  hasRuntimeOverride: boolean;
  isConnecting: boolean;
  connectionError: string | null;

  // auth
  user: { id: string; email: string | null } | null;
  profile: Profile | null;
  authLoading: boolean;
  authError: string | null;

  // data
  rooms: Room[];
  members: RoomMember[];
  profiles: Record<string, Profile>;
  messages: Record<string, Message[]>; // by room id
  reactions: Record<string, Reaction[]>; // by message id
  typing: Record<string, string[]>; // by room id -> array of user ids
  presence: Record<string, PresenceStatus>; // user_id -> status
  callLogs: CallLog[];

  // ui
  activeRoomId: string | null;
  setActiveRoomId: (id: string | null) => void;

  // call
  incomingCall: IncomingCall | null;
  clearIncomingCall: () => void;

  // actions
  connect: (url: string, anonKey: string) => Promise<{ ok: boolean; error?: string }>;
  disconnect: () => void;

  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, username: string) => Promise<void>;
  signOut: () => Promise<void>;
  setMyStatus: (s: PresenceStatus) => Promise<void>;

  createChannel: (name: string, isPrivate: boolean) => Promise<Room | null>;
  openOrCreateDM: (otherUserId: string) => Promise<Room | null>;
  inviteToChannel: (roomId: string, userId: string) => Promise<void>;
  leaveRoom: (roomId: string) => Promise<void>;

  sendMessage: (body: string, replyTo?: string | null) => Promise<void>;
  editMessage: (id: string, body: string) => Promise<void>;
  deleteMessage: (id: string) => Promise<void>;
  toggleReaction: (messageId: string, emoji: string) => Promise<void>;

  setTyping: (roomId: string) => void;

  /** room_id -> member user_ids. Useful for call_logs "other user" lookup. */
  roomMembersByRoom: Record<string, string[]>;

  /**
   * Log a call outcome to call_logs.
   *
   * Schema note: call_logs has only `started_by` (the user who initiated).
   * The "other" user is anyone else in the room — derived at read time
   * via roomMembersByRoom. So we don't need asCaller here; the caller
   * is always the current user (this is the only side that inserts).
   */
  logCall: (
    roomId: string,
    kind: CallKind,
    status: CallStatus
  ) => Promise<void>;
}

export function useMexChat(): MexChatState {
  const [config, setConfig] = useState(getStoredConfig());
  const [isConnecting, setIsConnecting] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);

  const [user, setUser] = useState<{ id: string; email: string | null } | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [rooms, setRooms] = useState<Room[]>([]);
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [roomMembersByRoom, setRoomMembersByRoom] = useState<
    Record<string, string[]>
  >({});
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [messagesByRoom, setMessagesByRoom] = useState<Record<string, Message[]>>({});
  const [reactionsByMsg, setReactionsByMsg] = useState<Record<string, Reaction[]>>({});
  const [typingByRoom, setTypingByRoom] = useState<Record<string, string[]>>({});
  const [presence, setPresence] = useState<Record<string, PresenceStatus>>({});
  const [callLogs, setCallLogs] = useState<CallLog[]>([]);
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [incomingCall, setIncomingCall] = useState<IncomingCall | null>(null);

  const presenceChRef = useRef<any>(null);
  const callLogChRef = useRef<any>(null);
  const profileChRef = useRef<any>(null);
  const roomsChRef = useRef<any>(null);
  const membersChRef = useRef<any>(null);
  const msgChsRef = useRef<Record<string, any>>({});
  const typingChsRef = useRef<Record<string, any>>({});
  const invitesChRef = useRef<any>(null);
  const typingTimers = useRef<Record<string, any>>({});

  const isConfigured = !!config;

  // ------------------------------------------------------------
  // Connect / disconnect
  // ------------------------------------------------------------
  const connect = useCallback(
    async (url: string, anonKey: string) => {
      setIsConnecting(true);
      setConnectionError(null);
      const res = await testConnection(url, anonKey);
      if (!res.ok) {
        setIsConnecting(false);
        setConnectionError(res.error || "Could not connect to Supabase.");
        return res;
      }
      saveConfig(url.trim(), anonKey.trim());
      resetSupabase();
      setConfig({ url: url.trim(), anonKey: anonKey.trim() });
      setIsConnecting(false);
      return { ok: true };
    },
    []
  );

  const disconnect = useCallback(() => {
    // Only clear the runtime override; env var credentials (if any) still
    // keep the app configured. Reset in-memory state so the user re-logs in.
    clearConfig();
    resetSupabase();
    setConfig(getStoredConfig());
    setUser(null);
    setProfile(null);
    setRooms([]);
    setMembers([]);
    setProfiles({});
    setMessagesByRoom({});
    setReactionsByMsg({});
    setTypingByRoom({});
    setPresence({});
    setCallLogs([]);
    setActiveRoomId(null);
  }, []);

  // ------------------------------------------------------------
  // Auth: load session + subscribe
  // ------------------------------------------------------------
  useEffect(() => {
    if (!config) return;
    let unsubAuth: (() => void) | null = null;
    let cancelled = false;
    (async () => {
      try {
        const sb = getSupabase();
        const { data } = await sb.auth.getSession();
        if (!cancelled && data.session?.user) {
          setUser({
            id: data.session.user.id,
            email: data.session.user.email ?? null,
          });
        }
        const sub = sb.auth.onAuthStateChange((_event, sess) => {
          if (sess?.user) {
            setUser({ id: sess.user.id, email: sess.user.email ?? null });
          } else {
            setUser(null);
            setProfile(null);
          }
        });
        unsubAuth = () => sub.data.subscription.unsubscribe();
      } catch (e) {
        console.error("[auth] init failed:", e);
      }
    })();
    return () => {
      cancelled = true;
      if (unsubAuth) unsubAuth();
    };
  }, [config]);

  // ------------------------------------------------------------
  // Profile + presence
  // ------------------------------------------------------------
  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    (async () => {
      const sb = getSupabase();
      let { data, error } = await sb
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle();
      if (cancelled) return;
      if (error) {
        console.warn("[profile] load:", error.message);
      }

      // Bootstrap: if the trigger somehow didn't create a profile, do
      // it ourselves (defensive — never leave the user without one).
      if (!data) {
        const username =
          (user.email ? user.email.split("@")[0] : "user") +
          Math.floor(Math.random() * 1000);
        const fallback = {
          id: user.id,
          email: user.email ?? null,
          username: username.replace(/[^a-zA-Z0-9_]/g, "").slice(0, 24) || "user",
          avatar_color: "#7c3aed",
          status: "online" as const,
        };
        const { data: inserted, error: insErr } = await sb
          .from("profiles")
          .insert(fallback)
          .select("*")
          .single();
        if (!cancelled && inserted) {
          data = inserted as Profile;
          setProfile(data);
          setProfiles((p) => ({ ...p, [data!.id]: data! }));
        } else if (insErr) {
          console.warn("[profile] bootstrap insert:", insErr.message);
        }
      } else {
        setProfile(data as Profile);
        setProfiles((p) => ({ ...p, [data!.id]: data! }));
      }

      // Subscribe to all profile changes
      profileChRef.current?.unsubscribe?.();
      const ch = sb
        .channel("profiles-watch")
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "profiles" },
          (payload: any) => {
            const row = payload.new as Profile;
            if (!row) return;
            setProfiles((p) => ({ ...p, [row.id]: row }));
            if (row.id === user.id) setProfile(row);
          }
        )
        .subscribe();
      profileChRef.current = ch;
    })();

    return () => {
      cancelled = true;
      profileChRef.current?.unsubscribe?.();
    };
  }, [user]);

  useEffect(() => {
    if (!user || !profile) return;
    const sb = getSupabase();
    presenceChRef.current?.unsubscribe?.();
    const ch = sb.channel("presence:all", {
      config: { presence: { key: user.id } },
    });
    ch.on("presence", { event: "sync" }, () => {
      const state = ch.presenceState() as Record<string, any[]>;
      const next: Record<string, PresenceStatus> = {};
      Object.entries(state).forEach(([uid, metas]) => {
        const s = (metas?.[0]?.status as PresenceStatus) || "online";
        next[uid] = s;
      });
      setPresence((prev) => {
        const out = { ...prev };
        Object.keys(out).forEach((k) => {
          if (!next[k] && out[k] !== "offline") out[k] = "offline";
        });
        Object.entries(next).forEach(([k, v]) => (out[k] = v));
        return out;
      });
    });
    ch.subscribe(async (status) => {
      if (status === "SUBSCRIBED") {
        await ch.track({ status: profile.status, online_at: new Date().toISOString() });
        // mark self online in DB
        try {
          await sb.from("profiles").update({ status: "online" }).eq("id", user.id);
        } catch {}
      }
    });
    presenceChRef.current = ch;

    const onUnload = () => {
      try {
        sb.from("profiles").update({ status: "offline" }).eq("id", user.id).then();
      } catch {}
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      try {
        sb.from("profiles").update({ status: "offline" }).eq("id", user.id).then();
      } catch {}
      presenceChRef.current?.unsubscribe?.();
    };
  }, [user, profile?.status]);

  // ------------------------------------------------------------
  // Rooms + members
  // ------------------------------------------------------------
  const refreshRoomsAndMembers = useCallback(async () => {
    if (!user) return;
    const sb = getSupabase();
    const [roomsRes, membersRes] = await Promise.all([
      sb.from("rooms").select("*").order("created_at", { ascending: true }),
      sb.from("room_members").select("*"),
    ]);
    if (roomsRes.data) setRooms(roomsRes.data as Room[]);
    if (membersRes.data) {
      setMembers(membersRes.data as RoomMember[]);
      // Build a per-room map of member user ids (used by RightPanel
      // to derive the "other" participant of a call_log row).
      const grouped: Record<string, string[]> = {};
      for (const m of membersRes.data as RoomMember[]) {
        (grouped[m.room_id] = grouped[m.room_id] || []).push(m.user_id);
      }
      setRoomMembersByRoom(grouped);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    refreshRoomsAndMembers();
    const sb = getSupabase();
    roomsChRef.current?.unsubscribe?.();
    roomsChRef.current = sb
      .channel("rooms-watch")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "rooms" },
        () => refreshRoomsAndMembers()
      )
      .subscribe();
    membersChRef.current?.unsubscribe?.();
    membersChRef.current = sb
      .channel("members-watch")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "room_members" },
        () => refreshRoomsAndMembers()
      )
      .subscribe();
    return () => {
      roomsChRef.current?.unsubscribe?.();
      membersChRef.current?.unsubscribe?.();
    };
  }, [user, refreshRoomsAndMembers]);

  // ------------------------------------------------------------
  // Auto-join #general (and any other public channels) on first load
  // ------------------------------------------------------------
  useEffect(() => {
    if (!user || rooms.length === 0 || members.length === 0) return;
    const sb = getSupabase();
    const myRoomIds = new Set(
      members.filter((m) => m.user_id === user.id).map((m) => m.room_id)
    );
    const toJoin = rooms.filter(
      (r) => r.kind === "channel" && !r.is_private && !myRoomIds.has(r.id)
    );
    if (toJoin.length === 0) return;
    (async () => {
      for (const r of toJoin) {
        const { error } = await sb.rpc("join_room", { p_room: r.id });
        if (error) {
          console.warn("[auto-join]", r.name, error.message);
        }
      }
      await refreshRoomsAndMembers();
    })();
  }, [user, rooms, members, refreshRoomsAndMembers]);

  // ------------------------------------------------------------
  // Profiles cache for all known users
  // ------------------------------------------------------------
  useEffect(() => {
    if (!user) return;
    const ids = Array.from(new Set(members.map((m) => m.user_id)));
    if (ids.length === 0) return;
    const missing = ids.filter((id) => !profiles[id]);
    if (missing.length === 0) return;
    const sb = getSupabase();
    sb
      .from("profiles")
      .select("*")
      .in("id", missing)
      .then(({ data }) => {
        if (!data) return;
        const next: Record<string, Profile> = {};
        data.forEach((p: any) => (next[p.id] = p as Profile));
        setProfiles((prev) => ({ ...prev, ...next }));
      });
  }, [members, user, profiles]);

  // ------------------------------------------------------------
  // Messages + reactions (subscribe to all visible rooms)
  // ------------------------------------------------------------
  const myRoomIds = useMemo(() => {
    if (!user) return [] as string[];
    const set = new Set<string>();
    members.forEach((m) => {
      if (m.user_id === user.id) set.add(m.room_id);
    });
    rooms.forEach((r) => {
      if (r.kind === "channel" && !r.is_private) set.add(r.id);
    });
    return Array.from(set);
  }, [members, rooms, user]);

  useEffect(() => {
    if (!user) return;
    const sb = getSupabase();
    // Cleanup removed rooms
    Object.keys(msgChsRef.current).forEach((rid) => {
      if (!myRoomIds.includes(rid)) {
        msgChsRef.current[rid]?.unsubscribe?.();
        delete msgChsRef.current[rid];
        setMessagesByRoom((prev) => {
          if (!(rid in prev)) return prev;
          const { [rid]: _, ...rest } = prev;
          return rest;
        });
      }
    });
    // Load + subscribe for current rooms
    myRoomIds.forEach((rid) => {
      if (msgChsRef.current[rid]) return;
      // Initial load
      sb
        .from("messages")
        .select("*")
        .eq("room_id", rid)
        .order("created_at", { ascending: true })
        .limit(200)
        .then(({ data }) => {
          if (data) {
            setMessagesByRoom((prev) => ({ ...prev, [rid]: data as Message[] }));
          }
        });
      const ch = sb
        .channel(`msgs:${rid}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "messages", filter: `room_id=eq.${rid}` },
          (payload: any) => {
            const msg = payload.new as Message;
            setMessagesByRoom((prev) => {
              const arr = prev[rid] ? [...prev[rid]] : [];
              if (arr.some((m) => m.id === msg.id)) return prev;
              // Replace the optimistic copy (id starts with "local-")
              // authored by the same user with the same body.
              const optIdx = arr.findIndex(
                (m) =>
                  m.id.startsWith("local-") &&
                  m.author_id === msg.author_id &&
                  m.body === msg.body &&
                  m.room_id === msg.room_id
              );
              if (optIdx >= 0) {
                const next = arr.slice();
                next[optIdx] = msg;
                return { ...prev, [rid]: next };
              }
              arr.push(msg);
              return { ...prev, [rid]: arr };
            });
          }
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "messages", filter: `room_id=eq.${rid}` },
          (payload: any) => {
            const msg = payload.new as Message;
            setMessagesByRoom((prev) => {
              const arr = prev[rid] ? prev[rid].map((m) => (m.id === msg.id ? msg : m)) : [];
              return { ...prev, [rid]: arr };
            });
          }
        )
        .on(
          "postgres_changes",
          { event: "DELETE", schema: "public", table: "messages", filter: `room_id=eq.${rid}` },
          (payload: any) => {
            const oldId = payload.old?.id;
            if (!oldId) return;
            setMessagesByRoom((prev) => {
              const arr = prev[rid] ? prev[rid].filter((m) => m.id !== oldId) : [];
              return { ...prev, [rid]: arr };
            });
          }
        )
        .subscribe((status, err) => {
          if (status === "SUBSCRIBED") {
            console.log("[msgs] realtime subscribed for room", rid);
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            console.warn("[msgs] realtime error for room", rid, err);
          }
        });
      msgChsRef.current[rid] = ch;
    });
    return () => {};
  }, [myRoomIds, user]);

  useEffect(() => {
    if (!user) return;
    const sb = getSupabase();
    const allMsgIds = Object.values(messagesByRoom).flat().map((m) => m.id);
    if (allMsgIds.length === 0) return;
    const missing = allMsgIds.filter((id) => !(id in reactionsByMsg));
    if (missing.length === 0) return;
    sb
      .from("message_reactions")
      .select("*")
      .in("message_id", missing.slice(0, 200))
      .then(({ data }) => {
        if (!data) return;
        setReactionsByMsg((prev) => {
          const next = { ...prev };
          (data as Reaction[]).forEach((r) => {
            (next[r.message_id] = next[r.message_id] || []).push(r);
          });
          return next;
        });
      });
  }, [messagesByRoom, user, reactionsByMsg]);

  useEffect(() => {
    if (!user) return;
    const sb = getSupabase();
    const ch = sb
      .channel("reactions-watch")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "message_reactions" },
        (payload: any) => {
          const r = (payload.new ?? payload.old) as Reaction;
          if (!r || !r.message_id) return;
          setReactionsByMsg((prev) => {
            // Composite PK: (message_id, user_id, emoji). Filter by that.
            const arr = (prev[r.message_id] || []).filter(
              (x) =>
                !(x.message_id === r.message_id &&
                  x.user_id === r.user_id &&
                  x.emoji === r.emoji)
            );
            if (payload.eventType !== "DELETE" && payload.new) {
              arr.push(r);
            }
            return { ...prev, [r.message_id]: arr };
          });
        }
      )
      .subscribe();
    return () => {
      ch.unsubscribe();
    };
  }, [user]);

  // ------------------------------------------------------------
  // Typing indicators (broadcast)
  // ------------------------------------------------------------
  useEffect(() => {
    if (!user) return;
    const sb = getSupabase();
    Object.keys(typingChsRef.current).forEach((rid) => {
      if (!myRoomIds.includes(rid)) {
        typingChsRef.current[rid]?.unsubscribe?.();
        delete typingChsRef.current[rid];
      }
    });
    myRoomIds.forEach((rid) => {
      if (typingChsRef.current[rid]) return;
      const ch = sb.channel(`typing:${rid}`, {
        config: { broadcast: { ack: false }, presence: { key: user.id } },
      });
      ch.on("broadcast", { event: "typing" }, ({ payload }: any) => {
        if (!payload?.user_id || payload.user_id === user.id) return;
        setTypingByRoom((prev) => {
          const arr = prev[rid] ? [...prev[rid]] : [];
          if (!arr.includes(payload.user_id)) arr.push(payload.user_id);
          return { ...prev, [rid]: arr };
        });
        // auto-clear after 4s
        clearTimeout(typingTimers.current[`${rid}:${payload.user_id}`]);
        typingTimers.current[`${rid}:${payload.user_id}`] = setTimeout(() => {
          setTypingByRoom((prev) => {
            const arr = (prev[rid] || []).filter((id) => id !== payload.user_id);
            return { ...prev, [rid]: arr };
          });
        }, 4000);
      });
      ch.subscribe();
      typingChsRef.current[rid] = ch;
    });
    return () => {};
  }, [myRoomIds, user]);

  const setTyping = useCallback(
    (roomId: string) => {
      const ch = typingChsRef.current[roomId];
      if (!ch || !user) return;
      ch.send({
        type: "broadcast",
        event: "typing",
        payload: { user_id: user.id, ts: Date.now() },
      }).catch(() => {});
    },
    [user]
  );

  // ------------------------------------------------------------
  // Incoming call invites (broadcast on a user-keyed channel)
  // ------------------------------------------------------------
  useEffect(() => {
    if (!user) {
      setIncomingCall(null);
      return;
    }
    const sb = getSupabase();
    invitesChRef.current?.unsubscribe?.();
    const ch = sb.channel(`calls:inbox:${user.id}`, {
      config: { broadcast: { ack: false } },
    });
    ch.on("broadcast", { event: "signal" }, ({ payload }: any) => {
      if (payload?.type === "invite" && payload.to === user.id) {
        // Also push to CallManager so the accept() flow can find the call.
        void callManager.onIncomingInvite(payload).catch(() => {});
        setIncomingCall({
          callId: payload.callId,
          kind: payload.kind,
          from: payload.from,
          fromUsername: null,
          fromAvatarColor: null,
        });
        // Fetch caller info lazily
        sb
          .from("profiles")
          .select("*")
          .eq("id", payload.from)
          .maybeSingle()
          .then(({ data }) => {
            if (data) {
              setIncomingCall((cur) =>
                cur && cur.callId === payload.callId
                  ? {
                      ...cur,
                      fromUsername: (data as Profile).username,
                      fromAvatarColor: (data as Profile).avatar_color,
                    }
                  : cur
              );
              setProfiles((p) => ({ ...p, [data.id]: data as Profile }));
            }
          });
      } else if (payload?.type === "cancel" || payload?.type === "hangup") {
        setIncomingCall((cur) =>
          cur && cur.callId === payload.callId ? null : cur
        );
      } else if (payload?.type === "reject") {
        // Caller side: callee rejected our invite.
        if (
          callManager.getState().callId === payload.callId &&
          callManager.getState().phase === "inviting"
        ) {
          void callManager.reject().catch(() => {});
        }
      } else if (payload?.type === "accept") {
        // Callee side: we sent `accept`, no-op (we already transitioned
        // to connecting on the local accept() path).
      }
    });
    ch.subscribe((status, err) => {
      if (status === "SUBSCRIBED") {
        console.log("[invites] inbox subscribed for", user.id);
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        console.warn("[invites] inbox error", err);
      }
    });
    invitesChRef.current = ch;
    return () => {
      invitesChRef.current?.unsubscribe?.();
    };
  }, [user]);

  // ------------------------------------------------------------
  // Call logs subscription
  // ------------------------------------------------------------
  useEffect(() => {
    if (!user) return;
    const sb = getSupabase();
    // initial load
    sb
      .from("call_logs")
      .select("*")
      .or(`caller_id.eq.${user.id},callee_id.eq.${user.id}`)
      .order("started_at", { ascending: false })
      .limit(50)
      .then(({ data }) => {
        if (data) setCallLogs(data as CallLog[]);
      });
    callLogChRef.current?.unsubscribe?.();
    const ch = sb
      .channel("call_logs-watch")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "call_logs" },
        (payload: any) => {
          const row = payload.new as CallLog;
          if (!row) return;
          // Schema only stores `started_by`. We always include logs
          // where the current user is a member of the room — the RLS
          // policy on call_logs only returns rows the user can see
          // anyway, so this filter is just defensive.
          if (row.started_by !== user.id) {
            // Include if this user is the other participant of the
            // call (i.e. they're a member of the same room).
            const ok = Object.values(roomMembersByRoom).some(
              (ids) => ids.includes(row.started_by) && ids.includes(user.id)
            );
            if (!ok) return;
          }
          setCallLogs((prev) => {
            const idx = prev.findIndex((c) => c.id === row.id);
            if (idx >= 0) {
              const next = prev.slice();
              next[idx] = row;
              return next;
            }
            return [row, ...prev].slice(0, 50);
          });
        }
      )
      .subscribe();
    callLogChRef.current = ch;
    return () => {
      callLogChRef.current?.unsubscribe?.();
    };
  }, [user]);

  // ------------------------------------------------------------
  // Auth actions
  // ------------------------------------------------------------
  const signIn = useCallback(async (email: string, password: string) => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      if (!getStoredConfig()) {
        setAuthError(
          "Backend not configured. The operator of this deployment needs to set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in the .env file before building."
        );
        return;
      }
      const sb = getSupabase();
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) setAuthError(error.message);
    } catch (e: any) {
      setAuthError(e?.message || "Could not reach the backend.");
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const signUp = useCallback(
    async (email: string, password: string, username: string) => {
      setAuthLoading(true);
      setAuthError(null);
      try {
        if (!getStoredConfig()) {
          setAuthError(
            "Backend not configured. The operator of this deployment needs to set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in the .env file before building."
          );
          return;
        }
        const sb = getSupabase();
        const { error } = await sb.auth.signUp({
          email,
          password,
          options: { data: { username } },
        });
        if (error) {
          setAuthError(error.message);
        }
      } catch (e: any) {
        setAuthError(e?.message || "Could not reach the backend.");
      } finally {
        setAuthLoading(false);
      }
    },
    []
  );

  const signOut = useCallback(async () => {
    try {
      const sb = getSupabase();
      await sb.auth.signOut();
    } catch (e) {
      console.warn(e);
    }
  }, []);

  const setMyStatus = useCallback(
    async (s: PresenceStatus) => {
      if (!user) return;
      const sb = getSupabase();
      await sb.from("profiles").update({ status: s }).eq("id", user.id);
      const ch = presenceChRef.current;
      if (ch) {
        try {
          await ch.track({ status: s, online_at: new Date().toISOString() });
        } catch {}
      }
      setProfile((p) => (p ? { ...p, status: s } : p));
    },
    [user]
  );

  // ------------------------------------------------------------
  // Channel / DM actions
  // ------------------------------------------------------------
  const createChannel = useCallback(
    async (name: string, isPrivate: boolean) => {
      if (!user) return null;
      const sb = getSupabase();
      // The schema's `handle_new_room()` trigger auto-inserts the
      // creator as a member, so we don't need to do it here.
      const { data: room, error } = await sb
        .from("rooms")
        .insert({
          kind: "channel",
          name,
          is_private: isPrivate,
          created_by: user.id,
        })
        .select("*")
        .single();
      if (error || !room) {
        console.warn("[createChannel]", error?.message);
        return null;
      }
      await refreshRoomsAndMembers();
      return room as Room;
    },
    [user, refreshRoomsAndMembers]
  );

  const openOrCreateDM = useCallback(
    async (otherUserId: string) => {
      if (!user || user.id === otherUserId) return null;
      const sb = getSupabase();

      // Look for an existing DM. The schema RLS allows us to see a DM
      // only if we're a member, so we can detect an existing one by
      // looking for a room where (a) we are a member and (b) the other
      // user is also a member and (c) kind='dm'.
      const { data: myMemberships } = await sb
        .from("room_members")
        .select("room_id")
        .eq("user_id", user.id);
      const myRoomIds = (myMemberships || []).map(
        (m: any) => m.room_id as string
      );
      if (myRoomIds.length > 0) {
        const { data: dmCandidates } = await sb
          .from("rooms")
          .select("*")
          .eq("kind", "dm")
          .in("id", myRoomIds);
        for (const r of (dmCandidates || []) as Room[]) {
          // Check if other user is also a member.
          const { data: others } = await sb
            .from("room_members")
            .select("user_id")
            .eq("room_id", r.id)
            .eq("user_id", otherUserId);
          if (others && others.length > 0) {
            await refreshRoomsAndMembers();
            return r;
          }
        }
      }

      // Otherwise create one. The schema's `handle_new_room()` trigger
      // auto-adds the creator as a member. We then add the other user
      // directly (RLS allows it because DM creators can add other
      // participants per the policy).
      const { data: otherProfile } = await sb
        .from("profiles")
        .select("display_name, username")
        .eq("id", otherUserId)
        .maybeSingle();
      const dmName =
        otherProfile?.display_name ||
        otherProfile?.username ||
        "Direct message";

      const { data: room, error: roomErr } = await sb
        .from("rooms")
        .insert({
          kind: "dm",
          name: dmName,
          is_private: true,
          created_by: user.id,
        })
        .select("*")
        .single();
      if (roomErr || !room) {
        console.warn("[openOrCreateDM]", roomErr?.message);
        return null;
      }

      // Add the other user as a member (RLS allows DM creator to do this).
      const { error: memberErr } = await sb
        .from("room_members")
        .insert({ room_id: room.id, user_id: otherUserId });
      if (memberErr) {
        console.warn("[openOrCreateDM] add other:", memberErr.message);
      }

      await refreshRoomsAndMembers();
      return room as Room;
    },
    [user, refreshRoomsAndMembers]
  );

  const inviteToChannel = useCallback(
    async (roomId: string, userId: string) => {
      const sb = getSupabase();
      await sb.from("room_members").insert({ room_id: roomId, user_id: userId });
      await refreshRoomsAndMembers();
    },
    [refreshRoomsAndMembers]
  );

  const leaveRoom = useCallback(
    async (roomId: string) => {
      if (!user) return;
      const sb = getSupabase();
      await sb.from("room_members").delete().eq("room_id", roomId).eq("user_id", user.id);
      await refreshRoomsAndMembers();
      setActiveRoomId((cur) => (cur === roomId ? null : cur));
    },
    [user, refreshRoomsAndMembers]
  );

  // ------------------------------------------------------------
  // Message actions
  // ------------------------------------------------------------
  const sendMessage = useCallback(
    async (body: string, replyTo?: string | null) => {
      if (!user || !activeRoomId) return;
      const trimmed = body.trim();
      if (!trimmed) return;
      const sb = getSupabase();
      // Schema column is `author_id`, NOT `user_id` (NOT NULL).
      const { error } = await sb.from("messages").insert({
        room_id: activeRoomId,
        author_id: user.id,
        body: trimmed,
        reply_to: replyTo ?? null,
      });
      if (error) {
        console.warn("[sendMessage]", error.message);
      } else {
        // Optimistically append the message locally so the sender
        // sees it immediately even before the realtime broadcast
        // round-trips back to them. The temp id is `local-<ts>` so
        // the realtime handler can replace it with the real row.
        const optimisticId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        setMessagesByRoom((prev) => {
          const arr = prev[activeRoomId] ? [...prev[activeRoomId]] : [];
          arr.push({
            id: optimisticId,
            room_id: activeRoomId,
            author_id: user.id,
            body: trimmed,
            reply_to: replyTo ?? null,
            edited_at: null,
            created_at: new Date().toISOString(),
          });
          return { ...prev, [activeRoomId]: arr };
        });
      }
    },
    [user, activeRoomId]
  );

  const editMessage = useCallback(
    async (id: string, body: string) => {
      const sb = getSupabase();
      const { error } = await sb
        .from("messages")
        .update({ body, edited_at: new Date().toISOString() })
        .eq("id", id);
      if (error) console.warn("[editMessage]", error.message);
    },
    []
  );

  const deleteMessage = useCallback(async (id: string) => {
    const sb = getSupabase();
    const { error } = await sb.from("messages").delete().eq("id", id);
    if (error) console.warn("[deleteMessage]", error.message);
  }, []);

  const toggleReaction = useCallback(
    async (messageId: string, emoji: string) => {
      if (!user) return;
      const sb = getSupabase();
      const existing = (reactionsByMsg[messageId] || []).find(
        (r) => r.user_id === user.id && r.emoji === emoji
      );
      // Schema composite PK: (message_id, user_id, emoji). Delete by
      // that combo, not by an `id` column (which doesn't exist).
      if (existing) {
        await sb
          .from("message_reactions")
          .delete()
          .eq("message_id", messageId)
          .eq("user_id", user.id)
          .eq("emoji", emoji);
      } else {
        await sb
          .from("message_reactions")
          .insert({ message_id: messageId, user_id: user.id, emoji });
      }
    },
    [user, reactionsByMsg]
  );

  // ------------------------------------------------------------
  // Call log helper
  // ------------------------------------------------------------
  const logCall = useCallback(
    async (roomId: string, kind: CallKind, status: CallStatus) => {
      if (!user) return;
      const sb = getSupabase();
      // 1) Persist call_logs row for the history panel.
      const { data, error } = await sb
        .from("call_logs")
        .insert({
          room_id: roomId,
          started_by: user.id,
          kind,
          status,
          started_at: new Date().toISOString(),
          ended_at: status === "completed" ? null : new Date().toISOString(),
        })
        .select("*")
        .single();
      if (error) {
        console.warn("[logCall]", error.message);
      }
      void data;

      // 2) Insert a system-style message in the chat so both sides
      // see the call event inline in the message list. This shows
      // the call kind (audio/video) and outcome.
      const icon = kind === "video" ? "📹" : "📞";
      const label = kind === "video" ? "Video" : "Audio";
      const body =
        status === "completed"
          ? `${icon} ${label} call`
          : status === "missed"
          ? `${icon} Missed ${label.toLowerCase()} call`
          : status === "rejected"
          ? `${icon} Declined ${label.toLowerCase()} call`
          : `${icon} ${label} call`;
      const { error: msgErr } = await sb.from("messages").insert({
        room_id: roomId,
        author_id: user.id,
        body,
        reply_to: null,
      });
      if (msgErr) {
        console.warn("[logCall] system message:", msgErr.message);
      }
    },
    [user]
  );

  const clearIncomingCall = useCallback(() => setIncomingCall(null), []);

  return {
    config,
    isConfigured,
    hasRuntimeOverride: hasRuntimeOverride(),
    isConnecting,
    connectionError,
    user,
    profile,
    authLoading,
    authError,
    rooms,
    members,
    roomMembersByRoom,
    profiles,
    messages: messagesByRoom,
    reactions: reactionsByMsg,
    typing: typingByRoom,
    presence,
    callLogs,
    activeRoomId,
    setActiveRoomId,
    incomingCall,
    clearIncomingCall,
    connect,
    disconnect,
    signIn,
    signUp,
    signOut,
    setMyStatus,
    createChannel,
    openOrCreateDM,
    inviteToChannel,
    leaveRoom,
    sendMessage,
    editMessage,
    deleteMessage,
    toggleReaction,
    setTyping,
    logCall,
  };
}
