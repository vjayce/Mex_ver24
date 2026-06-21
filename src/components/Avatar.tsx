import { initials } from "../lib/profile";
import type { PresenceStatus } from "../types";

interface Props {
  name: string;
  color?: string;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  status?: PresenceStatus;
  showStatus?: boolean;
  ring?: boolean;
}

const SIZES = {
  xs: "h-6 w-6 text-[10px]",
  sm: "h-8 w-8 text-xs",
  md: "h-10 w-10 text-sm",
  lg: "h-14 w-14 text-base",
  xl: "h-20 w-20 text-xl",
} as const;

const DOT_SIZES = {
  xs: "h-1.5 w-1.5 right-0 bottom-0",
  sm: "h-2 w-2 right-0 bottom-0",
  md: "h-2.5 w-2.5 right-0 bottom-0",
  lg: "h-3 w-3 right-0.5 bottom-0.5",
  xl: "h-3.5 w-3.5 right-1 bottom-1",
} as const;

export function Avatar({ name, color = "#7c3aed", size = "md", status, showStatus, ring }: Props) {
  const dot =
    status === "online"
      ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]"
      : status === "away"
      ? "bg-amber-400"
      : "bg-slate-500";

  return (
    <div className="relative inline-flex shrink-0">
      <div
        className={`${SIZES[size]} ${
          ring ? "ring-2 ring-white/20" : ""
        } flex items-center justify-center rounded-full font-semibold text-white shadow-inner`}
        style={{
          background: `linear-gradient(135deg, ${color}, ${shade(color, -30)})`,
        }}
      >
        {initials(name)}
      </div>
      {showStatus && (
        <span
          className={`absolute ${DOT_SIZES[size]} rounded-full border-2 border-slate-950 ${dot}`}
        />
      )}
    </div>
  );
}

function shade(hex: string, amount: number) {
  const h = hex.replace("#", "");
  const r = clamp(parseInt(h.slice(0, 2), 16) + amount);
  const g = clamp(parseInt(h.slice(2, 4), 16) + amount);
  const b = clamp(parseInt(h.slice(4, 6), 16) + amount);
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}
function clamp(n: number) {
  return Math.max(0, Math.min(255, n));
}
