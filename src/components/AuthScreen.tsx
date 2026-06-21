import { useState } from "react";
import { Loader2, Lock, Mail, User as UserIcon, LogIn, UserPlus, Database, CheckCircle2 } from "lucide-react";
import { getAppName, hasStoredConfig } from "../lib/supabase";

interface Props {
  onSignIn: (email: string, password: string) => Promise<void>;
  onSignUp: (email: string, password: string, username: string) => Promise<void>;
  loading: boolean;
  error: string | null;
}

export function AuthScreen({ onSignIn, onSignUp, loading, error }: Props) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "signin") {
      onSignIn(email, password);
    } else {
      onSignUp(email, password, username);
    }
  };

  const configured = hasStoredConfig();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-slate-950 p-4">
      {/* Animated aurora background */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -left-32 top-1/4 h-[36rem] w-[36rem] rounded-full bg-violet-600/30 blur-[140px] animate-[pulse_8s_ease-in-out_infinite]" />
        <div className="absolute -right-32 top-1/2 h-[36rem] w-[36rem] rounded-full bg-fuchsia-600/20 blur-[140px] animate-[pulse_10s_ease-in-out_infinite]" />
        <div className="absolute bottom-0 left-1/2 h-[36rem] w-[36rem] -translate-x-1/2 rounded-full bg-indigo-600/30 blur-[140px] animate-[pulse_12s_ease-in-out_infinite]" />
      </div>

      <div className="relative w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500 via-indigo-500 to-fuchsia-500 shadow-lg shadow-violet-500/30">
            <span className="text-xl font-bold text-white">M</span>
          </div>
          <div>
            <div className="text-2xl font-semibold tracking-tight text-white">{getAppName()}</div>
            <div className="text-xs text-slate-400">Modern chat + calls</div>
          </div>
        </div>

        <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-7 shadow-2xl backdrop-blur-xl">
          <div className="mb-5 flex rounded-xl bg-white/5 p-1">
            <button
              onClick={() => setMode("signin")}
              className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium transition ${
                mode === "signin"
                  ? "bg-gradient-to-r from-violet-500 to-indigo-500 text-white shadow"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              Sign in
            </button>
            <button
              onClick={() => setMode("signup")}
              className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium transition ${
                mode === "signup"
                  ? "bg-gradient-to-r from-violet-500 to-indigo-500 text-white shadow"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              Create account
            </button>
          </div>

          <form onSubmit={submit} className="space-y-3.5">
            {mode === "signup" && (
              <div className="relative">
                <UserIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  placeholder="Username"
                  className="w-full rounded-xl border border-white/10 bg-slate-950/50 py-3 pl-10 pr-3 text-sm text-white placeholder-slate-500 outline-none focus:border-violet-400/60 focus:ring-2 focus:ring-violet-400/20"
                />
              </div>
            )}
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                type="email"
                required
                placeholder="you@example.com"
                className="w-full rounded-xl border border-white/10 bg-slate-950/50 py-3 pl-10 pr-3 text-sm text-white placeholder-slate-500 outline-none focus:border-violet-400/60 focus:ring-2 focus:ring-violet-400/20"
              />
            </div>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                type="password"
                required
                minLength={6}
                placeholder="Password (min 6 chars)"
                className="w-full rounded-xl border border-white/10 bg-slate-950/50 py-3 pl-10 pr-3 text-sm text-white placeholder-slate-500 outline-none focus:border-violet-400/60 focus:ring-2 focus:ring-violet-400/20"
              />
            </div>

            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm leading-relaxed text-rose-200">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="group flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-500 via-indigo-500 to-fuchsia-500 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-violet-500/30 transition hover:shadow-violet-500/50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : mode === "signin" ? (
                <LogIn className="h-4 w-4" />
              ) : (
                <UserPlus className="h-4 w-4" />
              )}
              {mode === "signin" ? "Sign in" : "Create account"}
            </button>
          </form>

          <div className="mt-5 border-t border-white/5 pt-4">
            <div className="flex items-center justify-center gap-2 text-[11px] text-slate-500">
              {configured ? (
                <>
                  <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                  <span>Connected to Supabase</span>
                </>
              ) : (
                <>
                  <Database className="h-3 w-3 text-amber-400" />
                  <span>Backend not configured — sign-in is disabled</span>
                </>
              )}
            </div>
            <p className="mt-2 text-center text-[10px] leading-relaxed text-slate-600">
              By continuing you agree to Mex's terms. Your data lives in the
              Supabase project configured for this deployment.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
