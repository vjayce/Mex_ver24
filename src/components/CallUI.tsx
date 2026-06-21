import { useEffect, useMemo, useRef, useState } from "react";
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Video,
  VideoOff,
  Loader2,
  PhoneCall,
  AlertCircle,
  Volume2,
  VolumeX,
} from "lucide-react";
import { callManager } from "../lib/webrtc";
import { useCall } from "../hooks/useCall";
import { initials } from "../lib/profile";
import { toggleSpeakerphone as toggleSpk } from "../lib/callSounds";
import type { Profile } from "../types";

/**
 * Call UI — handles:
 *   - incoming ringing modal
 *   - outgoing ringing state (with cancel)
 *   - active call overlay with audio/video rendering
 *   - mute / camera / speakerphone toggles / hangup
 *   - error display (e.g. "Connection failed")
 */

interface Props {
  me: { id: string };
  activeRoom: { id: string; isDM: boolean; otherUserId?: string } | null;
  /** Used to write call_logs as the call progresses. Schema stores
   * only `started_by`; the "other" participant is derived at read time. */
  logCall: (
    roomId: string,
    kind: "audio" | "video",
    status: "completed" | "missed" | "rejected"
  ) => Promise<void>;
  incoming: {
    callId: string;
    kind: "audio" | "video";
    from: string;
    fromUsername?: string | null;
    fromAvatarColor?: string | null;
  } | null;
  clearIncoming: () => void;
  profiles: Record<string, Profile>;
}

export function CallUI({
  me,
  activeRoom,
  logCall,
  incoming,
  clearIncoming,
  profiles,
}: Props) {
  const call = useCall();
  const [callDuration, setCallDuration] = useState(0);

  // Forcing a re-render when stream identity changes (so <video>
  // ref-callbacks run again and pick up the new MediaStream).
  const [, force] = useState(0);
  useEffect(() => {
    return callManager.subscribeStreams(() => force((n) => n + 1));
  }, []);

  // Duration timer for the active call.
  useEffect(() => {
    if (call.phase !== "connected" || !call.startedAt) {
      setCallDuration(0);
      return;
    }
    const tick = () =>
      setCallDuration(
        Math.floor((Date.now() - (call.startedAt ?? Date.now())) / 1000)
      );
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [call.phase, call.startedAt]);

  const remoteProfile = useMemo<Profile | null>(() => {
    const id = call.remoteUserId;
    if (!id) return null;
    return profiles[id] ?? null;
  }, [call.remoteUserId, profiles]);

  const remoteName =
    remoteProfile?.username ?? call.remoteUsername ?? "Unknown";
  const remoteColor =
    remoteProfile?.avatar_color ?? call.remoteAvatarColor ?? "#7c3aed";

  // Log "active" exactly once per call id when we connect.
  const loggedActiveFor = useRef<string | null>(null);
  useEffect(() => {
    if (
      call.phase === "connected" &&
      call.callId &&
      activeRoom?.isDM &&
      activeRoom.otherUserId &&
      loggedActiveFor.current !== call.callId
    ) {
      loggedActiveFor.current = call.callId;
      logCall(activeRoom.id, call.kind, "completed");
    }
    if (call.phase === "idle") loggedActiveFor.current = null;
  }, [
    call.phase,
    call.callId,
    call.kind,
    activeRoom,
    logCall,
  ]);

  // Accept / reject handlers for the incoming ringing modal.
  const acceptIncoming = async () => {
    if (!incoming) return;
    clearIncoming();
    await callManager.accept({ me: { id: me.id } });
  };
  const rejectIncoming = async () => {
    if (!incoming) return;
    await callManager.reject(incoming.callId, incoming.from, "rejected");
    clearIncoming();
  };

  // Active call controls.
  const hangup = async () => {
    if (activeRoom?.isDM && activeRoom.otherUserId) {
      await logCall(activeRoom.id, call.kind, "completed");
    }
    await callManager.hangup();
  };
  const toggleMute = () => callManager.setMuted(!call.muted);
  const toggleCam = () => callManager.setCameraOff(!call.cameraOff);

  const [speakerphone, setSpeakerphoneState] = useState(true);
  const toggleSpeaker = () => {
    const next = toggleSpk();
    setSpeakerphoneState(next);
  };

  const showIncoming =
    !!incoming &&
    (call.phase === "ringing" ||
      call.phase === "idle" ||
      call.phase === "ended");
  const showActive =
    call.phase === "inviting" ||
    call.phase === "connecting" ||
    call.phase === "connected";
  const showError = call.phase === "ended" && call.errorMessage;

  return (
    <>
      {showIncoming && incoming && (
        <IncomingRing
          incoming={incoming}
          remoteName={
            profiles[incoming.from]?.username ?? incoming.fromUsername ?? "Unknown"
          }
          remoteColor={
            profiles[incoming.from]?.avatar_color ??
            incoming.fromAvatarColor ??
            "#7c3aed"
          }
          onAccept={acceptIncoming}
          onReject={rejectIncoming}
        />
      )}

      {showActive && (
        <CallOverlay
          phase={call.phase}
          kind={call.kind}
          remoteName={remoteName}
          remoteColor={remoteColor}
          muted={call.muted}
          cameraOff={call.cameraOff}
          duration={callDuration}
          localVersion={call.localStreamVersion}
          remoteVersion={call.remoteStreamVersion}
          hasLocalVideo={call.kind === "video" && !call.cameraOff}
          speakerphone={speakerphone}
          reconnecting={(call as any).reconnecting === true}
          reconnectAttempt={(call as any).reconnectAttempt as number | undefined}
          onHangup={hangup}
          onToggleMute={toggleMute}
          onToggleCam={toggleCam}
          onToggleSpeaker={toggleSpeaker}
        />
      )}

      {showError && <ErrorToast message={call.errorMessage || "Connection failed"} />}
    </>
  );
}

/* -------------------------------------------------------------------------- */

function IncomingRing({
  incoming,
  remoteName,
  remoteColor,
  onAccept,
  onReject,
}: {
  incoming: { kind: "audio" | "video" };
  remoteName: string;
  remoteColor: string;
  onAccept: () => void;
  onReject: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-md">
      <div className="relative w-full max-w-sm overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-b from-slate-900 to-slate-950 p-8 shadow-2xl">
        <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-violet-500 via-fuchsia-500 to-emerald-500" />
        <div className="flex flex-col items-center gap-5 text-center">
          <div className="relative">
            <span className="absolute inset-0 animate-ping rounded-full bg-violet-500/40" />
            <div
              className="relative flex h-24 w-24 items-center justify-center rounded-full text-2xl font-semibold text-white shadow-xl ring-4 ring-white/10"
              style={{
                background: `linear-gradient(135deg, ${remoteColor}, ${shade(remoteColor, -25)})`,
              }}
            >
              {initials(remoteName)}
            </div>
          </div>
          <div>
            <div className="text-lg font-semibold text-white">
              {incoming.kind === "video" ? "Incoming video call" : "Incoming audio call"}
            </div>
            <div className="mt-1 text-sm text-slate-400">
              <span className="font-medium text-slate-200">{remoteName}</span> is calling…
            </div>
          </div>
          <div className="mt-2 flex w-full items-center gap-3">
            <button
              onClick={onReject}
              className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-rose-500/90 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-rose-500/30 transition hover:bg-rose-500"
            >
              <PhoneOff className="h-4 w-4" />
              Decline
            </button>
            <button
              onClick={onAccept}
              className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-emerald-500/30 transition hover:bg-emerald-400"
            >
              {incoming.kind === "video" ? (
                <Video className="h-4 w-4" />
              ) : (
                <Phone className="h-4 w-4" />
              )}
              Accept
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

interface OverlayProps {
  phase: import("../lib/webrtc").CallPhase;
  kind: "audio" | "video";
  remoteName: string;
  remoteColor: string;
  muted: boolean;
  cameraOff: boolean;
  duration: number;
  localVersion: number;
  remoteVersion: number;
  hasLocalVideo: boolean;
  speakerphone: boolean;
  reconnecting: boolean;
  reconnectAttempt: number | undefined;
  onHangup: () => void;
  onToggleMute: () => void;
  onToggleCam: () => void;
  onToggleSpeaker: () => void;
}

function CallOverlay(props: OverlayProps) {
  const {
    phase,
    kind,
    remoteName,
    remoteColor,
    muted,
    cameraOff,
    duration,
    localVersion,
    remoteVersion,
    hasLocalVideo,
    speakerphone,
    reconnecting,
    reconnectAttempt,
    onHangup,
    onToggleMute,
    onToggleCam,
    onToggleSpeaker,
  } = props;

  // Stable refs so the <video>/<audio> elements are mounted ONCE per
  // call and srcObject is only reassigned when the underlying stream
  // identity changes (avoids flicker on every render).
  //
  // CRITICAL: there are TWO playback elements:
  //   1. <video> — visible in the call overlay (video + audio playback)
  //   2. <audio> — hidden, ALWAYS mounted. This is the ONLY way the
  //      user can hear the other side during audio-only calls
  //      (when <video> is not rendered). Without this, audio-only
  //      calls are completely silent on the receiver.
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = callManager.getLocalStream();
    }
  }, [localVersion]);
  useEffect(() => {
    const stream = callManager.getRemoteStream();
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = stream;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = stream;
    }
  }, [remoteVersion]);

  const label = reconnecting
    ? "Reconnecting…"
    : phase === "inviting"
    ? "Calling…"
    : phase === "connecting"
    ? "Connecting…"
    : "Connected";

  const sub = reconnecting
    ? `Network hiccup — retrying (attempt ${reconnectAttempt ?? "?"}/5)`
    : phase === "inviting"
    ? "Ringing the other side"
    : phase === "connecting"
    ? "Establishing peer connection"
    : formatDuration(duration);

  return (
    <div className="fixed inset-0 z-[65] flex flex-col bg-slate-950">
      {/* Aurora background */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-40 left-1/4 h-[40rem] w-[40rem] rounded-full bg-violet-600/30 blur-[140px] animate-[pulse_7s_ease-in-out_infinite]" />
        <div className="absolute bottom-0 right-1/4 h-[36rem] w-[36rem] rounded-full bg-fuchsia-600/20 blur-[140px] animate-[pulse_9s_ease-in-out_infinite]" />
      </div>

      {/* Hidden audio element — ALWAYS mounted during active calls so
          audio-only calls can play the remote stream's audio.
          The <video> element only renders for video calls, so audio
          playback needs this dedicated element.

          We start muted=true and unmute via JS once the stream has
          audio tracks — this satisfies browser autoplay policies
          (muted autoplay is always allowed). The unmute happens
          because user clicked Accept (a user gesture), so the audio
          can play without being blocked. */}
      <audio
        ref={remoteAudioRef}
        autoPlay
        playsInline
        className="hidden"
      />

      {/* Main content area */}
      <div className="relative flex flex-1 items-center justify-center p-4">
        {kind === "video" ? (
          <div className="relative aspect-video w-full max-w-5xl overflow-hidden rounded-3xl border border-white/10 bg-black shadow-2xl">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="h-full w-full object-cover"
            />

            {/* Status pill */}
            <div className="absolute left-1/2 top-4 -translate-x-1/2 rounded-full border border-white/10 bg-black/60 px-3 py-1.5 text-xs text-white backdrop-blur">
              <span className="inline-flex items-center gap-2">
                {phase === "connected" ? (
                  <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
                ) : (
                  <Loader2 className="h-3 w-3 animate-spin" />
                )}
                {label} · {sub}
              </span>
            </div>

            {/* Local PiP */}
            <div className="absolute bottom-4 right-4 overflow-hidden rounded-2xl border border-white/20 bg-black shadow-2xl">
              {localVersion > 0 && (
                <video
                  ref={localVideoRef}
                  autoPlay
                  playsInline
                  muted
                  style={{ transform: "scaleX(-1)" }}
                  className={`h-32 w-44 object-cover transition-opacity duration-150 sm:h-40 sm:w-60 ${
                    hasLocalVideo ? "opacity-100" : "opacity-0"
                  }`}
                />
              )}
              {(!hasLocalVideo || localVersion === 0) && (
                <div className="flex h-32 w-44 items-center justify-center bg-slate-900 sm:h-40 sm:w-60">
                  <div className="flex flex-col items-center gap-1 text-slate-500">
                    <VideoOff className="h-6 w-6" />
                    <span className="text-[10px]">
                      {localVersion === 0 ? "Loading camera…" : "Camera off"}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Audio call — full-screen centered layout. No aspect-video
             box squashing the avatar on portrait phones. */
          <div className="flex w-full max-w-md flex-col items-center justify-center gap-8">
            <div className="relative">
              <span
                className={`absolute inset-0 rounded-full ${
                  phase === "connected" ? "animate-ping" : ""
                } bg-violet-500/30`}
              />
              <div
                className="relative flex h-40 w-40 items-center justify-center rounded-full text-5xl font-semibold text-white shadow-2xl ring-4 ring-white/10 sm:h-48 sm:w-48"
                style={{
                  background: `linear-gradient(135deg, ${remoteColor}, ${shade(
                    remoteColor,
                    -30
                  )})`,
                }}
              >
                {initials(remoteName)}
              </div>
            </div>
            <div className="space-y-2 text-center">
              <div className="text-2xl font-semibold tracking-tight text-white">
                {remoteName}
              </div>
              <div className="flex items-center justify-center gap-2 text-sm text-slate-400">
                {phase === "connected" ? (
                  <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
                ) : (
                  <Loader2 className="h-3 w-3 animate-spin" />
                )}
                {label} · {sub}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="relative border-t border-white/5 bg-slate-950/80 px-4 py-5 backdrop-blur">
        <div className="mx-auto flex max-w-md items-center justify-center gap-3">
          <ControlButton
            onClick={onToggleMute}
            active={muted}
            label={muted ? "Unmute" : "Mute"}
            tone="warn"
          >
            {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
          </ControlButton>

          {/* Speakerphone toggle — visible in BOTH audio and video calls. */}
          <ControlButton
            onClick={onToggleSpeaker}
            active={!speakerphone}
            label={speakerphone ? "Speaker on" : "Earpiece"}
            tone={speakerphone ? "normal" : "warn"}
          >
            {speakerphone ? (
              <Volume2 className="h-5 w-5" />
            ) : (
              <VolumeX className="h-5 w-5" />
            )}
          </ControlButton>

          {kind === "video" && (
            <ControlButton
              onClick={onToggleCam}
              active={cameraOff}
              label={cameraOff ? "Camera on" : "Camera off"}
              tone="warn"
            >
              {cameraOff ? (
                <VideoOff className="h-5 w-5" />
              ) : (
                <Video className="h-5 w-5" />
              )}
            </ControlButton>
          )}
          <button
            onClick={onHangup}
            className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-500 text-white shadow-xl shadow-rose-500/40 transition hover:bg-rose-400"
            aria-label="Hang up"
          >
            <PhoneOff className="h-6 w-6" />
          </button>
        </div>
      </div>
    </div>
  );
}

function ControlButton({
  children,
  onClick,
  active,
  label,
  tone,
}: {
  children: React.ReactNode;
  onClick: () => void;
  active?: boolean;
  label: string;
  tone: "warn" | "normal";
}) {
  return (
    <button
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`flex h-14 w-14 items-center justify-center rounded-full transition ${
        tone === "warn" && active
          ? "bg-amber-500 text-slate-900 shadow-lg shadow-amber-500/40"
          : "bg-white/10 text-white hover:bg-white/20"
      }`}
    >
      {children}
    </button>
  );
}

function ErrorToast({ message }: { message: string }) {
  return (
    <div className="fixed bottom-6 left-1/2 z-[80] -translate-x-1/2">
      <div className="flex items-center gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/15 px-4 py-3 text-sm text-rose-100 shadow-2xl backdrop-blur">
        <AlertCircle className="h-4 w-4" />
        <span>{message}</span>
      </div>
    </div>
  );
}

function formatDuration(s: number) {
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function shade(hex: string, amount: number): string {
  const h = hex.replace("#", "");
  const r = clamp(parseInt(h.slice(0, 2), 16) + amount);
  const g = clamp(parseInt(h.slice(2, 4), 16) + amount);
  const b = clamp(parseInt(h.slice(4, 6), 16) + amount);
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}
function clamp(n: number) {
  return Math.max(0, Math.min(255, n));
}

void PhoneCall;
