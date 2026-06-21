import { createClient, SupabaseClient } from "@supabase/supabase-js";

/**
 * Supabase configuration.
 *
 * Credentials are read from build-time env vars (`.env` file or Vercel
 * project settings). The same env vars power the auth, realtime
 * postgres_changes, presence, broadcast signaling, and (optionally) an
 * Edge Function call relay.
 */

const URL_KEY = "mex.supabase.url";
const KEY_KEY = "mex.supabase.key";

function readEnvConfig(): { url: string; anonKey: string } | null {
  // Vite injects import.meta.env at build time.
  const env = (import.meta as any).env ?? {};
  const url = (env.VITE_SUPABASE_URL as string | undefined)?.trim();
  const key = (env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();
  if (!url || !key) return null;
  if (!/^https:\/\//i.test(url)) return null;
  if (url.includes("your-project-ref")) return null; // .env.example placeholder
  if (key.length < 30) return null;
  return { url: url.replace(/\/+$/, ""), anonKey: key };
}

export function getStoredConfig(): { url: string; anonKey: string } | null {
  const url = localStorage.getItem(URL_KEY);
  const anonKey = localStorage.getItem(KEY_KEY);
  if (url && anonKey) return { url, anonKey };
  return readEnvConfig();
}

export function hasStoredConfig(): boolean {
  return getStoredConfig() !== null;
}

export function saveConfig(url: string, anonKey: string) {
  localStorage.setItem(URL_KEY, url.trim().replace(/\/+$/, ""));
  localStorage.setItem(KEY_KEY, anonKey.trim());
  resetSupabase();
}

export function clearConfig() {
  localStorage.removeItem(URL_KEY);
  localStorage.removeItem(KEY_KEY);
  resetSupabase();
}

export function hasRuntimeOverride(): boolean {
  return !!(localStorage.getItem(URL_KEY) && localStorage.getItem(KEY_KEY));
}

export function purgeStaleConfig() {
  try {
    const url = localStorage.getItem(URL_KEY);
    const key = localStorage.getItem(KEY_KEY);
    const bad =
      !url ||
      !key ||
      url.trim() === "" ||
      key.trim() === "" ||
      url.includes("your-project-ref") ||
      key.length < 30;
    if (bad) {
      localStorage.removeItem(URL_KEY);
      localStorage.removeItem(KEY_KEY);
    }
  } catch {}
}

let _client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (_client) return _client;
  const cfg = getStoredConfig();
  if (!cfg) {
    throw new Error(
      "Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in your .env file before building."
    );
  }
  _client = createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
    realtime: {
      params: { eventsPerSecond: 20 },
    },
    global: {
      headers: { "x-application-name": getAppName() },
    },
  });
  return _client;
}

export function resetSupabase() {
  _client = null;
}

export async function testConnection(
  url: string,
  anonKey: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const trimmed = url.trim().replace(/\/+$/, "");
    const probe = createClient(trimmed, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await probe.auth.getSession();
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: e?.message || "Unknown error" };
  }
}

/* -------------------------------------------------------------------------- */
/*  Branding & helpers                                                         */
/* -------------------------------------------------------------------------- */

/** App name shown in the UI. Defaults to "Mex". */
export function getAppName(): string {
  const env = (import.meta as any).env ?? {};
  const name = (env.VITE_APP_NAME as string | undefined)?.trim();
  return name && name.length > 0 ? name : "Mex";
}

/**
 * Optional call-signaling relay URL. If set, the CallManager will POST
 * signaling envelopes to this Supabase Edge Function (which can do server-
 * side fanout, moderation, recording hooks, etc.). If unset, signaling
 * falls back to Supabase Realtime broadcast channels directly.
 */
export function getCallRelayUrl(): string | null {
  const env = (import.meta as any).env ?? {};
  const url = (env.VITE_CALL_RELAY_URL as string | undefined)?.trim();
  if (!url) return null;
  if (!/^https:\/\//i.test(url)) return null;
  if (url.includes("your-project-ref")) return null;
  return url.replace(/\/+$/, "");
}

/* -------------------------------------------------------------------------- */
/*  ICE servers                                                                */
/* -------------------------------------------------------------------------- */

export function getIceServers(): RTCIceServer[] {
  const env = (import.meta as any).env ?? {};
  const envTurnUrl = env.VITE_TURN_URL as string | undefined;
  const envTurnUser = env.VITE_TURN_USERNAME as string | undefined;
  const envTurnCred = env.VITE_TURN_CREDENTIAL as string | undefined;

  const servers: RTCIceServer[] = [
    // === STUN servers (direct connection) ===
    // Used to discover the peer's public IP for direct connections.
    // Works for ~80% of networks (any non-symmetric NAT).
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
    { urls: "stun:stun.miwifi.com:3478" },
    { urls: "stun:stun.nextcloud.com:3478" },
  ];

  // === TURN servers (relay fallback) ===
  // Required when both peers are behind symmetric NAT (typical on
  // mobile carriers). We list MULTIPLE TURN providers so if one
  // fails the browser can fall back to another.
  const turnServers: RTCIceServer[] = [];

  if (envTurnUrl && envTurnUser && envTurnCred) {
    // Operator-supplied TURN (highest priority — set VITE_TURN_URL,
    // VITE_TURN_USERNAME, VITE_TURN_CREDENTIAL).
    turnServers.push({
      urls: envTurnUrl,
      username: envTurnUser,
      credential: envTurnCred,
    });
  }

  // Open Relay Project — free public TURN. Multiple transports so
  // the browser can pick whichever is reachable.
  turnServers.push({
    urls: [
      "turn:openrelay.metered.ca:80",
      "turn:openrelay.metered.ca:443",
      "turn:openrelay.metered.ca:443?transport=tcp",
    ],
    username: "openrelayproject",
    credential: "openrelayproject",
  });

  // Twilio's free STUN/TURN (no signup required for STUN; TURN needs
  // account but is rock-solid). We only use STUN here as a fallback.
  turnServers.push({
    urls: "turn:global.turn.twilio.com:3478?transport=udp",
    username: "openrelayproject",
    credential: "openrelayproject",
  });

  // Append all TURN servers after STUN ones — browsers prefer the
  // order listed.
  servers.push(...turnServers);
  return servers;
}
