import { useEffect, useMemo, useRef, useState } from "react";
import { Edit2, MoreVertical, Reply, Smile, Trash2 } from "lucide-react";
import type { Message, Profile, Reaction, RoomMember } from "../types";
import { Avatar } from "./Avatar";

interface Props {
  me: { id: string };
  messages: Message[];
  profiles: Record<string, Profile>;
  members: RoomMember[];
  reactionsByMessage: Record<string, Reaction[]>;
  onEdit: (id: string, body: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onReact: (messageId: string, emoji: string) => Promise<void>;
  onReply: (messageId: string) => void;
  typingUserIds: string[];
}

const EMOJI = ["👍", "❤️", "😂", "🎉", "🔥", "😮", "😢", "🙏"];

export function MessageList({
  me,
  messages,
  profiles,
  reactionsByMessage,
  onEdit,
  onDelete,
  onReact,
  onReply,
  typingUserIds,
}: Props) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState("");
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [reactPickerFor, setReactPickerFor] = useState<string | null>(null);

  // auto-scroll to bottom on new message
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
  }, [messages.length]);

  const typingNames = typingUserIds
    .map((id) => profiles[id]?.username)
    .filter(Boolean) as string[];

  // Group by day for separators
  const grouped = useMemo(() => {
    const out: { day: string; items: Message[] }[] = [];
    messages.forEach((m) => {
      const day = new Date(m.created_at).toDateString();
      const last = out[out.length - 1];
      if (last && last.day === day) last.items.push(m);
      else out.push({ day, items: [m] });
    });
    return out;
  }, [messages]);

  return (
    <div ref={scrollRef} className="relative flex-1 overflow-y-auto px-4 py-4">
      {/* Aurora background accent */}
      <div className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute -top-20 left-1/3 h-72 w-72 rounded-full bg-violet-600/10 blur-3xl" />
        <div className="absolute bottom-0 right-1/4 h-72 w-72 rounded-full bg-fuchsia-600/10 blur-3xl" />
      </div>

      {grouped.length === 0 && (
        <div className="flex h-full items-center justify-center">
          <div className="text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white/5 text-violet-300">
              <Smile className="h-5 w-5" />
            </div>
            <div className="text-sm font-medium text-slate-300">
              No messages yet — say hi!
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Your messages stream in realtime to everyone in this room.
            </div>
          </div>
        </div>
      )}

      {grouped.map((g) => (
        <div key={g.day}>
          <div className="my-4 flex items-center justify-center">
            <div className="rounded-full border border-white/10 bg-white/5 px-3 py-0.5 text-[10px] uppercase tracking-wider text-slate-400">
              {g.day === new Date().toDateString() ? "Today" : g.day}
            </div>
          </div>
          {g.items.map((m, idx) => {
            const prev = g.items[idx - 1];
            const compact =
              prev &&
              prev.author_id === m.author_id &&
              new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() < 5 * 60 * 1000;
            const p = profiles[m.author_id];
            const isMine = m.author_id === me.id;
            const replyTo = m.reply_to ? messages.find((x) => x.id === m.reply_to) : null;
            const replyAuthor = replyTo ? profiles[replyTo.author_id] : null;
            const reactions = reactionsByMessage[m.id] ?? [];
            const groupedReactions = groupReactions(reactions, me.id);
            // System messages start with a sentinel emoji (📞/📹/🎉/⚙️)
            // — render as a muted centered chip rather than a full row.
            const isSystem = /^[📞📹🎉⚙️]/.test(m.body.trim());
            if (isSystem) {
              return (
                <div key={m.id} className="my-1 flex justify-center">
                  <div className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-center text-[11px] text-slate-400">
                    {m.body}
                  </div>
                </div>
              );
            }
            return (
              <div
                key={m.id}
                className={`group relative flex items-start gap-3 px-1 py-1 hover:bg-white/[0.02] ${
                  compact ? "mt-0.5" : "mt-3"
                }`}
              >
                <div className="w-9 shrink-0">
                  {!compact && p && (
                    <Avatar
                      name={p.username}
                      color={p.avatar_color}
                      size="sm"
                      status={p.status}
                      showStatus
                    />
                  )}
                  {compact && <div className="h-9" />}
                </div>
                <div className="min-w-0 flex-1">
                  {!compact && (
                    <div className="flex items-baseline gap-2">
                      <span className="text-sm font-semibold text-white">
                        {p?.username ?? "Unknown"}
                      </span>
                      <span className="text-[10px] text-slate-500">
                        {formatTime(m.created_at)}
                      </span>
                      {m.edited_at && (
                        <span className="text-[10px] text-slate-500">(edited)</span>
                      )}
                    </div>
                  )}
                  {replyTo && (
                    <div className="mb-1 mt-0.5 flex items-center gap-2 rounded-md border-l-2 border-violet-400/50 bg-white/[0.03] px-2 py-1 text-xs text-slate-400">
                      <Reply className="h-3 w-3" />
                      <span className="font-medium text-slate-300">
                        {replyAuthor?.username ?? "Unknown"}
                      </span>
                      <span className="truncate">{replyTo.body}</span>
                    </div>
                  )}

                  {editingId === m.id ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!editBody.trim()) return;
                        await onEdit(m.id, editBody.trim());
                        setEditingId(null);
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        autoFocus
                        value={editBody}
                        onChange={(e) => setEditBody(e.target.value)}
                        onKeyDown={async (e) => {
                          if (e.key === "Escape") setEditingId(null);
                        }}
                        className="flex-1 rounded-md border border-white/10 bg-slate-900 px-2 py-1 text-sm text-white outline-none focus:border-violet-400/60"
                      />
                      <button
                        type="submit"
                        className="rounded-md bg-violet-500 px-2 py-1 text-xs text-white"
                      >
                        Save
                      </button>
                    </form>
                  ) : (
                    <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-100">
                      {m.body}
                    </div>
                  )}

                  {groupedReactions.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {groupedReactions.map(({ emoji, count, mine }) => (
                        <button
                          key={emoji}
                          onClick={() => onReact(m.id, emoji)}
                          className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition ${
                            mine
                              ? "border-violet-400/50 bg-violet-500/20 text-violet-100"
                              : "border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
                          }`}
                        >
                          <span>{emoji}</span>
                          <span>{count}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Hover actions */}
                <div className="absolute -top-3 right-2 hidden items-center gap-1 rounded-xl border border-white/10 bg-slate-900/90 px-1 py-1 shadow-xl backdrop-blur group-hover:flex">
                  <div className="relative">
                    <button
                      onClick={() =>
                        setReactPickerFor(reactPickerFor === m.id ? null : m.id)
                      }
                      className="rounded-md p-1 text-slate-300 hover:bg-white/5"
                      title="React"
                    >
                      <Smile className="h-3.5 w-3.5" />
                    </button>
                    {reactPickerFor === m.id && (
                      <div className="absolute right-0 top-full z-20 mt-1 flex gap-1 rounded-xl border border-white/10 bg-slate-900 p-1.5 shadow-2xl">
                        {EMOJI.map((e) => (
                          <button
                            key={e}
                            onClick={() => {
                              onReact(m.id, e);
                              setReactPickerFor(null);
                            }}
                            className="rounded-md p-1 text-base hover:bg-white/10"
                          >
                            {e}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <button
                    onClick={() => onReply(m.id)}
                    className="rounded-md p-1 text-slate-300 hover:bg-white/5"
                    title="Reply"
                  >
                    <Reply className="h-3.5 w-3.5" />
                  </button>
                  {isMine && (
                    <div className="relative">
                      <button
                        onClick={() => setMenuFor(menuFor === m.id ? null : m.id)}
                        className="rounded-md p-1 text-slate-300 hover:bg-white/5"
                        title="More"
                      >
                        <MoreVertical className="h-3.5 w-3.5" />
                      </button>
                      {menuFor === m.id && (
                        <div
                          className="absolute right-0 top-full z-20 mt-1 w-32 overflow-hidden rounded-lg border border-white/10 bg-slate-900 shadow-2xl"
                          onMouseLeave={() => setMenuFor(null)}
                        >
                          <button
                            onClick={() => {
                              setEditingId(m.id);
                              setEditBody(m.body);
                              setMenuFor(null);
                            }}
                            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-200 hover:bg-white/5"
                          >
                            <Edit2 className="h-3 w-3" /> Edit
                          </button>
                          <button
                            onClick={() => {
                              onDelete(m.id);
                              setMenuFor(null);
                            }}
                            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-rose-300 hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3 w-3" /> Delete
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {compact && (
                  <span className="ml-auto text-[10px] text-slate-600 opacity-0 transition group-hover:opacity-100">
                    {formatTime(m.created_at)}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      ))}

      {typingNames.length > 0 && (
        <div className="mt-2 flex items-center gap-2 px-1 text-xs text-slate-400">
          <span className="flex gap-0.5">
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:0ms]" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:150ms]" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:300ms]" />
          </span>
          <span>{typingNames.join(", ")} typing…</span>
        </div>
      )}
    </div>
  );
}

function groupReactions(rs: Reaction[], meId: string) {
  const map = new Map<string, { emoji: string; count: number; mine: boolean }>();
  rs.forEach((r) => {
    const ex = map.get(r.emoji);
    if (ex) ex.count++;
    else map.set(r.emoji, { emoji: r.emoji, count: 1, mine: r.user_id === meId });
  });
  return Array.from(map.values());
}

function formatTime(iso: string) {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
