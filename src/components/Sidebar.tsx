import { useMemo, useState } from "react";
import { Hash, Lock, Plus, Search, MessageSquare, LogOut, Settings, User } from "lucide-react";
import type { Profile, Room, RoomMember } from "../types";
import { Avatar } from "./Avatar";
import { getAppName } from "../lib/supabase";

interface Props {
  me: { id: string } | null;
  profile: Profile | null;
  rooms: Room[];
  members: RoomMember[];
  profiles: Record<string, Profile>;
  presence: Record<string, string>;
  activeRoomId: string | null;
  onSelectRoom: (id: string) => void;
  onNewChannel: () => void;
  onOpenDM: (userId: string) => Promise<unknown> | unknown;
  onSignOut: () => void;
  onOpenSettings: () => void;
  onOpenSearch: () => void;
}

export function Sidebar({
  me,
  profile,
  rooms,
  members,
  profiles,
  presence,
  activeRoomId,
  onSelectRoom,
  onNewChannel,
  onOpenDM,
  onSignOut,
  onOpenSettings,
  onOpenSearch,
}: Props) {
  const [q, setQ] = useState("");
  const channels = useMemo(() => rooms.filter((r) => r.kind === "channel"), [rooms]);
  const dms = useMemo(
    () =>
      rooms
        .filter((r) => r.kind === "dm")
        .map((r) => {
          const other = members.find(
            (m) => m.room_id === r.id && m.user_id !== me?.id
          );
          return { room: r, otherUserId: other?.user_id };
        })
        .filter((d) => !!d.otherUserId),
    [rooms, members, me]
  );

  const filteredChannels = channels.filter((c) =>
    (c.name ?? "").toLowerCase().includes(q.toLowerCase())
  );
  const filteredDMs = dms.filter((d) => {
    const p = d.otherUserId ? profiles[d.otherUserId] : null;
    return (p?.username ?? "").toLowerCase().includes(q.toLowerCase());
  });

  return (
    <div className="flex h-full flex-col bg-slate-950/60 backdrop-blur-xl">
      <div className="border-b border-white/5 p-4">
        <div className="mb-3 flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 via-indigo-500 to-fuchsia-500 text-sm font-bold text-white">
            M
          </div>
          <div className="flex-1">
            <div className="text-sm font-semibold tracking-tight text-white">{getAppName()}</div>
            <div className="text-[10px] text-slate-500">Real-time chat + calls</div>
          </div>
          <button
            onClick={onOpenSettings}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-white"
            aria-label="Settings"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search rooms…"
            className="w-full rounded-lg border border-white/5 bg-white/[0.03] py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 outline-none focus:border-violet-400/40 focus:ring-2 focus:ring-violet-400/20"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-4">
        <SectionHeader icon={<Search className="h-3.5 w-3.5" />} label="Find people" />
        <button
          onClick={onOpenSearch}
          className="mb-4 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-300 transition hover:bg-white/5"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-white/5">
            <Search className="h-3.5 w-3.5" />
          </span>
          Search all users…
        </button>

        <SectionHeader
          icon={<Hash className="h-3.5 w-3.5" />}
          label="Channels"
          right={
            <button
              onClick={onNewChannel}
              className="rounded-md p-1 text-slate-400 transition hover:bg-white/5 hover:text-white"
              aria-label="New channel"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          }
        />
        <div className="mb-4 space-y-0.5">
          {filteredChannels.length === 0 && (
            <div className="px-3 py-2 text-xs text-slate-500">No channels yet.</div>
          )}
          {filteredChannels.map((c) => (
            <button
              key={c.id}
              onClick={() => onSelectRoom(c.id)}
              className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm transition ${
                activeRoomId === c.id
                  ? "bg-gradient-to-r from-violet-500/20 to-indigo-500/10 text-white"
                  : "text-slate-300 hover:bg-white/5"
              }`}
            >
              <span className="text-slate-500">
                {c.is_private ? <Lock className="h-3.5 w-3.5" /> : <Hash className="h-3.5 w-3.5" />}
              </span>
              <span className="flex-1 truncate text-left">{c.name ?? "(unnamed)"}</span>
            </button>
          ))}
        </div>

        <SectionHeader icon={<MessageSquare className="h-3.5 w-3.5" />} label="Direct messages" />
        <div className="space-y-0.5">
          {filteredDMs.length === 0 && (
            <div className="px-3 py-2 text-xs text-slate-500">
              No DMs. Open <em>Find people</em> to start one.
            </div>
          )}
          {filteredDMs.map(({ room, otherUserId }) => {
            const p = otherUserId ? profiles[otherUserId] : undefined;
            const status = (presence[otherUserId!] ?? p?.status ?? "offline") as
              | "online"
              | "away"
              | "offline";
            return (
              <button
                key={room.id}
                onClick={() => {
                  Promise.resolve(onOpenDM(otherUserId!)).then(() =>
                    onSelectRoom(room.id)
                  );
                }}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm transition ${
                  activeRoomId === room.id
                    ? "bg-gradient-to-r from-violet-500/20 to-indigo-500/10 text-white"
                    : "text-slate-300 hover:bg-white/5"
                }`}
              >
                <Avatar
                  name={p?.username ?? "?"}
                  color={p?.avatar_color ?? "#7c3aed"}
                  size="sm"
                  status={status}
                  showStatus
                />
                <span className="flex-1 truncate text-left">{p?.username ?? "Unknown"}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="border-t border-white/5 p-3">
        {profile && (
          <div className="flex items-center gap-2 rounded-xl bg-white/[0.03] p-2">
            <Avatar
              name={profile.username}
              color={profile.avatar_color}
              size="md"
              status={profile.status}
              showStatus
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-white">
                {profile.username}
              </div>
              <div className="truncate text-[11px] text-slate-500">{profile.email}</div>
            </div>
            <button
              onClick={onSignOut}
              className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-rose-300"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        )}
        {!profile && (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <User className="h-4 w-4" /> Loading profile…
          </div>
        )}
      </div>
    </div>
  );
}

function SectionHeader({
  icon,
  label,
  right,
}: {
  icon: React.ReactNode;
  label: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="mb-1 mt-3 flex items-center justify-between px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
      <span className="flex items-center gap-1.5">
        {icon}
        {label}
      </span>
      {right}
    </div>
  );
}
