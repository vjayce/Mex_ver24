import { useMemo, useState } from "react";
import {
  Hash,
  Lock,
  Phone,
  Video,
  UserPlus,
  LogOut,
  MoreHorizontal,
  History,
} from "lucide-react";
import type { Profile, Room, RoomMember } from "../types";
import { Avatar } from "./Avatar";

interface Props {
  room: Room;
  me: { id: string };
  members: RoomMember[];
  profiles: Record<string, Profile>;
  presence: Record<string, string>;
  isDM: boolean;
  otherUser?: Profile | null;
  callDisabled?: boolean;
  onStartAudioCall: () => void;
  onStartVideoCall: () => void;
  onInvite: () => void;
  onLeave: () => void;
  onOpenHistory: () => void;
}

export function ChatHeader({
  room,
  me,
  members,
  profiles,
  presence,
  isDM,
  otherUser,
  callDisabled,
  onStartAudioCall,
  onStartVideoCall,
  onInvite,
  onLeave,
  onOpenHistory,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const memberProfiles = useMemo(() => {
    return members
      .filter((m) => m.room_id === room.id && m.user_id !== me.id)
      .map((m) => profiles[m.user_id])
      .filter(Boolean) as Profile[];
  }, [members, profiles, room.id, me.id]);

  const headerName = isDM ? otherUser?.username ?? "Direct message" : `# ${room.name ?? "channel"}`;
  const headerColor = isDM ? otherUser?.avatar_color ?? "#7c3aed" : "#7c3aed";
  // Resolve the OTHER user's presence by checking realtime presence map
  // FIRST, then fall back to profile.status, then "offline". This
  // ensures the avatar dot and the status text always agree.
  const otherPresence = isDM
    ? (presence[otherUser?.id ?? ""] as "online" | "away" | "offline" | undefined) ?? null
    : null;
  const resolvedStatus = isDM
    ? (otherPresence ?? otherUser?.status ?? "offline") as
        | "online"
        | "away"
        | "offline"
    : null;
  const headerStatus = isDM
    ? resolvedStatus ?? "offline"
    : `${memberProfiles.length} members`;

  return (
    <div className="relative border-b border-white/5 bg-slate-950/40 px-4 py-3 backdrop-blur-xl">
      <div className="flex items-center gap-3">
        {isDM ? (
          <Avatar
            name={otherUser?.username ?? "?"}
            color={headerColor}
            size="md"
            status={resolvedStatus ?? "offline"}
            showStatus
          />
        ) : (
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/5 text-slate-300">
            {room.is_private ? (
              <Lock className="h-5 w-5" />
            ) : (
              <Hash className="h-5 w-5" />
            )}
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-sm font-semibold text-white">{headerName}</h2>
            {isDM && otherUser && (
              <span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] text-slate-400">
                DM
              </span>
            )}
          </div>
          <div className="truncate text-[11px] text-slate-500">
            {isDM
              ? headerStatus === "online"
                ? "Online"
                : headerStatus === "away"
                ? "Away"
                : "Offline"
              : headerStatus}
          </div>
        </div>

        {isDM && otherUser && (
          <div className="flex items-center gap-1">
            <button
              onClick={onStartAudioCall}
              disabled={callDisabled}
              title="Start audio call"
              className="rounded-lg p-2 text-slate-300 transition hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Phone className="h-4 w-4" />
            </button>
            <button
              onClick={onStartVideoCall}
              disabled={callDisabled}
              title="Start video call"
              className="rounded-lg p-2 text-slate-300 transition hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Video className="h-4 w-4" />
            </button>
          </div>
        )}

        {!isDM && (
          <div className="flex items-center gap-1">
            <button
              onClick={onInvite}
              title="Add people"
              className="rounded-lg p-2 text-slate-300 transition hover:bg-white/5 hover:text-white"
            >
              <UserPlus className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="relative">
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className="rounded-lg p-2 text-slate-300 transition hover:bg-white/5 hover:text-white"
            aria-label="More"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
          {menuOpen && (
            <div
              className="absolute right-0 top-full z-30 mt-2 w-44 overflow-hidden rounded-xl border border-white/10 bg-slate-900 shadow-2xl"
              onMouseLeave={() => setMenuOpen(false)}
            >
              <button
                onClick={() => {
                  setMenuOpen(false);
                  onOpenHistory();
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-200 transition hover:bg-white/5"
              >
                <History className="h-4 w-4" /> Call history
              </button>
              {!isDM && (
                <button
                  onClick={() => {
                    setMenuOpen(false);
                    onLeave();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-rose-300 transition hover:bg-rose-500/10"
                >
                  <LogOut className="h-4 w-4" /> Leave channel
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
