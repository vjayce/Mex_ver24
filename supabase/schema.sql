-- =============================================================
--  Mex — Supabase / Postgres schema  (matches the working deployment)
-- =============================================================
--  Run this entire file in the Supabase SQL editor:
--  https://supabase.com/dashboard/project/_/sql
--
--  Tables owned by this schema:
--    profiles, rooms, room_members, messages, message_reactions,
--    message_attachments, call_logs
--
--  Helper triggers / RLS policies / Realtime publication
-- =============================================================

-- -----------------------------------------------------------------
--  0. Extensions
-- -----------------------------------------------------------------
create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------
--  1. profiles
-- -----------------------------------------------------------------
create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  username      text unique not null,
  display_name  text not null,
  emoji         text not null default '🙂',
  avatar_color  text not null default 'from-violet-500 to-fuchsia-500',
  bio           text,
  status        text not null default 'online' check (status in ('online','away','offline')),
  last_seen     timestamptz not null default now(),
  created_at    timestamptz not null default now()
);

-- Auto-create a profile when a new auth user signs up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base_username text;
  final_username text;
  counter int := 0;
begin
  base_username := coalesce(
    new.raw_user_meta_data->>'username',
    split_part(new.email, '@', 1)
  );
  final_username := base_username;

  while exists (select 1 from public.profiles where username = final_username) loop
    counter := counter + 1;
    final_username := base_username || counter::text;
  end loop;

  insert into public.profiles (id, username, display_name, emoji, avatar_color)
  values (
    new.id,
    final_username,
    coalesce(new.raw_user_meta_data->>'display_name', initcap(base_username)),
    coalesce(new.raw_user_meta_data->>'emoji', '🙂'),
    coalesce(new.raw_user_meta_data->>'avatar_color', 'from-violet-500 to-fuchsia-500')
  );

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- -----------------------------------------------------------------
--  2. rooms
-- -----------------------------------------------------------------
create table if not exists public.rooms (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  description text,
  emoji       text not null default '🌐',
  kind        text not null default 'channel' check (kind in ('channel','dm')),
  is_private  boolean not null default false,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);

-- -----------------------------------------------------------------
--  3. room_members
-- -----------------------------------------------------------------
create table if not exists public.room_members (
  room_id    uuid not null references public.rooms(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  joined_at  timestamptz not null default now(),
  primary key (room_id, user_id)
);

create index if not exists room_members_user_idx on public.room_members(user_id);

-- -----------------------------------------------------------------
--  4. messages
-- -----------------------------------------------------------------
create table if not exists public.messages (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid not null references public.rooms(id) on delete cascade,
  author_id   uuid not null references public.profiles(id) on delete cascade,
  body        text not null check (char_length(body) > 0 and char_length(body) <= 4000),
  reply_to    uuid references public.messages(id) on delete set null,
  edited_at   timestamptz,
  created_at  timestamptz not null default now()
);

create index if not exists messages_room_created_idx
  on public.messages (room_id, created_at desc);

-- IMPORTANT: realtime postgres_changes filters (e.g. room_id=eq.<id>)
-- require REPLICA IDENTITY FULL so the OLD row values are emitted.
-- Without this, filtered subscriptions silently fail to deliver.
alter table public.messages          replica identity full;
alter table public.message_reactions replica identity full;
alter table public.room_members      replica identity full;

-- -----------------------------------------------------------------
--  5. message_reactions
-- -----------------------------------------------------------------
create table if not exists public.message_reactions (
  message_id  uuid not null references public.messages(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  emoji       text not null,
  created_at  timestamptz not null default now(),
  primary key (message_id, user_id, emoji)
);

create index if not exists message_reactions_message_idx
  on public.message_reactions (message_id);

-- -----------------------------------------------------------------
--  5b. message_attachments
-- -----------------------------------------------------------------
create table if not exists public.message_attachments (
  id          uuid primary key default gen_random_uuid(),
  message_id  uuid not null references public.messages(id) on delete cascade,
  name        text not null,
  mime_type   text not null,
  size_bytes  bigint not null,
  storage_path text not null,
  created_at  timestamptz not null default now()
);

create index if not exists message_attachments_message_idx
  on public.message_attachments (message_id);

-- -----------------------------------------------------------------
--  6. call_logs
-- -----------------------------------------------------------------
create table if not exists public.call_logs (
  id            uuid primary key default gen_random_uuid(),
  room_id       uuid not null references public.rooms(id) on delete cascade,
  started_by    uuid not null references public.profiles(id) on delete cascade,
  kind          text not null check (kind in ('audio','video')),
  status        text not null default 'completed' check (status in ('completed','missed','rejected')),
  started_at    timestamptz not null default now(),
  ended_at      timestamptz
);

create index if not exists call_logs_room_idx
  on public.call_logs (room_id, started_at desc);

-- Global index for sorting call history by date (used by RightPanel).
create index if not exists call_logs_started_idx
  on public.call_logs (started_at desc);

-- -----------------------------------------------------------------
--  7. Helper: is the user a member of a room?
-- -----------------------------------------------------------------
create or replace function public.is_room_member(_room_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.room_members
    where room_id = _room_id
      and user_id = auth.uid()
  );
$$;

-- -----------------------------------------------------------------
--  8. Auto-add creator as a member on room creation
-- -----------------------------------------------------------------
create or replace function public.handle_new_room()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.room_members (room_id, user_id)
  values (new.id, new.created_by)
  on conflict do nothing;

  return new;
end;
$$;

drop trigger if exists on_room_created on public.rooms;
create trigger on_room_created
  after insert on public.rooms
  for each row execute function public.handle_new_room();

-- -----------------------------------------------------------------
--  9. Row Level Security
-- -----------------------------------------------------------------
alter table public.profiles         enable row level security;
alter table public.rooms            enable row level security;
alter table public.room_members     enable row level security;
alter table public.messages         enable row level security;
alter table public.message_reactions enable row level security;
alter table public.call_logs        enable row level security;

-- profiles
drop policy if exists "profiles read"   on public.profiles;
drop policy if exists "profiles update" on public.profiles;

create policy "profiles read"
  on public.profiles for select
  using ( auth.role() = 'authenticated' );

create policy "profiles update"
  on public.profiles for update
  using ( id = auth.uid() )
  with check ( id = auth.uid() );

-- rooms
drop policy if exists "rooms read"   on public.rooms;
drop policy if exists "rooms create" on public.rooms;
drop policy if exists "rooms update" on public.rooms;
drop policy if exists "rooms delete" on public.rooms;

create policy "rooms read"
  on public.rooms for select
  using (
    kind = 'channel' and is_private = false
    or auth.uid() = created_by
    or public.is_room_member(id)
  );

create policy "rooms create"
  on public.rooms for insert
  with check ( auth.role() = 'authenticated' and created_by = auth.uid() );

create policy "rooms update"
  on public.rooms for update
  using ( created_by = auth.uid() )
  with check ( created_by = auth.uid() );

create policy "rooms delete"
  on public.rooms for delete
  using ( created_by = auth.uid() );

-- room_members
drop policy if exists "room_members read"   on public.room_members;
drop policy if exists "room_members insert" on public.room_members;
drop policy if exists "room_members delete" on public.room_members;

create policy "room_members read"
  on public.room_members for select
  using (
    user_id = auth.uid()
    or public.is_room_member(room_id)
  );

create policy "room_members insert"
  on public.room_members for insert
  with check (
    exists (
      select 1 from public.rooms r
      where r.id = room_id and r.created_by = auth.uid()
    )
    or ( user_id = auth.uid()
         and exists (
           select 1 from public.rooms r
           where r.id = room_id and r.kind = 'channel' and r.is_private = false
         ) )
    or ( exists (
           select 1 from public.rooms r
           where r.id = room_id
             and r.kind = 'dm'
             and r.created_by = auth.uid()
         ) )
  );

create policy "room_members delete"
  on public.room_members for delete
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.rooms r
      where r.id = room_id and r.created_by = auth.uid()
    )
  );

-- messages
drop policy if exists "messages read"   on public.messages;
drop policy if exists "messages insert" on public.messages;
drop policy if exists "messages update" on public.messages;
drop policy if exists "messages delete" on public.messages;

create policy "messages read"
  on public.messages for select
  using ( public.is_room_member(room_id) );

create policy "messages insert"
  on public.messages for insert
  with check (
    author_id = auth.uid()
    and public.is_room_member(room_id)
  );

create policy "messages update"
  on public.messages for update
  using ( author_id = auth.uid() )
  with check ( author_id = auth.uid() );

create policy "messages delete"
  on public.messages for delete
  using ( author_id = auth.uid() );

-- attachments
drop policy if exists "attachments read"   on public.message_attachments;
drop policy if exists "attachments insert" on public.message_attachments;
drop policy if exists "attachments delete" on public.message_attachments;

create policy "attachments read"
  on public.message_attachments for select
  using (
    exists (
      select 1 from public.messages m
      where m.id = message_id and public.is_room_member(m.room_id)
    )
  );

create policy "attachments insert"
  on public.message_attachments for insert
  with check (
    exists (
      select 1 from public.messages m
      where m.id = message_id
        and m.author_id = auth.uid()
        and public.is_room_member(m.room_id)
    )
  );

create policy "attachments delete"
  on public.message_attachments for delete
  using (
    exists (
      select 1 from public.messages m
      where m.id = message_id and m.author_id = auth.uid()
    )
  );

alter table public.message_attachments enable row level security;

-- reactions
drop policy if exists "reactions read"   on public.message_reactions;
drop policy if exists "reactions insert" on public.message_reactions;
drop policy if exists "reactions delete" on public.message_reactions;

create policy "reactions read"
  on public.message_reactions for select
  using (
    exists (
      select 1 from public.messages m
      where m.id = message_id and public.is_room_member(m.room_id)
    )
  );

create policy "reactions insert"
  on public.message_reactions for insert
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.messages m
      where m.id = message_id and public.is_room_member(m.room_id)
    )
  );

create policy "reactions delete"
  on public.message_reactions for delete
  using ( user_id = auth.uid() );

-- call_logs: members can read; caller can write & update.
drop policy if exists "call_logs read"   on public.call_logs;
drop policy if exists "call_logs insert" on public.call_logs;
drop policy if exists "call_logs update" on public.call_logs;

create policy "call_logs read"
  on public.call_logs for select
  using ( public.is_room_member(room_id) );

create policy "call_logs insert"
  on public.call_logs for insert
  with check (
    started_by = auth.uid()
    and public.is_room_member(room_id)
  );

create policy "call_logs update"
  on public.call_logs for update
  using ( started_by = auth.uid() or public.is_room_member(room_id) )
  with check ( started_by = auth.uid() or public.is_room_member(room_id) );

-- -----------------------------------------------------------------
--  10. Realtime publication
-- -----------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'message_reactions'
  ) then
    alter publication supabase_realtime add table public.message_reactions;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'room_members'
  ) then
    alter publication supabase_realtime add table public.room_members;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'rooms'
  ) then
    alter publication supabase_realtime add table public.rooms;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'call_logs'
  ) then
    alter publication supabase_realtime add table public.call_logs;
  end if;
end$$;

-- -----------------------------------------------------------------
-- 11. Seed #general channel + auto-add new users as members
-- -----------------------------------------------------------------
create or replace function public.seed_general_room()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  general_id uuid;
begin
  if not exists (
    select 1 from public.rooms
    where kind = 'channel' and lower(name) = 'general'
  ) then
    insert into public.rooms (name, description, emoji, kind, is_private, created_by)
    values (
      'general',
      'Company-wide chatter and announcements ✨',
      '🌐',
      'channel',
      false,
      new.id
    )
    returning id into general_id;
  end if;

  select id into general_id from public.rooms
  where kind = 'channel' and lower(name) = 'general'
  limit 1;

  if general_id is not null then
    insert into public.room_members (room_id, user_id)
    values (general_id, new.id)
    on conflict do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists on_profile_created on public.profiles;
create trigger on_profile_created
  after insert on public.profiles
  for each row execute function public.seed_general_room();

-- -----------------------------------------------------------------
-- 12. Welcome message on room creation
-- -----------------------------------------------------------------
create or replace function public.seed_welcome_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.messages where room_id = new.id
  ) then
    insert into public.messages (room_id, author_id, body)
    values (
      new.id,
      new.created_by,
      format('Welcome to #%s! 👋 Be kind, share ideas, and have fun.', new.name)
    );
  end if;
  return new;
end;
$$;

drop trigger if exists on_room_welcome on public.rooms;
create trigger on_room_welcome
  after insert on public.rooms
  for each row execute function public.seed_welcome_message();

-- -----------------------------------------------------------------
-- 13. Storage bucket for message attachments
-- -----------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'mex-attachments',
  'mex-attachments',
  true,
  52428800,
  null
)
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      public = true;

drop policy if exists "storage attachments read"   on storage.objects;
drop policy if exists "storage attachments insert" on storage.objects;
drop policy if exists "storage attachments delete" on storage.objects;

create policy "storage attachments read"
  on storage.objects for select
  using (
    bucket_id = 'mex-attachments'
    and public.is_room_member((split_part(name, '/', 1))::uuid)
  );

create policy "storage attachments insert"
  on storage.objects for insert
  with check (
    bucket_id = 'mex-attachments'
    and auth.role() = 'authenticated'
    and public.is_room_member((split_part(name, '/', 1))::uuid)
  );

create policy "storage attachments delete"
  on storage.objects for delete
  using (
    bucket_id = 'mex-attachments'
    and owner = auth.uid()
  );

-- =============================================================
--  Done! Your Mex database is ready.
-- =============================================================
