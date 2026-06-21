import { useState } from "react";
import { Circle, CircleDot, Database, X } from "lucide-react";
import { clearConfig, getStoredConfig, hasRuntimeOverride } from "../lib/supabase";
import type { PresenceStatus, Profile } from "../types";

interface Props {
  open: boolean;
  onClose: () => void;
  profile: Profile | null;
  onSetStatus: (s: PresenceStatus) => Promise<void>;
  onDisconnect: () => void;
  onSignOut: () => void;
  onConfigCleared: () => void;
}

export function SettingsModal({
  open,
  onClose,
  profile,
  onSetStatus,
  onDisconnect,
  onSignOut,
  onConfigCleared,
}: Props) {
  const cfg = getStoredConfig();
  const [busy, setBusy] = useState(false);
  if (!open) return null;

  const status = (profile?.status ?? "offline") as PresenceStatus;
  const hasOverride = hasRuntimeOverride();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-white/10 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/5 px-5 py-4">
          <h3 className="text-base font-semibold text-white">Settings</h3>
          <button
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-white/5 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-5 p-5">
          <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
              Presence
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(["online", "away", "offline"] as PresenceStatus[]).map((s) => (
                <button
                  key={s}
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onSetStatus(s);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm capitalize transition ${
                    status === s
                      ? "border-violet-400/50 bg-violet-500/15 text-white"
                      : "border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/10"
                  }`}
                >
                  {status === s ? (
                    <CircleDot className="h-3.5 w-3.5 text-violet-300" />
                  ) : (
                    <Circle className="h-3.5 w-3.5 text-slate-500" />
                  )}
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-white/5 bg-white/[0.02] p-3">
            <div className="flex items-center gap-2 text-xs">
              <Database className="h-3.5 w-3.5 text-slate-400" />
              <span className="font-semibold text-slate-200">Supabase</span>
              <span
                className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  hasOverride
                    ? "bg-amber-500/15 text-amber-300"
                    : "bg-emerald-500/15 text-emerald-300"
                }`}
              >
                {hasOverride ? "runtime override" : "env vars"}
              </span>
            </div>
            <div className="mt-1 truncate text-xs text-slate-400">{cfg?.url}</div>
            {hasOverride && (
              <button
                onClick={() => {
                  clearConfig();
                  onConfigCleared();
                }}
                className="mt-3 w-full rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-200 transition hover:bg-white/5"
              >
                Clear runtime override & use env vars
              </button>
            )}
          </div>

          <div className="space-y-2">
            <button
              onClick={onSignOut}
              className="w-full rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-200 transition hover:bg-white/5"
            >
              Sign out
            </button>
            <button
              onClick={onDisconnect}
              className="w-full rounded-xl border border-rose-500/30 px-4 py-2 text-sm text-rose-200 transition hover:bg-rose-500/10"
            >
              Reset session
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
