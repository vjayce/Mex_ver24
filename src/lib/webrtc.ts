/**
 * CallManager — production-grade WebRTC call coordinator for Mex.
 *
 * Implementation synthesises best practices from:
 *   - MDN Perfect Negotiation pattern
 *     https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Perfect_negotiation
 *   - Trickle ICE candidate buffering patterns (Medium / StackOverflow)
 *   - Open-source repos: mihir0699/Video-Chat, Kirti180/Talkies
 *   - mpromonet/webrtc-streamer#404 (ICE restart patterns)
 *
 * Critical correctness fixes baked in:
 *
 *   1) **ICE candidate buffering**: When ICE candidates arrive before
 *      `setRemoteDescription`, we buffer them and flush after the SDP
 *      is set. This is THE most common source of "stuck on connecting".
 *      (Stack Overflow #62020695)
 *
 *   2) **Use `pc.localDescription`, never raw offer/answer**: After
 *      `setLocalDescription()`, `pc.localDescription` is enriched with
 *      ICE candidates and other browser state. Sending the raw object
 *      causes mismatched SDPs.
 *
 *   3) **Perfect negotiation flags**:
 *        - polite=true for caller, polite=false for callee
 *        - makingOffer, ignoreOffer, isSettingRemoteAnswerPending
 *      Lets us safely handle simultaneous offers (collision).
 *
 *   4) **Callee uses `addTransceiver` recvonly + late track add**:
 *      Callee declares what they expect to receive, then adds local
 *      tracks AFTER the offer is processed. This eliminates the
 *      "both sides make offers simultaneously" race.
 *
 *   5) **Mandatory TURN servers**: Symmetric NAT (most mobile carriers)
 *      requires TURN. STUN alone works on WiFi but fails on 4G/5G.
 *
 *   6) **Watchdog with exponential backoff**: On ICE failure/disconnect,
 *      attempt ICE restart up to 5 times with backoff. After that,
 *      fail gracefully with a user-visible error.
 *
 *   7) **Signal ID dedup**: Supabase Realtime broadcasts are best-
 *      effort; dedup prevents re-processing on reconnect.
 */

import { RealtimeChannel } from "@supabase/supabase-js";
import { getCallRelayUrl, getIceServers, getSupabase } from "./supabase";
import {
  playConnectedChime,
  playEndedTone,
  playIncomingRing,
  playOutgoingRing,
  stopAll as stopAllSounds,
} from "./callSounds";
import type { CallKind, SignalPayload } from "../types";

/* -------------------------------------------------------------------------- */
/*  Optional call-signaling relay (Supabase Edge Function)                    */
/* -------------------------------------------------------------------------- */

async function postToRelay(envelope: SignalPayload): Promise<void> {
  const url = getCallRelayUrl();
  if (!url) return;
  try {
    const sb = getSupabase();
    const { data: sess } = await sb.auth.getSession();
    const token = sess?.session?.access_token;
    await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(envelope),
      keepalive: true,
    });
  } catch {
    /* best-effort */
  }
}

async function relayAndBroadcast(
  channel: RealtimeChannel | null,
  envelope: SignalPayload
): Promise<void> {
  await postToRelay(envelope);
  if (channel) {
    try {
      await channel.send({
        type: "broadcast",
        event: "signal",
        payload: envelope,
      });
    } catch {
      /* best-effort */
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Public types                                                              */
/* -------------------------------------------------------------------------- */

export type CallPhase =
  | "idle"
  | "inviting"
  | "ringing"
  | "connecting"
  | "connected"
  | "ended";

export interface CallState {
  phase: CallPhase;
  callId: string | null;
  kind: CallKind;
  remoteUserId: string | null;
  remoteUsername?: string | null;
  remoteAvatarColor?: string | null;
  muted: boolean;
  cameraOff: boolean;
  errorMessage?: string;
  startedAt?: number;
  polite: boolean;
  reconnecting: boolean;
  reconnectAttempt: number;
  localStreamVersion: number;
  remoteStreamVersion: number;
}

type Listener = (s: CallState) => void;
type StreamListener = () => void;

const EMPTY: CallState = {
  phase: "idle",
  callId: null,
  kind: "audio",
  remoteUserId: null,
  muted: false,
  cameraOff: false,
  polite: false,
  reconnecting: false,
  reconnectAttempt: 0,
  localStreamVersion: 0,
  remoteStreamVersion: 0,
};

const inboxTopic = (userId: string) => `calls:inbox:${userId}`;
const perCallTopic = (callId: string) => `call:${callId}`;

const MAX_RECONNECT_ATTEMPTS = 5;
const BASE_RECONNECT_DELAY_MS = 1000;

async function sendToInbox(
  calleeId: string,
  envelope: SignalPayload
): Promise<void> {
  const sb = getSupabase();
  const ch = sb.channel(inboxTopic(calleeId), {
    config: { broadcast: { ack: false, self: false } },
  });
  try {
    await new Promise<void>((resolve) => {
      let resolved = false;
      const finish = () => {
        if (resolved) return;
        resolved = true;
        resolve();
      };
      ch.subscribe((status) => {
        if (
          status === "SUBSCRIBED" ||
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          setTimeout(finish, 80);
        }
      });
      setTimeout(finish, 2500);
    });
    await relayAndBroadcast(ch, envelope);
  } finally {
    setTimeout(() => {
      try {
        sb.removeChannel(ch);
      } catch {}
    }, 1500);
  }
}

/* -------------------------------------------------------------------------- */
/*  CallManager                                                                */
/* -------------------------------------------------------------------------- */

class CallManager {
  private state: CallState = { ...EMPTY };
  private listeners = new Set<Listener>();
  private streamListeners = new Set<StreamListener>();

  private pc: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private channel: RealtimeChannel | null = null;
  private inboxChannel: RealtimeChannel | null = null;

  // Perfect negotiation flags (MDN reference impl)
  private polite = false;
  private shouldOffer = false;
  private makingOffer = false;
  private ignoreOffer = false;
  private isSettingRemoteAnswerPending = false;

  /** ICE candidates received before remote description was set.
   * Critical for trickle ICE — flushed after `setRemoteDescription`. */
  private pendingIceCandidates: RTCIceCandidateInit[] = [];

  /** Dedup set for processed signal envelopes. */
  private seenSignalIds = new Set<string>();
  /** Ring timeout handle. */
  private ringTimeout: any = null;
  /** Reconnect state. */
  private reconnectAttempts = 0;
  private reconnectTimer: any = null;
  private isReconnecting = false;

  private boundOnBroadcast = (payload: any) => this.onBroadcast(payload);

  // ------------------------------------------------------------------
  // Subscribe / state API
  // ------------------------------------------------------------------
  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  subscribeStreams(fn: StreamListener): () => void {
    this.streamListeners.add(fn);
    return () => this.streamListeners.delete(fn);
  }

  getState(): CallState {
    return this.state;
  }

  getRemoteStream(): MediaStream | null {
    return this.remoteStream;
  }
  getLocalStream(): MediaStream | null {
    return this.localStream;
  }

  private update(patch: Partial<CallState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l(this.state));
  }

  private notifyStreams() {
    this.streamListeners.forEach((l) => l());
  }

  private clearRingTimeout() {
    if (this.ringTimeout) {
      clearTimeout(this.ringTimeout);
      this.ringTimeout = null;
    }
  }

  private clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  // ------------------------------------------------------------------
  // Outgoing call
  // ------------------------------------------------------------------
  async startCall(opts: {
    me: { id: string };
    remote: { id: string; username?: string | null; avatarColor?: string | null };
    kind: CallKind;
  }) {
    if (this.state.phase !== "idle" && this.state.phase !== "ended") {
      console.warn("[CallManager] startCall ignored, phase=", this.state.phase);
      return;
    }
    this.fullResetImmediate();

    const callId = crypto.randomUUID();
    this.polite = true; // caller is polite
    this.shouldOffer = true;

    try {
      await this.acquireLocalMedia(opts.kind);
    } catch (e: any) {
      const msg =
        e?.name === "NotAllowedError"
          ? "Camera/microphone permission denied."
          : e?.name === "NotFoundError"
          ? "No camera/microphone found."
          : e?.message || "Failed to access camera/microphone.";
      this.update({
        phase: "ended",
        callId,
        kind: opts.kind,
        remoteUserId: opts.remote.id,
        remoteUsername: opts.remote.username ?? null,
        remoteAvatarColor: opts.remote.avatarColor ?? null,
        errorMessage: msg,
      });
      this.fullReset();
      return;
    }

    this.update({
      phase: "inviting",
      callId,
      kind: opts.kind,
      remoteUserId: opts.remote.id,
      remoteUsername: opts.remote.username ?? null,
      remoteAvatarColor: opts.remote.avatarColor ?? null,
      muted: false,
      cameraOff: opts.kind === "audio" ? true : false,
      startedAt: Date.now(),
      errorMessage: undefined,
    });

    playOutgoingRing();

    this.ringTimeout = setTimeout(() => {
      if (
        this.state.callId === callId &&
        (this.state.phase === "inviting" || this.state.phase === "connecting")
      ) {
        console.warn("[CallManager] outgoing call timed out");
        stopAllSounds();
        playEndedTone();
        this.update({
          phase: "ended",
          errorMessage: "Call timed out (no answer).",
        });
        this.fullReset();
      }
    }, 60_000);

    try {
      await this.attachChannel(callId, opts.me.id, opts.remote.id, true);
      this.createPeerConnection();

      const invite: SignalPayload = {
        type: "invite",
        kind: opts.kind,
        callId,
        from: opts.me.id,
        to: opts.remote.id,
      };
      await sendToInbox(opts.remote.id, invite);
      await relayAndBroadcast(this.channel!, invite);
    } catch (e: any) {
      console.error("[CallManager] startCall signaling error:", e);
      this.update({
        phase: "ended",
        errorMessage: e?.message || "Connection failed.",
      });
      this.fullReset();
    }
  }

  // ------------------------------------------------------------------
  // Incoming call
  // ------------------------------------------------------------------
  async onIncomingInvite(payload: Extract<SignalPayload, { type: "invite" }>) {
    if (
      this.state.phase !== "idle" &&
      this.state.phase !== "ended" &&
      this.state.phase !== "ringing"
    ) {
      try {
        await sendToInbox(payload.from, {
          type: "reject",
          callId: payload.callId,
          from: this.state.remoteUserId ?? payload.to,
          to: payload.from,
          reason: "busy",
        });
      } catch {}
      return;
    }
    this.fullResetImmediate();
    this.polite = false; // callee is impolite
    this.shouldOffer = false; // callee NEVER initiates the offer

    this.update({
      phase: "ringing",
      callId: payload.callId,
      kind: payload.kind,
      remoteUserId: payload.from,
      muted: false,
      cameraOff: payload.kind === "audio",
      startedAt: Date.now(),
      errorMessage: undefined,
    });

    playIncomingRing();

    try {
      await this.acquireLocalMedia(payload.kind);
    } catch {
      /* accept() will retry permission */
    }
  }

  async accept(opts: { me: { id: string } }) {
    if (
      this.state.phase !== "ringing" ||
      !this.state.callId ||
      !this.state.remoteUserId
    ) {
      return;
    }

    // Pre-acquire media so we have it ready when offer arrives.
    if (!this.localStream) {
      try {
        await this.acquireLocalMedia(this.state.kind);
      } catch (e: any) {
        const msg =
          e?.name === "NotAllowedError"
            ? "Camera/microphone permission denied."
            : e?.message || "Failed to access camera/microphone.";
        this.update({ phase: "ended", errorMessage: msg });
        this.fullReset();
        return;
      }
    }

    stopAllSounds();

    try {
      await this.attachChannel(
        this.state.callId,
        opts.me.id,
        this.state.remoteUserId,
        true
      );
      // Callee creates PC WITHOUT adding local tracks up-front.
      // Pre-declares recvonly transceivers so the browser knows what
      // to expect in the offer. Local tracks are added in
      // onnegotiationneeded AFTER the offer is set.
      this.createPeerConnectionForCallee();

      this.update({ phase: "connecting" });

      const accept: SignalPayload = {
        type: "accept",
        callId: this.state.callId,
        from: opts.me.id,
        to: this.state.remoteUserId,
      };
      await Promise.all([
        relayAndBroadcast(this.channel!, accept),
        sendToInbox(this.state.remoteUserId, accept),
      ]);
    } catch (e: any) {
      console.error("[CallManager] accept failed:", e);
      this.update({
        phase: "ended",
        errorMessage: e?.message || "Accept failed.",
      });
      this.fullReset();
    }
  }

  async reject(callId?: string, to?: string, reason?: string) {
    const id = callId ?? this.state.callId;
    const target = to ?? this.state.remoteUserId;
    const senderId = this.state.remoteUserId ?? "";
    stopAllSounds();
    if (id && target) {
      try {
        await sendToInbox(target, {
          type: "reject",
          callId: id,
          from: senderId,
          to: target,
          reason,
        } as SignalPayload);
      } catch {}
    }
    playEndedTone();
    this.update({ phase: "ended" });
    this.fullReset();
  }

  async hangup() {
    const { callId, remoteUserId, phase } = this.state;
    stopAllSounds();
    this.clearRingTimeout();
    this.clearReconnectTimer();
    if (phase !== "idle" && phase !== "ended") {
      playEndedTone();
    }
    if (
      callId &&
      remoteUserId &&
      phase !== "idle" &&
      phase !== "ended"
    ) {
      const hangupEnvelope: SignalPayload = {
        type: "hangup",
        callId,
        from: remoteUserId,
        to: remoteUserId,
      };
      try {
        await Promise.all([
          relayAndBroadcast(this.channel, hangupEnvelope),
          sendToInbox(remoteUserId, hangupEnvelope),
        ]);
      } catch (e) {
        console.warn("[CallManager] hangup broadcast failed:", e);
      }
    }
    this.update({ phase: "ended" });
    this.fullReset();
  }

  // ------------------------------------------------------------------
  // Mute / camera toggles
  // ------------------------------------------------------------------
  setMuted(muted: boolean) {
    if (this.localStream) {
      this.localStream.getAudioTracks().forEach((t) => {
        try {
          t.enabled = !muted;
        } catch {}
      });
    }
    this.update({ muted });
  }

  setCameraOff(off: boolean) {
    if (this.localStream) {
      this.localStream.getVideoTracks().forEach((t) => {
        try {
          t.enabled = !off;
        } catch {}
      });
    }
    this.update({ cameraOff: off });
  }

  // ------------------------------------------------------------------
  // Internals
  // ------------------------------------------------------------------
  private async acquireLocalMedia(kind: CallKind) {
    this.releaseLocalMedia();
    const constraints: MediaStreamConstraints = {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
        sampleRate: 48000,
      } as any,
      video:
        kind === "video"
          ? {
              width: { ideal: 1280 },
              height: { ideal: 720 },
              facingMode: "user",
              frameRate: { ideal: 30, max: 30 },
            }
          : false,
    };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    this.localStream = stream;

    const wantMuted = this.state.muted;
    const wantCamOff = kind === "audio" ? true : this.state.cameraOff;
    stream.getAudioTracks().forEach((t) => (t.enabled = !wantMuted));
    stream.getVideoTracks().forEach((t) => (t.enabled = !wantCamOff));

    this.update({
      localStreamVersion: this.state.localStreamVersion + 1,
      muted: wantMuted,
      cameraOff: wantCamOff,
    });
    this.notifyStreams();
  }

  private releaseLocalMedia() {
    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {}
      });
      this.localStream = null;
    }
  }

  /**
   * Flush buffered ICE candidates. MUST be called after
   * setRemoteDescription() so the PeerConnection is in the right
   * state to accept them.
   */
  private flushPendingIceCandidates() {
    if (this.pendingIceCandidates.length === 0) return;
    if (!this.pc || !this.pc.remoteDescription) {
      console.warn(
        "[CallManager] flushPendingIceCandidates: remoteDescription not set yet"
      );
      return;
    }
    console.log(
      `[CallManager] flushing ${this.pendingIceCandidates.length} buffered ICE candidates`
    );
    const buffered = this.pendingIceCandidates.slice();
    this.pendingIceCandidates = [];
    for (const c of buffered) {
      this.pc
        .addIceCandidate(c)
        .then(() =>
          console.log("[CallManager] flushed ICE candidate:", c.candidate?.slice(0, 40))
        )
        .catch((err) => {
          if (!this.ignoreOffer) {
            console.warn(
              "[CallManager] flushed candidate failed (likely glare):",
              err?.message
            );
          }
        });
    }
  }

  private attachChannel(
    callId: string,
    me: string,
    remote: string,
    subscribeNow: boolean
  ): Promise<void> {
    if (this.channel) {
      try {
        getSupabase().removeChannel(this.channel);
      } catch {}
      this.channel = null;
    }
    const ch = getSupabase().channel(perCallTopic(callId), {
      config: {
        broadcast: { ack: false, self: false },
        presence: { key: me },
      },
    });
    ch.on("broadcast", { event: "signal" }, this.boundOnBroadcast);
    this.channel = ch;
    void remote;
    if (!subscribeNow) return Promise.resolve();
    return new Promise((resolve) => {
      let resolved = false;
      const finish = () => {
        if (resolved) return;
        resolved = true;
        resolve();
      };
      ch.subscribe((status, err) => {
        console.log(
          "[CallManager] per-call channel:",
          status,
          err ? `(${err.message})` : ""
        );
        if (status === "SUBSCRIBED") {
          setTimeout(finish, 150);
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          setTimeout(finish, 100);
        }
      });
      setTimeout(finish, 3000);
    });
  }

  // ================================================================
  // CALLER peer connection
  // ================================================================
  private createPeerConnection() {
    if (this.pc) {
      try {
        this.pc.close();
      } catch {}
      this.pc = null;
    }
    const pc = new RTCPeerConnection({
      iceServers: getIceServers(),
      iceTransportPolicy: "all",
      bundlePolicy: "max-bundle",
      rtcpMuxPolicy: "require",
    });
    this.pc = pc;
    this.makingOffer = false;
    this.ignoreOffer = false;
    this.isSettingRemoteAnswerPending = false;
    this.pendingIceCandidates = [];

    if (this.localStream) {
      this.localStream.getTracks().forEach((t) => {
        try {
          pc.addTrack(t, this.localStream!);
        } catch (err) {
          console.error("[CallManager] addTrack failed:", err);
        }
      });
    }

    // ============================================================
    // TRICKLE ICE — fire candidates as they're discovered.
    // Don't await setLocalDescription to bundle everything.
    // ============================================================
    pc.onicecandidate = (e) => {
      if (
        e.candidate &&
        this.channel &&
        this.state.callId &&
        this.state.remoteUserId
      ) {
        const iceEnvelope: SignalPayload = {
          type: "ice",
          callId: this.state.callId,
          from: "",
          to: this.state.remoteUserId,
          candidate: e.candidate.toJSON(),
        };
        // Fire-and-forget — never block on trickle.
        void relayAndBroadcast(this.channel, iceEnvelope);
      } else if (!e.candidate) {
        console.log("[CallManager] [caller] ICE gathering complete");
      }
    };

    pc.ontrack = (e) => {
      console.log(
        "[CallManager] [caller] ontrack — kind:",
        e.track.kind
      );
      if (!this.remoteStream) this.remoteStream = new MediaStream();
      const streamList =
        e.streams && e.streams.length > 0 ? e.streams : [null];
      const rs = this.remoteStream;
      streamList.forEach((s) => {
        if (s) {
          s.getTracks().forEach((t) => {
            if (!rs.getTracks().some((x) => x.id === t.id)) rs.addTrack(t);
          });
        } else {
          rs.addTrack(e.track);
        }
      });
      this.update({
        remoteStreamVersion: this.state.remoteStreamVersion + 1,
      });
      this.notifyStreams();
    };

    pc.onnegotiationneeded = async () => {
      // Caller initiates the offer.
      if (!this.shouldOffer) {
        console.log("[CallManager] skip onnegotiationneeded — callee waits");
        return;
      }
      try {
        this.makingOffer = true;
        // Critical: we DO await setLocalDescription so the SDP is
        // properly formed before we send it. But after that, we DO NOT
        // wait for ICE gathering — the onicecandidate events have
        // already fired asynchronously as trickle.
        await pc.setLocalDescription();
        if (this.channel && this.state.callId && this.state.remoteUserId) {
          // Use pc.localDescription (NOT the raw offer object) so the
          // SDP includes any browser-applied updates.
          const offerEnvelope: SignalPayload = {
            type: "offer",
            callId: this.state.callId,
            from: "",
            to: this.state.remoteUserId,
            sdp: pc.localDescription!.toJSON(),
          };
          await relayAndBroadcast(this.channel, offerEnvelope);
          console.log("[CallManager] [caller] sent offer");
        }
      } catch (err) {
        console.error("[CallManager] [caller] negotiation error:", err);
      } finally {
        this.makingOffer = false;
      }
    };

    pc.oniceconnectionstatechange = () => {
      const s = pc.iceConnectionState;
      console.log("[CallManager] [caller] ICE state:", s);
      if (s === "connected" || s === "completed") {
        if (
          this.state.phase === "connecting" ||
          this.state.phase === "inviting" ||
          this.state.phase === "ringing"
        ) {
          this.update({ phase: "connected", reconnecting: false });
          stopAllSounds();
          playConnectedChime();
          this.reconnectAttempts = 0;
          this.isReconnecting = false;
        }
      }
      if (s === "failed" || s === "disconnected") {
        console.warn("[CallManager] [caller] ICE", s);
        this.startReconnect();
      }
    };

    pc.onconnectionstatechange = () => {
      console.log("[CallManager] [caller] PC state:", pc.connectionState);
      if (
        (pc.connectionState === "closed" || pc.connectionState === "failed") &&
        this.state.phase !== "ended" &&
        this.state.phase !== "idle"
      ) {
        this.update({
          phase: "ended",
          errorMessage:
            pc.connectionState === "failed" ? "Connection failed." : "Call ended.",
        });
        this.fullReset();
      }
    };
  }

  // ================================================================
  // CALLEE peer connection — different from caller's
  // ================================================================
  private createPeerConnectionForCallee() {
    if (this.pc) {
      try {
        this.pc.close();
      } catch {}
      this.pc = null;
    }
    const pc = new RTCPeerConnection({
      iceServers: getIceServers(),
      iceTransportPolicy: "all",
      bundlePolicy: "max-bundle",
      rtcpMuxPolicy: "require",
    });
    this.pc = pc;
    this.makingOffer = false;
    this.ignoreOffer = false;
    this.isSettingRemoteAnswerPending = false;
    this.pendingIceCandidates = [];

    // Pre-declare recvonly transceivers so the browser knows what we
    // expect to receive. After the offer arrives and we add local
    // tracks, these transceivers flip to sendrecv automatically.
    try {
      pc.addTransceiver("audio", { direction: "recvonly" });
      if (this.state.kind === "video") {
        pc.addTransceiver("video", { direction: "recvonly" });
      }
    } catch (err) {
      console.warn("[CallManager] addTransceiver pre-setup failed:", err);
    }

    pc.onicecandidate = (e) => {
      if (
        e.candidate &&
        this.channel &&
        this.state.callId &&
        this.state.remoteUserId
      ) {
        const iceEnvelope: SignalPayload = {
          type: "ice",
          callId: this.state.callId,
          from: "",
          to: this.state.remoteUserId,
          candidate: e.candidate.toJSON(),
        };
        void relayAndBroadcast(this.channel, iceEnvelope);
      } else if (!e.candidate) {
        console.log("[CallManager] [callee] ICE gathering complete");
      }
    };

    pc.ontrack = (e) => {
      console.log("[CallManager] [callee] ontrack — kind:", e.track.kind);
      if (!this.remoteStream) this.remoteStream = new MediaStream();
      const streamList =
        e.streams && e.streams.length > 0 ? e.streams : [null];
      const rs = this.remoteStream;
      streamList.forEach((s) => {
        if (s) {
          s.getTracks().forEach((t) => {
            if (!rs.getTracks().some((x) => x.id === t.id)) rs.addTrack(t);
          });
        } else {
          rs.addTrack(e.track);
        }
      });
      this.update({
        remoteStreamVersion: this.state.remoteStreamVersion + 1,
      });
      this.notifyStreams();
    };

    // Callee fires onnegotiationneeded AFTER setRemoteDescription
    // when we add local tracks. We then create the answer.
    pc.onnegotiationneeded = async () => {
      console.log("[CallManager] [callee] onnegotiationneeded");
      try {
        this.makingOffer = true;
        await pc.setLocalDescription();
        if (this.channel && this.state.callId && this.state.remoteUserId) {
          const answerEnvelope: SignalPayload = {
            type: "answer",
            callId: this.state.callId,
            from: "",
            to: this.state.remoteUserId,
            sdp: pc.localDescription!.toJSON(),
          };
          await relayAndBroadcast(this.channel, answerEnvelope);
          console.log("[CallManager] [callee] sent answer");
        }
      } catch (err) {
        console.error("[CallManager] [callee] answer error:", err);
      } finally {
        this.makingOffer = false;
      }
    };

    pc.oniceconnectionstatechange = () => {
      const s = pc.iceConnectionState;
      console.log("[CallManager] [callee] ICE state:", s);
      if (s === "connected" || s === "completed") {
        if (
          this.state.phase === "connecting" ||
          this.state.phase === "ringing"
        ) {
          this.update({ phase: "connected", reconnecting: false });
          stopAllSounds();
          playConnectedChime();
          this.reconnectAttempts = 0;
          this.isReconnecting = false;
        }
      }
      if (s === "failed" || s === "disconnected") {
        console.warn("[CallManager] [callee] ICE", s);
        this.startReconnect();
      }
    };

    pc.onconnectionstatechange = () => {
      console.log("[CallManager] [callee] PC state:", pc.connectionState);
      if (
        (pc.connectionState === "closed" || pc.connectionState === "failed") &&
        this.state.phase !== "ended" &&
        this.state.phase !== "idle"
      ) {
        this.update({
          phase: "ended",
          errorMessage:
            pc.connectionState === "failed" ? "Connection failed." : "Call ended.",
        });
        this.fullReset();
      }
    };
  }

  // ================================================================
  // RECONNECT with Watchdog + exponential backoff
  // ================================================================
  private startReconnect() {
    if (this.isReconnecting) return;
    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      console.error(
        "[CallManager] max reconnect attempts reached — failing call"
      );
      this.update({
        phase: "ended",
        errorMessage:
          "Connection failed. Please check your network and try again.",
      });
      this.fullReset();
      return;
    }
    this.isReconnecting = true;
    this.reconnectAttempts++;
    const attempt = this.reconnectAttempts;
    this.update({ reconnecting: true, reconnectAttempt: attempt });
    console.log(
      `[CallManager] reconnect attempt ${attempt}/${MAX_RECONNECT_ATTEMPTS}`
    );

    const delay = BASE_RECONNECT_DELAY_MS * Math.pow(1.6, attempt - 1);
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.attemptIceRestart();
    }, delay);
  }

  private async attemptIceRestart() {
    if (!this.pc) {
      this.isReconnecting = false;
      return;
    }
    try {
      console.log("[CallManager] performing ICE restart");
      // iceRestart:true causes a fresh gathering with new credentials.
      const offer = await this.pc.createOffer({ iceRestart: true });
      await this.pc.setLocalDescription(offer);
      if (this.channel && this.state.callId && this.state.remoteUserId) {
        const offerEnvelope: SignalPayload = {
          type: "offer",
          callId: this.state.callId,
          from: "",
          to: this.state.remoteUserId,
          sdp: this.pc.localDescription!.toJSON(),
        };
        await relayAndBroadcast(this.channel, offerEnvelope);
        console.log("[CallManager] ICE restart offer sent");
      }
    } catch (err) {
      console.error("[CallManager] ICE restart failed:", err);
      this.isReconnecting = false;
      // Try again if we have attempts left.
      if (this.reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
        this.startReconnect();
      } else {
        this.update({
          phase: "ended",
          errorMessage: "Connection failed (ICE).",
        });
        this.fullReset();
      }
    }
  }

  // ================================================================
  // SIGNALING — process inbound envelopes
  // ================================================================
  private async onBroadcast({ payload }: { payload: SignalPayload }) {
    if (!payload) return;

    // Dedup — discriminate by presence of sdp vs candidate.
    const hasSdp = (payload as any).sdp ? "sdp" : "";
    const hasCand = (payload as any).candidate ? "cand" : "";
    const dedupKey = `${payload.callId}:${payload.type}:${hasSdp}:${hasCand}`;
    if (this.seenSignalIds.has(dedupKey)) {
      return;
    }
    this.seenSignalIds.add(dedupKey);
    if (this.seenSignalIds.size > 200) {
      const arr = Array.from(this.seenSignalIds);
      this.seenSignalIds = new Set(arr.slice(-100));
    }

    console.log(
      "[CallManager] onBroadcast",
      payload.type,
      "pc:",
      !!this.pc,
      "phase:",
      this.state.phase
    );

    if (payload.type === "invite" && !this.pc) {
      if (this.state.phase === "idle" || this.state.phase === "ended") {
        await this.onIncomingInvite(payload);
      }
      return;
    }
    if (!this.pc) return;
    if (payload.callId !== this.state.callId) return;

    try {
      switch (payload.type) {
        case "invite":
          if (this.state.phase === "idle" || this.state.phase === "ended") {
            await this.onIncomingInvite(payload);
          }
          break;

        case "accept":
          // Caller side: callee accepted. Our offer is in flight; wait.
          this.clearRingTimeout();
          stopAllSounds();
          console.log("[CallManager] callee accepted");
          break;

        case "offer": {
          // ============================================================
          // MDN perfect-negotiation offer handler — the canonical
          // implementation. Sets remote description, flushes ICE
          // candidates, then sends answer (if we're callee).
          // ============================================================
          if (!payload.sdp) break;

          const readyForOffer =
            !this.makingOffer &&
            (this.pc.signalingState === "stable" ||
              this.isSettingRemoteAnswerPending);
          const offerCollision =
            payload.sdp.type === "offer" && !readyForOffer;
          this.ignoreOffer = !this.polite && offerCollision;
          if (this.ignoreOffer) {
            console.log("[CallManager] ignoring colliding offer (impolite)");
            // Still buffer the ICE candidates from this offer — they'll
            // come as separate messages.
            return;
          }

          this.isSettingRemoteAnswerPending = payload.sdp.type === "answer";
          try {
            // ⭐ STEP 1: setRemoteDescription FIRST.
            await this.pc.setRemoteDescription(payload.sdp);
          } catch (err) {
            console.error("[CallManager] setRemote(offer) failed:", err);
            this.isSettingRemoteAnswerPending = false;
            return;
          }
          this.isSettingRemoteAnswerPending = false;

          // ⭐ STEP 2: flush any ICE candidates that arrived early.
          this.flushPendingIceCandidates();

          // ⭐ STEP 3: Callee adds local tracks (sendrecv) and lets the
          // browser fire onnegotiationneeded → setLocalDescription →
          // answer. The caller doesn't need to do anything here.
          if (payload.sdp.type === "offer" && !this.shouldOffer) {
            this.addLocalTracksToCallee();
          }
          break;
        }

        case "answer": {
          if (!payload.sdp) break;
          console.log(
            "[CallManager] processing answer, signalingState:",
            this.pc.signalingState
          );
          this.isSettingRemoteAnswerPending = true;
          try {
            if (
              this.pc.signalingState === "have-local-offer" ||
              this.pc.signalingState === "have-remote-pranswer"
            ) {
              await this.pc.setRemoteDescription(payload.sdp);
              this.flushPendingIceCandidates();
            }
          } catch (err) {
            console.error("[CallManager] setRemote(answer) failed:", err);
          } finally {
            this.isSettingRemoteAnswerPending = false;
          }
          break;
        }

        case "ice": {
          if (!payload.candidate) break;
          // ⭐ THE CRITICAL FIX: buffer candidates that arrive before
          // remoteDescription is set. Without this, addIceCandidate
          // throws InvalidStateError and ICE fails.
          if (!this.pc.remoteDescription) {
            console.log("[CallManager] buffering ICE candidate (no remoteDescription)");
            this.pendingIceCandidates.push(payload.candidate);
            return;
          }
          try {
            await this.pc.addIceCandidate(payload.candidate);
          } catch (err) {
            if (!this.ignoreOffer) {
              console.warn(
                "[CallManager] addIceCandidate:",
                (err as Error)?.message ?? String(err)
              );
            }
          }
          break;
        }

        case "reject":
          this.update({
            phase: "ended",
            errorMessage: "Call was rejected.",
            reconnecting: false,
            reconnectAttempt: 0,
          });
          this.fullReset();
          break;

        case "hangup":
          this.update({ phase: "ended", reconnecting: false });
          this.fullReset();
          break;

        case "cancel":
          this.update({
            phase: "ended",
            errorMessage: "Call cancelled.",
            reconnecting: false,
          });
          this.fullReset();
          break;
      }
    } catch (e) {
      console.error("[CallManager] onBroadcast error:", e);
    }
  }

  /** Callee only: add local tracks so they flow in the answer. */
  private addLocalTracksToCallee() {
    if (!this.pc || !this.localStream) return;
    console.log("[CallManager] [callee] adding local tracks (sendrecv)");
    this.localStream.getTracks().forEach((t) => {
      try {
        const kind = t.kind as "audio" | "video";
        const existing = this.pc!
          .getTransceivers()
          .find(
            (tr) =>
              tr.receiver.track?.kind === kind &&
              tr.direction !== "sendonly"
          );
        if (existing) {
          existing.direction = "sendrecv";
          existing.sender.replaceTrack(t);
        } else {
          this.pc!.addTrack(t, this.localStream!);
        }
      } catch (err) {
        console.warn(
          "[CallManager] add local track on callee:",
          (err as Error)?.message ?? err
        );
      }
    });
  }

  attachGlobalInviteListener(me: string) {
    if (this.inboxChannel) {
      try {
        getSupabase().removeChannel(this.inboxChannel);
      } catch {}
      this.inboxChannel = null;
    }
    const ch = getSupabase().channel(inboxTopic(me), {
      config: { broadcast: { ack: false, self: false } },
    });
    ch.on("broadcast", { event: "signal" }, ({ payload }: any) => {
      if (payload?.type === "invite" && payload.to === me) {
        this.onIncomingInvite(payload);
      }
    });
    ch.subscribe();
    this.inboxChannel = ch;
  }

  private fullResetImmediate() {
    this.clearRingTimeout();
    this.clearReconnectTimer();
    this.reconnectAttempts = 0;
    this.isReconnecting = false;
    stopAllSounds();
    if (this.pc) {
      try {
        this.pc.ontrack = null;
        this.pc.onicecandidate = null;
        this.pc.onnegotiationneeded = null;
        this.pc.oniceconnectionstatechange = null;
        this.pc.onconnectionstatechange = null;
        this.pc.close();
      } catch {}
      this.pc = null;
    }
    this.releaseLocalMedia();
    if (this.remoteStream) {
      this.remoteStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {}
      });
      this.remoteStream = null;
    }
    if (this.channel) {
      try {
        getSupabase().removeChannel(this.channel);
      } catch {}
      this.channel = null;
    }
    this.pendingIceCandidates = [];
    this.seenSignalIds.clear();
    this.state = { ...EMPTY };
    this.listeners.forEach((l) => l(this.state));
    this.notifyStreams();
  }

  private fullReset() {
    this.clearRingTimeout();
    this.clearReconnectTimer();
    this.reconnectAttempts = 0;
    this.isReconnecting = false;
    if (this.pc) {
      try {
        this.pc.ontrack = null;
        this.pc.onicecandidate = null;
        this.pc.onnegotiationneeded = null;
        this.pc.oniceconnectionstatechange = null;
        this.pc.onconnectionstatechange = null;
        this.pc.close();
      } catch {}
      this.pc = null;
    }
    this.releaseLocalMedia();
    if (this.remoteStream) {
      this.remoteStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {}
      });
      this.remoteStream = null;
    }
    if (this.channel) {
      try {
        getSupabase().removeChannel(this.channel);
      } catch {}
      this.channel = null;
    }
    this.pendingIceCandidates = [];
    this.seenSignalIds.clear();
    setTimeout(() => {
      if (this.state.phase === "ended" || this.state.phase === "idle") {
        this.state = { ...EMPTY };
        this.listeners.forEach((l) => l(this.state));
        this.notifyStreams();
      }
    }, 1500);
  }
}

export const callManager = new CallManager();
