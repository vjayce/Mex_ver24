/**
 * CallSounds — generates ringback / ringing / hangup tones with the
 * WebAudio API. No external audio files needed — synthesised in
 * real time so the app has zero static assets for sound.
 *
 * Public API:
 *   - playOutgoingRing()    → caller-side ringback (until callee accepts)
 *   - playIncomingRing()    → callee-side ringing loop (until accept/reject)
 *   - playConnectedChime()  → both sides on connect
 *   - playEndedTone()       → both sides on hangup
 *   - stopAll()             → stops every active tone AND the ring loop
 *   - speakerphoneOn() / speakerphoneOff()
 *   - isSpeakerphoneOn()
 */

let audioCtx: AudioContext | null = null;
const activeNodes = new Set<{ stop: () => void }>();

/**
 * The currently-active ring loop. Tracked separately from individual
 * tones because the loop's recurring timer is NOT a tone — we have to
 * clear it explicitly when stopping all sounds.
 */
let activeLoopStop: (() => void) | null = null;

let speakerphoneOnState = true;

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  let ctx = audioCtx;
  if (!ctx) {
    try {
      const Ctor =
        (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
      audioCtx = ctx;
    } catch {
      return null;
    }
  }
  if (ctx && ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

/** Ensure the AudioContext is unlocked by a user gesture. */
export function unlockAudio() {
  const ctx = getCtx();
  if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
}

function tone(opts: {
  frequency: number;
  duration: number;
  type?: OscillatorType;
  attack?: number;
  release?: number;
  gain?: number;
}): { stop: () => void } | null {
  const ctx = getCtx();
  if (!ctx) return null;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type ?? "sine";
  osc.frequency.value = opts.frequency;
  const peak = opts.gain ?? 0.18;
  const attack = opts.attack ?? 0.01;
  const release = opts.release ?? 0.08;
  const now = ctx.currentTime;
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(peak, now + attack);
  gain.gain.linearRampToValueAtTime(0, now + opts.duration + release);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + opts.duration + release + 0.02);
  const handle = {
    stop: () => {
      try {
        osc.stop();
      } catch {}
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {}
    },
  };
  activeNodes.add(handle);
  osc.onended = () => activeNodes.delete(handle);
  return handle;
}

/**
 * Schedule a recurring ringtone pattern. Returns a stop handle that
 * cancels BOTH the timer AND any in-flight tones.
 */
function ringLoop(
  pattern: Array<{ freq: number; dur: number; gap?: number }>,
  repeat = true
): { stop: () => void } {
  const ctx = getCtx();
  if (!ctx) return { stop: () => {} };
  let stopped = false;
  let timer: any = null;

  const playOnce = () => {
    if (stopped) return;
    let t = ctx.currentTime + 0.05;
    for (const note of pattern) {
      tone({
        frequency: note.freq,
        duration: note.dur,
        type: "sine",
        gain: 0.22,
      });
      t += note.dur + (note.gap ?? 0.05);
    }
    if (repeat && !stopped) {
      const totalMs = (t - ctx.currentTime) * 1000 + 800;
      timer = setTimeout(playOnce, totalMs);
    }
  };
  playOnce();

  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  Public API                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Caller-side ringback tone — plays while the other side is ringing.
 * Two short ascending tones, repeating.
 */
export function playOutgoingRing() {
  stopAll();
  const handle = ringLoop([
    { freq: 440, dur: 0.18, gap: 0.06 },
    { freq: 480, dur: 0.18, gap: 0.6 },
  ]);
  activeLoopStop = handle.stop;
  return handle;
}

/**
 * Callee-side ringing loop — a longer classic-ring pattern.
 */
export function playIncomingRing() {
  stopAll();
  const handle = ringLoop([
    { freq: 440, dur: 0.4, gap: 0.05 },
    { freq: 0, dur: 0.05, gap: 0 },
    { freq: 440, dur: 0.4, gap: 0.05 },
    { freq: 0, dur: 0.05, gap: 0 },
    { freq: 440, dur: 0.4, gap: 0.05 },
    { freq: 0, dur: 0.05, gap: 0 },
    { freq: 440, dur: 0.9, gap: 1.4 },
  ]);
  activeLoopStop = handle.stop;
  return handle;
}

/**
 * Pleasant chord played once on connect.
 */
export function playConnectedChime() {
  const ctx = getCtx();
  if (!ctx) return;
  [523.25, 659.25, 783.99].forEach((freq) => {
    tone({
      frequency: freq,
      duration: 0.25,
      type: "sine",
      gain: 0.15,
      attack: 0.01,
      release: 0.2,
    });
  });
}

/**
 * Short tone played on hangup.
 */
export function playEndedTone() {
  tone({ frequency: 320, duration: 0.12, type: "sine", gain: 0.18 });
  setTimeout(
    () => tone({ frequency: 240, duration: 0.18, type: "sine", gain: 0.18 }),
    120
  );
}

/**
 * Stop every currently-playing tone AND the active ring loop. This
 * is the single source of truth — call it on accept, reject, hangup,
 * and on every fullReset.
 */
export function stopAll() {
  // Stop the active ring loop's recurring timer (this was the bug —
  // stopping individual tones wasn't enough, the next iteration was
  // already scheduled and would fire a second later).
  if (activeLoopStop) {
    try {
      activeLoopStop();
    } catch {}
    activeLoopStop = null;
  }
  // Stop any in-flight tones.
  for (const n of Array.from(activeNodes)) {
    try {
      n.stop();
    } catch {}
  }
  activeNodes.clear();
}

/* -------------------------------------------------------------------------- */
/*  Speakerphone toggle                                                       */
/* -------------------------------------------------------------------------- */

export function isSpeakerphoneOn(): boolean {
  return speakerphoneOnState;
}

export function setSpeakerphone(on: boolean) {
  speakerphoneOnState = on;
}

export function toggleSpeakerphone() {
  speakerphoneOnState = !speakerphoneOnState;
  return speakerphoneOnState;
}
