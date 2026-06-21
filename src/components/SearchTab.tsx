import { useEffect, useState } from "react";
import { Search, X, MessageSquarePlus } from "lucide-react";
import { getSupabase } from "../lib/supabase";
import type { Profile } from "../types";
import { Avatar } from "./Avatar";

interface Props {
  open: boolean;
  onClose: () => void;
  me: { id: string };
  onStartDM: (userId: string) => Promise<unknown> | unknown;
  existingProfiles: Record<string, Profile>;
}

export function SearchTab({ open, onClose, me, onStartDM, existingProfiles }: Props) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const trimmed = q.trim();
    if (!trimmed) {
      setResults(Object.values(existingProfiles).filter((p) => p.id !== me.id).slice(0, 30));
      return;
    }
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const sb = getSupabase();
        const { data } = await sb
          .from("profiles")
          .select("*")
          .or(`username.ilike.%${trimmed}%,email.ilike.%${trimmed}%`)
          .neq("id", me.id)
          .limit(40);
        if (!cancelled) setResults((data ?? []) as Profile[]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, open, me.id, existingProfiles]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-white/10 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/5 px-5 py-4">
          <h3 className="text-base font-semibold text-white">Find people</h3>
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
              placeholder="Search username or email…"
              className="w-full rounded-xl border border-white/10 bg-slate-950/50 py-2.5 pl-9 pr-3 text-sm text-white placeholder-slate-500 outline-none focus:border-violet-400/60 focus:ring-2 focus:ring-violet-400/20"
            />
          </div>
          <div className="max-h-96 space-y-1 overflow-y-auto pr-1">
            {loading && (
              <div className="px-2 py-6 text-center text-sm text-slate-500">Searching…</div>
            )}
            {!loading && results.length === 0 && (
              <div className="px-2 py-6 text-center text-sm text-slate-500">
                No users match "{q.trim()}".
              </div>
            )}
            {!loading &&
              results.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    Promise.resolve(onStartDM(p.id)).then(() => onClose());
                  }}
                  className="flex w-full items-center gap-3 rounded-xl border border-transparent px-2 py-2 text-left transition hover:border-white/5 hover:bg-white/[0.03]"
                >
                  <Avatar
                    name={p.username}
                    color={p.avatar_color}
                    size="md"
                    status={p.status}
                    showStatus
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-white">{p.username}</div>
                    <div className="truncate text-[11px] text-slate-500">{p.email}</div>
                  </div>
                  <span className="flex items-center gap-1.5 rounded-md bg-violet-500/15 px-2 py-1 text-[11px] text-violet-200">
                    <MessageSquarePlus className="h-3 w-3" /> Message
                  </span>
                </button>
              ))}
          </div>
        </div>
      </div>
    </div>
  );
}
