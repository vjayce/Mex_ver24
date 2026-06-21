import { useEffect, useState } from "react";
import { callManager } from "../lib/webrtc";
import type { CallState } from "../lib/webrtc";

/**
 * React hook that subscribes a component to the global CallManager state.
 * Multiple components can call this — each gets independent state and
 * re-renders on call updates.
 */
export function useCall() {
  const [state, setState] = useState<CallState>(callManager.getState());
  useEffect(() => {
    return callManager.subscribe(setState);
  }, []);
  return state;
}
