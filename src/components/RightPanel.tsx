import { useState } from "react";
import { Phone, PhoneOff, PhoneIncoming, PhoneOutgoing, Video, X } from "lucide-react";
import type { CallLog, Profile } from "../types";
import { Avatar } from "./Avatar";

interface Props {
  open: boolean;
  onClose: () => void;
  logs: CallLog[];
  profiles: Record<string, Profile>;
  me: { id: string };
  /** room_id -> list of member user_ids in that room. Needed to derive
   * the "other" participant of a call_log (which only stores started_by). */
  roomMembersByRoom: Record<string, string[]>;
}

export function RightPanel({
  open,
  onClose,
  logs,
  profiles,
  me,
  roomMembersByRoom,
}: Props) {
  const [tab, setTab] = useState<"history" | "members">("history");
  if (!open) return null;
  return (
    <div className="fixed inset-y-0 right-0 z-40 w-full max-w-sm border-l border-white/5 bg-slate-950/95 shadow-2xl backdrop-blur-xl sm:w-96">
      <div className="flex items-center justify-between border-b border-white/5 px-4 py-3">
        <h3 className="text-sm font-semibold text-white">Room details</h3>
        <button
          onClick={onClose}
          className="rounded-md p-1.5 text-slate-400 hover:bg-white/5 hover:text-white"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex gap-1 border-b border-white/5 px-3 pt-2">
        <TabBtn active={tab === "history"} onClick={() => setTab("history")}>
          Call history
        </TabBtn>
        <TabBtn active={tab === "members"} onClick={() => setTab("members")}>
          Members
        </TabBtn>
      </div>
      <div className="h-[calc(100%-100px)] overflow-y-auto p-3">
        {tab === "history" && (
          <History
            logs={logs}
            profiles={profiles}
            me={me}
            roomMembersByRoom={roomMembersByRoom}
          />
        )}
        {tab === "members" && <Members profiles={Object.values(profiles)} />}
      </div>
    </div>
  );
}

function TabBtn({
  children,
  active,
  onClick,
}: {
  children: React.ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
        active
          ? "bg-white/10 text-white"
          : "text-slate-400 hover:bg-white/5 hover:text-white"
      }`}
    >
      {children}
    </button>
  );
}

function History({
  logs,
  profiles,
  me,
  roomMembersByRoom,
}: {
  logs: CallLog[];
  profiles: Record<string, Profile>;
  me: { id: string };
  roomMembersByRoom: Record<string, string[]>;
}) {
  if (logs.length === 0) {
    return (
      <div className="px-3 py-10 text-center text-sm text-slate-500">
        No calls yet. Try the phone icon in a DM header.
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {logs.map((c) => {
        // Schema records only `started_by`. The "other" user is anyone
        // else in the room (DMs have exactly 2 members; channels vary).
        const memberIds = roomMembersByRoom[c.room_id] ?? [];
        const otherId =
          c.started_by === me.id
            ? memberIds.find((id) => id !== me.id) ?? me.id
            : c.started_by;
        const p = profiles[otherId];
        const dir = c.started_by === me.id ? "outgoing" : "incoming";
        const Icon =
          c.status === "rejected"
            ? PhoneOff
            : c.status === "missed"
            ? PhoneOff
            : dir === "outgoing"
            ? PhoneOutgoing
            : PhoneIncoming;
        return (
          <div
            key={c.id}
            className="flex items-center gap-3 rounded-xl border border-white/5 bg-white/[0.02] p-3"
          >
            <Avatar
              name={p?.username ?? "?"}
              color={p?.avatar_color ?? "#7c3aed"}
              size="md"
              showStatus={false}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-sm font-medium text-white">
                  {p?.username ?? "Unknown"}
                </span>
                <span className="flex items-center gap-1 rounded-md bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-300">
                  {c.kind === "video" ? (
                    <Video className="h-2.5 w-2.5" />
                  ) : (
                    <Phone className="h-2.5 w-2.5" />
                  )}
                  {c.kind}
                </span>
              </div>
               <div className="mt-0.5 space-y-0.5 text-[11px] text-slate-500">
                 <div className="flex items-center gap-1.5">
                   <Icon className="h-3 w-3" />
                   <span className="capitalize">{c.status}</span>
                   {durationLabel(c) && (
                     <>
                       <span>·</span>
                       <span>{durationLabel(c)}</span>
                     </>
                   )}
                 </div>
                 <div className="flex items-center gap-1.5 pl-[18px] text-[10px] text-slate-600">
                   <span>📅</span>
                   <span>{formatDateTime(c.started_at)}</span>
                 </div>
               </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return `Today, ${time}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const sameYesterday =
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate();
  if (sameYesterday) return `Yesterday, ${time}`;
  return `${d.toLocaleDateString()} ${time}`;
}

function durationLabel(c: { started_at: string; ended_at: string | null }): string {
  if (!c.ended_at) return "";
  const ms = new Date(c.ended_at).getTime() - new Date(c.started_at).getTime();
  if (ms <= 0) return "";
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return m > 0 ? `${m}m ${sec}s` : `${sec}s`;
}

function Members({ profiles }: { profiles: Profile[] }) {
  if (profiles.length === 0) {
    return (
      <div className="px-3 py-10 text-center text-sm text-slate-500">No members.</div>
    );
  }
  return (
    <div className="space-y-1">
      {profiles.map((p) => (
        <div
          key={p.id}
          className="flex items-center gap-3 rounded-xl border border-transparent px-2 py-2 hover:border-white/5 hover:bg-white/[0.03]"
        >
          <Avatar
            name={p.username}
            color={p.avatar_color}
            size="sm"
            status={p.status}
            showStatus
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-white">{p.username}</div>
            <div className="truncate text-[11px] text-slate-500">{p.email}</div>
          </div>
        </div>
      ))}
    </div>
  );
}
