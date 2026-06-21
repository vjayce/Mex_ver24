import { useMemo, useState } from "react";
import { Check, Search, UserPlus, X } from "lucide-react";
import type { Profile, RoomMember } from "../types";
import { Avatar } from "./Avatar";

interface Props {
  open: boolean;
  onClose: () => void;
  roomId: string;
  members: RoomMember[];
  profiles: Record<string, Profile>;
  me: { id: string };
  onInvite: (userId: string) => Promise<void>;
}

export function InviteMembersModal({ open, onClose, roomId, members, profiles, me, onInvite }: Props) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const candidates = useMemo(() => {
    const present = new Set(members.filter((m) => m.room_id === roomId).map((m) => m.user_id));
    return Object.values(profiles)
      .filter((p) => p.id !== me.id && !present.has(p.id))
      .filter((p) => (p.username ?? "").toLowerCase().includes(q.toLowerCase()));
  }, [profiles, members, roomId, me.id, q]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-white/10 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/5 px-5 py-4">
          <h3 className="text-base font-semibold text-white">Add people</h3>
          <button onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-white/5 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-4">
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by username…"
              className="w-full rounded-xl border border-white/10 bg-slate-950/50 py-2.5 pl-9 pr-3 text-sm text-white placeholder-slate-500 outline-none focus:border-violet-400/60 focus:ring-2 focus:ring-violet-400/20"
            />
          </div>
          <div className="max-h-80 space-y-1 overflow-y-auto pr-1">
            {candidates.length === 0 && (
              <div className="px-2 py-6 text-center text-sm text-slate-500">
                No users found.
              </div>
            )}
            {candidates.map((p) => (
              <button
                key={p.id}
                disabled={busy === p.id}
                onClick={async () => {
                  setBusy(p.id);
                  try {
                    await onInvite(p.id);
                  } finally {
                    setBusy(null);
                  }
                }}
                className="flex w-full items-center gap-3 rounded-xl border border-transparent px-2 py-2 text-left transition hover:border-white/5 hover:bg-white/[0.03] disabled:opacity-60"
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
                {busy === p.id ? (
                  <Check className="h-4 w-4 text-emerald-400" />
                ) : (
                  <UserPlus className="h-4 w-4 text-slate-400" />
                )}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
