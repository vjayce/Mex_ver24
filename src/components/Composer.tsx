import { useEffect, useRef, useState } from "react";
import { Send, X } from "lucide-react";
import type { Message, Profile } from "../types";

interface Props {
  onSend: (body: string, replyTo?: string | null) => Promise<void>;
  onTyping: () => void;
  replyTo: Message | null;
  onCancelReply: () => void;
  profiles: Record<string, Profile>;
}

export function Composer({ onSend, onTyping, replyTo, onCancelReply, profiles }: Props) {
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    ref.current?.focus();
  }, [replyTo]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim() || sending) return;
    setSending(true);
    try {
      await onSend(body, replyTo?.id ?? null);
      setBody("");
      onCancelReply();
    } finally {
      setSending(false);
      ref.current?.focus();
    }
  };

  const handleKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    onTyping();
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit(e as any);
    }
  };

  return (
    <div className="border-t border-white/5 bg-slate-950/60 p-3 backdrop-blur-xl">
      {replyTo && (
        <div className="mx-auto mb-2 flex max-w-3xl items-center gap-2 rounded-xl border-l-2 border-violet-400/60 bg-white/[0.03] px-3 py-2 text-xs text-slate-300">
          <span className="text-slate-500">Replying to</span>
          <span className="font-medium text-slate-100">
            {profiles[replyTo.author_id]?.username ?? "Unknown"}
          </span>
          <span className="truncate text-slate-500">"{replyTo.body}"</span>
          <button
            onClick={onCancelReply}
            className="ml-auto rounded-md p-1 text-slate-400 hover:bg-white/5 hover:text-white"
            aria-label="Cancel reply"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
      <form
        onSubmit={submit}
        className="mx-auto flex max-w-3xl items-end gap-2 rounded-2xl border border-white/10 bg-slate-900/70 p-2 shadow-inner focus-within:border-violet-400/50 focus-within:ring-2 focus-within:ring-violet-400/20"
      >
        <textarea
          ref={ref}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={handleKey}
          placeholder="Write a message…   (Enter to send, Shift+Enter for new line)"
          rows={1}
          className="max-h-40 flex-1 resize-none bg-transparent px-2 py-2 text-sm text-white placeholder-slate-500 outline-none"
        />
        <button
          type="submit"
          disabled={!body.trim() || sending}
          className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-indigo-500 text-white shadow-lg shadow-violet-500/20 transition hover:shadow-violet-500/40 disabled:cursor-not-allowed disabled:opacity-50"
          aria-label="Send"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
