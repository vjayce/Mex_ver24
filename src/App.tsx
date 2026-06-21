import { useState } from "react";
import { useMexChat } from "./hooks/useMexChat";
import { AuthScreen } from "./components/AuthScreen";
import { Sidebar } from "./components/Sidebar";
import { ChatHeader } from "./components/ChatHeader";
import { MessageList } from "./components/MessageList";
import { Composer } from "./components/Composer";
import { NewChannelModal } from "./components/NewChannelModal";
import { InviteMembersModal } from "./components/InviteMembersModal";
import { SearchTab } from "./components/SearchTab";
import { RightPanel } from "./components/RightPanel";
import { SettingsModal } from "./components/SettingsModal";
import { CallUI } from "./components/CallUI";
import { callManager } from "./lib/webrtc";
import { unlockAudio } from "./lib/callSounds";
import { purgeStaleConfig } from "./lib/supabase";
import type { Message } from "./types";
import { Hash, MessageSquare } from "lucide-react";
import { getAppName } from "./lib/supabase";

// Run synchronously at module load so by the time React renders, any
// leftover stale localStorage from earlier builds is already gone.
purgeStaleConfig();

export default function App() {
  const chat = useMexChat();
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showRight, setShowRight] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [mobileSidebar, setMobileSidebar] = useState(true);

  // Unconfigured deployments still show the login screen — the auth
  // screen itself will surface a clear "backend not configured" error
  // if the user tries to sign in. This matches what real users expect
  // from any product: an always-visible login form.
  if (!chat.user) {
    return (
      <AuthScreen
        onSignIn={chat.signIn}
        onSignUp={chat.signUp}
        loading={chat.authLoading}
        error={chat.authError || (chat.isConfigured ? null : "Backend not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in your .env file.")}
      />
    );
  }

  const me = chat.user;
  const activeRoom = chat.rooms.find((r) => r.id === chat.activeRoomId) ?? null;
  const isDM = activeRoom?.kind === "dm";
  const otherMember = isDM
    ? chat.members.find((m) => m.room_id === activeRoom!.id && m.user_id !== me.id)
    : null;
  const otherProfile = otherMember ? chat.profiles[otherMember.user_id] ?? null : null;
  const messages = activeRoom ? chat.messages[activeRoom.id] ?? [] : [];
  const reactions = activeRoom
    ? Object.fromEntries(
        (messages || []).map((m) => [m.id, chat.reactions[m.id] ?? []])
      )
    : {};
  const typing = activeRoom ? chat.typing[activeRoom.id] ?? [] : [];
  const callDisabled = !activeRoom || !isDM || !otherMember;

  return (
    <div className="relative flex h-screen w-full overflow-hidden bg-slate-950 text-slate-100">
      {/* Aurora background */}
      <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
        <div className="absolute -top-40 left-1/4 h-[40rem] w-[40rem] rounded-full bg-violet-600/20 blur-[140px] animate-[pulse_8s_ease-in-out_infinite]" />
        <div className="absolute bottom-0 right-1/4 h-[40rem] w-[40rem] rounded-full bg-indigo-600/15 blur-[140px] animate-[pulse_10s_ease-in-out_infinite]" />
        <div className="absolute top-1/2 left-1/2 h-[40rem] w-[40rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-fuchsia-600/10 blur-[140px] animate-[pulse_12s_ease-in-out_infinite]" />
      </div>

      {/* Sidebar */}
      <aside
        className={`${
          mobileSidebar ? "translate-x-0" : "-translate-x-full"
        } absolute z-30 h-full w-72 border-r border-white/5 bg-slate-950/80 backdrop-blur-xl transition-transform md:relative md:translate-x-0`}
      >
        <Sidebar
          me={me}
          profile={chat.profile}
          rooms={chat.rooms}
          members={chat.members}
          profiles={chat.profiles}
          presence={chat.presence}
          activeRoomId={chat.activeRoomId}
          onSelectRoom={(id) => {
            chat.setActiveRoomId(id);
            setMobileSidebar(false);
            setReplyTo(null);
          }}
          onNewChannel={() => setShowNewChannel(true)}
          onOpenDM={async (userId) => {
            const room = await chat.openOrCreateDM(userId);
            if (room) chat.setActiveRoomId(room.id);
          }}
          onSignOut={chat.signOut}
          onOpenSettings={() => setShowSettings(true)}
          onOpenSearch={() => setShowSearch(true)}
        />
      </aside>

      {/* Main column */}
      <main className="relative flex min-w-0 flex-1 flex-col">
        {!activeRoom ? (
          <EmptyState onOpenSearch={() => setShowSearch(true)} onOpenNew={() => setShowNewChannel(true)} />
        ) : (
          <>
            <ChatHeader
              room={activeRoom}
              me={me}
              members={chat.members}
              profiles={chat.profiles}
              presence={chat.presence}
              isDM={isDM}
              otherUser={otherProfile}
              callDisabled={callDisabled}
              onStartAudioCall={() => {
                if (!activeRoom || !otherMember) return;
                unlockAudio();
                void callManager.startCall({
                  me: { id: me.id },
                  remote: {
                    id: otherMember.user_id,
                    username: otherProfile?.username ?? null,
                    avatarColor: otherProfile?.avatar_color ?? null,
                  },
                  kind: "audio",
                });
              }}
              onStartVideoCall={() => {
                if (!activeRoom || !otherMember) return;
                unlockAudio();
                void callManager.startCall({
                  me: { id: me.id },
                  remote: {
                    id: otherMember.user_id,
                    username: otherProfile?.username ?? null,
                    avatarColor: otherProfile?.avatar_color ?? null,
                  },
                  kind: "video",
                });
              }}
              onInvite={() => setShowInvite(true)}
              onLeave={() => chat.leaveRoom(activeRoom.id)}
              onOpenHistory={() => setShowRight(true)}
            />
            <MessageList
              me={me}
              messages={messages}
              profiles={chat.profiles}
              members={chat.members.filter((m) => m.room_id === activeRoom.id)}
              reactionsByMessage={reactions}
              onEdit={chat.editMessage}
              onDelete={chat.deleteMessage}
              onReact={chat.toggleReaction}
              onReply={(id) => setReplyTo(messages.find((m) => m.id === id) ?? null)}
              typingUserIds={typing}
            />
            <Composer
              onSend={chat.sendMessage}
              onTyping={() => chat.setTyping(activeRoom.id)}
              replyTo={replyTo}
              onCancelReply={() => setReplyTo(null)}
              profiles={chat.profiles}
            />
          </>
        )}
      </main>

      {/* Right panel */}
      <RightPanel
        open={showRight}
        onClose={() => setShowRight(false)}
        logs={chat.callLogs}
        profiles={chat.profiles}
        me={me}
        roomMembersByRoom={chat.roomMembersByRoom}
      />

      {/* Modals */}
      <NewChannelModal
        open={showNewChannel}
        onClose={() => setShowNewChannel(false)}
        onCreate={async (name, isPrivate) => {
          const room = await chat.createChannel(name, isPrivate);
          if (room) chat.setActiveRoomId(room.id);
        }}
      />
      <InviteMembersModal
        open={showInvite}
        onClose={() => setShowInvite(false)}
        roomId={activeRoom?.id ?? ""}
        members={chat.members}
        profiles={chat.profiles}
        me={me}
        onInvite={async (userId) => {
          if (activeRoom) await chat.inviteToChannel(activeRoom.id, userId);
        }}
      />
      <SearchTab
        open={showSearch}
        onClose={() => setShowSearch(false)}
        me={me}
        onStartDM={chat.openOrCreateDM}
        existingProfiles={chat.profiles}
      />
      <SettingsModal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        profile={chat.profile}
        onSetStatus={chat.setMyStatus}
        onDisconnect={chat.disconnect}
        onSignOut={chat.signOut}
        onConfigCleared={() => chat.disconnect()}
      />

      {/* Call UI overlays (ringing modal, active call, error toast) */}
      <CallUI
        me={me}
        activeRoom={
          activeRoom
            ? { id: activeRoom.id, isDM, otherUserId: otherMember?.user_id }
            : null
        }
        logCall={chat.logCall}
        incoming={chat.incomingCall}
        clearIncoming={chat.clearIncomingCall}
        profiles={chat.profiles}
      />

      {/* Mobile sidebar backdrop */}
      {mobileSidebar && (
        <div
          onClick={() => setMobileSidebar(false)}
          className="fixed inset-0 z-20 bg-slate-950/60 backdrop-blur-sm md:hidden"
        />
      )}

      {/* Mobile sidebar toggle */}
      <button
        onClick={() => setMobileSidebar(true)}
        className="fixed bottom-4 left-4 z-30 flex h-11 w-11 items-center justify-center rounded-full bg-violet-500 text-white shadow-lg shadow-violet-500/40 md:hidden"
        aria-label="Open sidebar"
      >
        <Hash className="h-5 w-5" />
      </button>
    </div>
  );
}

function EmptyState({ onOpenSearch, onOpenNew }: { onOpenSearch: () => void; onOpenNew: () => void }) {
  const appName = getAppName();
  return (
    <div className="flex h-full flex-1 items-center justify-center p-8">
      <div className="max-w-md text-center">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500 via-indigo-500 to-fuchsia-500 shadow-xl shadow-violet-500/30">
          <MessageSquare className="h-7 w-7 text-white" />
        </div>
        <h2 className="bg-gradient-to-r from-white via-violet-200 to-fuchsia-200 bg-clip-text text-2xl font-semibold tracking-tight text-transparent">
          Welcome to {appName}
        </h2>
        <p className="mt-2 text-sm text-slate-400">
          Open a channel or DM from the left to start chatting. To call
          someone, open a direct message and use the phone or camera button in
          the header.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <button
            onClick={onOpenSearch}
            className="rounded-xl bg-gradient-to-r from-violet-500 to-indigo-500 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-violet-500/30 transition hover:shadow-violet-500/50"
          >
            Find people
          </button>
          <button
            onClick={onOpenNew}
            className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-200 transition hover:bg-white/5"
          >
            New channel
          </button>
        </div>
      </div>
    </div>
  );
}
