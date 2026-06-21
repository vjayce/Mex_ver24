import { useState } from "react";
import { Lock, X, Hash } from "lucide-react";

interface Props {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string, isPrivate: boolean) => Promise<void>;
}

export function NewChannelModal({ open, onClose, onCreate }: Props) {
  const [name, setName] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-white/10 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/5 px-5 py-4">
          <h3 className="text-base font-semibold text-white">Create a channel</h3>
          <button onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-white/5 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const n = name.trim().toLowerCase().replace(/\s+/g, "-");
            if (!n || busy) return;
            setBusy(true);
            try {
              await onCreate(n, isPrivate);
              setName("");
              setIsPrivate(false);
              onClose();
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-4 p-5"
        >
          <div className="space-y-1.5">
            <label className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Channel name
            </label>
            <div className="relative">
              {isPrivate ? (
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              ) : (
                <Hash className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              )}
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. product-team"
                className="w-full rounded-xl border border-white/10 bg-slate-950/50 py-2.5 pl-9 pr-3 text-sm text-white placeholder-slate-500 outline-none focus:border-violet-400/60 focus:ring-2 focus:ring-violet-400/20"
              />
            </div>
            <p className="text-[11px] text-slate-500">
              Lowercase, dashes allowed. You can rename later.
            </p>
          </div>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/5 bg-white/[0.02] p-3">
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(e) => setIsPrivate(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-white/20 bg-slate-950 text-violet-500 focus:ring-violet-400"
            />
            <div>
              <div className="text-sm font-medium text-white">Make private</div>
              <div className="text-xs text-slate-400">
                Only invited members can see and join this channel.
              </div>
            </div>
          </label>
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="w-full rounded-xl bg-gradient-to-r from-violet-500 to-indigo-500 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-violet-500/20 transition hover:shadow-violet-500/40 disabled:opacity-50"
          >
            {busy ? "Creating…" : "Create channel"}
          </button>
        </form>
      </div>
    </div>
  );
}
