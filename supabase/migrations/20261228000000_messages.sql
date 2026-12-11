-- =====================================================================
-- NexGain: Messages / team inbox (all six systems).
--
-- Who can message (only inside the same business, never another business):
--   * the owner -> one worker, several workers, or the whole team
--   * a worker  -> the owner, one co-worker, or a group of co-workers
-- "Workers" = everyone on the employee side with a NexGain login (employees,
-- contractors, chair renters / commission workers, sales agents) who hasn't
-- left (employees.deleted_at empty and status not 'inactive').
--
-- Conversations:
--   direct  two people (owner <-> worker, or worker <-> worker)
--   group   a worker's chat with several co-workers (everyone sees replies;
--           the owner isn't in it unless added)
--   team    the owner's message to several workers or "All team". Only the
--           owner posts in it; a worker's reply goes privately to the owner
--           (a direct chat). Shows "Read by 6 of 8".
-- Messages: 'message' or 'alert' (owner only: stands out and stays at the top
-- of the inbox until read), with optional photos.
-- Read receipts: each member's last_read_at (everything up to then is read).
--
-- Security:
--   * People only see conversations they're a member of (and haven't left).
--   * Everything is sent through the functions below, which check that
--     everyone is in the same business, that only the owner sends alerts or
--     team messages, and that photos are the sender's own uploads.
--   * Photos are in the private "message-images" bucket (images only, 5 MB
--     max), at <business id>/<user id>/<file>. Only members of a conversation
--     with that photo can see it (short-lived signed links).
--   * A worker who leaves (or deletes their account) is taken out of every
--     conversation; the owner keeps the history.
--   * push_tokens: each phone's Expo push token, for notifications (the
--     message-push Edge Function sends them).
--
-- Run once: Supabase > SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  kind text not null check (kind in ('direct', 'group', 'team')),
  -- "All team", or a group's name (empty = the members' names).
  title text not null default '' check (length(title) <= 100),
  all_team boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);
create index if not exists conversations_business on public.conversations (business_id, last_message_at desc);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  is_owner boolean not null default false,
  employee_id uuid references public.employees (id) on delete set null,
  -- The name shown in the chat (kept after they leave).
  display_name text not null default '' check (length(display_name) <= 200),
  joined_at timestamptz not null default now(),
  -- Left the business: no longer sees the conversation or gets messages.
  left_at timestamptz,
  -- Everything sent up to this time has been read.
  last_read_at timestamptz,
  primary key (conversation_id, user_id)
);
create index if not exists conversation_members_user on public.conversation_members (user_id) where left_at is null;
create index if not exists conversation_members_employee on public.conversation_members (employee_id) where employee_id is not null;

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  sender_id uuid references auth.users (id) on delete set null,
  -- The sender's name when they sent it (kept after they leave).
  sender_name text not null default '' check (length(sender_name) <= 200),
  kind text not null default 'message' check (kind in ('message', 'alert')),
  body text not null default '' check (length(body) <= 4000),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists messages_conversation on public.messages (conversation_id, created_at desc);

create table if not exists public.message_attachments (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- In the message-images bucket: <business id>/<user id>/<file>.
  path text not null unique check (length(path) <= 300),
  width int,
  height int,
  sort int not null default 0
);
create index if not exists message_attachments_message on public.message_attachments (message_id);

create table if not exists public.push_tokens (
  token text primary key check (length(token) <= 300),
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null default '' check (length(platform) <= 20),
  updated_at timestamptz not null default now()
);
create index if not exists push_tokens_user on public.push_tokens (user_id);

-- ---------------------------------------------------------------------
-- Who's who
-- ---------------------------------------------------------------------

/** The signed-in person: their business, whether they're its owner, their employee id and name. */
create or replace function private.msg_me()
returns table (business_id uuid, is_owner boolean, employee_id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select b.id, true, null::uuid, coalesce(nullif(btrim(b.owner_name), ''), 'Owner')
  from public.businesses b where b.owner_id = auth.uid()
  union all
  select e.business_id, false, e.id, coalesce(nullif(btrim(e.full_name), ''), 'Team member')
  from public.employees e
  where e.user_id = auth.uid() and e.deleted_at is null and e.status <> 'inactive'
    and not exists (select 1 from public.businesses b where b.owner_id = auth.uid())
  limit 1;
$$;

/** Everyone in a business who can message and be messaged: the owner, and workers with a login who haven't left. */
create or replace function private.msg_people(p_business uuid)
returns table (user_id uuid, is_owner boolean, employee_id uuid, name text, role text)
language sql stable security definer set search_path = '' as $$
  select b.owner_id, true, null::uuid, coalesce(nullif(btrim(b.owner_name), ''), 'Owner'), 'Owner'
  from public.businesses b where b.id = p_business
  union all
  select e.user_id, false, e.id, coalesce(nullif(btrim(e.full_name), ''), 'Team member'),
    coalesce(nullif(btrim(e.position), ''), nullif(btrim(e.employment_type), ''), 'Team member')
  from public.employees e
  where e.business_id = p_business and e.user_id is not null and e.deleted_at is null and e.status <> 'inactive';
$$;

-- (The checks used by the security rules are in the public schema, so the
-- rules can run them; each only answers a question about the signed-in person.)

/** My business (as its owner or a current team member), for the photo folder check. */
create or replace function public.msg_my_business()
returns uuid language sql stable security definer set search_path = '' as $$
  select business_id from private.msg_me();
$$;

/** Am I in this conversation (and haven't left)? */
create or replace function public.msg_is_member(p_conversation uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.conversation_members m
    where m.conversation_id = p_conversation and m.user_id = auth.uid() and m.left_at is null);
$$;

-- ---------------------------------------------------------------------
-- Security: members only; nothing is written directly (only the functions below)
-- ---------------------------------------------------------------------
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.message_attachments enable row level security;
alter table public.push_tokens enable row level security;

drop policy if exists "members see conversations" on public.conversations;
create policy "members see conversations" on public.conversations for select to authenticated using (public.msg_is_member(id));
drop policy if exists "members see members" on public.conversation_members;
create policy "members see members" on public.conversation_members for select to authenticated using (public.msg_is_member(conversation_id));
drop policy if exists "members see messages" on public.messages;
create policy "members see messages" on public.messages for select to authenticated using (public.msg_is_member(conversation_id));
drop policy if exists "members see attachments" on public.message_attachments;
create policy "members see attachments" on public.message_attachments for select to authenticated using (public.msg_is_member(conversation_id));
-- push_tokens: no policies (only the functions below and the server use it).

-- ---------------------------------------------------------------------
-- Photos: the private message-images bucket
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('message-images', 'message-images', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

/** Can I see this photo? My own upload, or a photo in a conversation I'm in. */
create or replace function public.msg_can_see_photo(p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select split_part(p_path, '/', 2) = auth.uid()::text
    or exists (select 1 from public.message_attachments a where a.path = p_path and public.msg_is_member(a.conversation_id));
$$;

drop policy if exists "message photos: upload own" on storage.objects;
create policy "message photos: upload own" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'message-images'
    and (storage.foldername(objects.name))[1] = public.msg_my_business()::text
    and (storage.foldername(objects.name))[2] = auth.uid()::text
  );
drop policy if exists "message photos: members see" on storage.objects;
create policy "message photos: members see" on storage.objects for select to authenticated
  using (bucket_id = 'message-images' and public.msg_can_see_photo(objects.name));
drop policy if exists "message photos: remove own" on storage.objects;
create policy "message photos: remove own" on storage.objects for delete to authenticated
  using (bucket_id = 'message-images' and (storage.foldername(objects.name))[2] = auth.uid()::text);

-- ---------------------------------------------------------------------
-- Sending
-- ---------------------------------------------------------------------

/** Saves one message (with its photos) in a conversation I'm in. Checked by the callers. */
create or replace function private.msg_post(p_conversation uuid, p_business uuid, p_name text, p_kind text, p_body text, p_photos jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  msg uuid;
  photo jsonb;
  n int := 0;
  photo_path text;
begin
  p_body := btrim(coalesce(p_body, ''));
  if p_body = '' and coalesce(jsonb_array_length(p_photos), 0) = 0 then raise exception 'Type a message or add a photo.'; end if;
  if length(p_body) > 4000 then raise exception 'That message is too long.'; end if;
  if coalesce(jsonb_array_length(p_photos), 0) > 10 then raise exception 'You can add up to 10 photos.'; end if;
  insert into public.messages (conversation_id, business_id, sender_id, sender_name, kind, body)
  values (p_conversation, p_business, auth.uid(), left(p_name, 200), p_kind, p_body)
  returning id into msg;
  for photo in select * from jsonb_array_elements(coalesce(p_photos, '[]'::jsonb)) loop
    photo_path := photo ->> 'path';
    -- Only my own upload in this business's folder, and it must really be there.
    if photo_path is null or photo_path not like p_business::text || '/' || auth.uid()::text || '/%'
      or not exists (select 1 from storage.objects o where o.bucket_id = 'message-images' and o.name = photo_path) then
      raise exception 'A photo didn''t upload properly. Please try again.';
    end if;
    insert into public.message_attachments (message_id, conversation_id, business_id, path, width, height, sort)
    values (msg, p_conversation, p_business, photo_path, nullif(photo ->> 'width', '')::int, nullif(photo ->> 'height', '')::int, n);
    n := n + 1;
  end loop;
  update public.conversations set last_message_at = clock_timestamp() where id = p_conversation;
  -- The sender has read their own message.
  update public.conversation_members set last_read_at = clock_timestamp() where conversation_id = p_conversation and user_id = auth.uid();
  return msg;
end;
$$;

/**
 * Starts a conversation (or carries on the existing one-to-one chat) and sends
 * the first message.
 *   p_to       the people to send to (user ids)
 *   p_all_team the owner's "Send to all team"
 *   p_kind     'message' or 'alert' (alerts: owner only)
 *   p_photos   [{ path, width, height }] already uploaded to message-images
 * One person = a direct chat. Several: the owner's = a team message (replies
 * go privately to the owner); a worker's = a group chat.
 * Returns { conversationId, messageId }.
 */
create or replace function public.start_conversation(p_to uuid[], p_all_team boolean, p_kind text, p_body text, p_photos jsonb default '[]', p_title text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  my_business uuid;
  i_own boolean;
  my_name text;
  people uuid[];
  conv uuid;
  msg uuid;
  conv_kind text;
  label text;
begin
  select m.business_id, m.is_owner, m.name into my_business, i_own, my_name from private.msg_me() m;
  if my_business is null then raise exception 'Only the business owner and current team members can send messages.'; end if;
  if p_kind not in ('message', 'alert') then raise exception 'Choose Message or Alert.'; end if;
  if p_kind = 'alert' and not i_own then raise exception 'Only the business owner can send alerts.'; end if;
  if coalesce(p_all_team, false) and not i_own then raise exception 'Only the business owner can message the whole team.'; end if;

  if coalesce(p_all_team, false) then
    select array_agg(p.user_id) into people from private.msg_people(my_business) p where not p.is_owner;
  else
    -- Only people in my business (anyone else is ignored), never myself.
    select array_agg(distinct p.user_id) into people from private.msg_people(my_business) p
    where p.user_id = any (coalesce(p_to, '{}')) and p.user_id <> auth.uid();
    if coalesce(array_length(people, 1), 0) <> (select count(distinct x) from unnest(coalesce(p_to, '{}')) x where x <> auth.uid()) then
      raise exception 'Someone you chose isn''t in your team any more.';
    end if;
  end if;
  if coalesce(array_length(people, 1), 0) = 0 then raise exception 'Choose who to send it to.'; end if;

  if array_length(people, 1) = 1 and not coalesce(p_all_team, false) then
    conv_kind := 'direct';
    -- The existing one-to-one chat between us (both still in it).
    select c.id into conv from public.conversations c
    where c.business_id = my_business and c.kind = 'direct'
      and exists (select 1 from public.conversation_members m where m.conversation_id = c.id and m.user_id = auth.uid() and m.left_at is null)
      and exists (select 1 from public.conversation_members m where m.conversation_id = c.id and m.user_id = people[1] and m.left_at is null)
    order by c.last_message_at desc limit 1;
  else
    conv_kind := case when i_own then 'team' else 'group' end;
  end if;

  if conv is null then
    label := case when coalesce(p_all_team, false) then 'All team' else left(btrim(coalesce(p_title, '')), 100) end;
    insert into public.conversations (business_id, kind, title, all_team, created_by)
    values (my_business, conv_kind, label, coalesce(p_all_team, false), auth.uid())
    returning id into conv;
    insert into public.conversation_members (conversation_id, user_id, business_id, is_owner, employee_id, display_name)
    select conv, p.user_id, my_business, p.is_owner, p.employee_id, p.name
    from private.msg_people(my_business) p
    where p.user_id = auth.uid() or p.user_id = any (people);
  end if;

  msg := private.msg_post(conv, my_business, my_name, p_kind, p_body, p_photos);
  return jsonb_build_object('conversationId', conv, 'messageId', msg);
end;
$$;

/** Replies in a conversation I'm in. Team messages: only the owner posts (workers reply privately). */
create or replace function public.send_message(p_conversation uuid, p_kind text, p_body text, p_photos jsonb default '[]')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  my_business uuid;
  i_own boolean;
  my_name text;
  c_business uuid;
  c_kind text;
begin
  select m.business_id, m.is_owner, m.name into my_business, i_own, my_name from private.msg_me() m;
  select c.business_id, c.kind into c_business, c_kind from public.conversations c where c.id = p_conversation;
  if my_business is null or c_business is null or c_business <> my_business or not public.msg_is_member(p_conversation) then
    raise exception 'This conversation isn''t available.';
  end if;
  if p_kind not in ('message', 'alert') then raise exception 'Choose Message or Alert.'; end if;
  if p_kind = 'alert' and not i_own then raise exception 'Only the business owner can send alerts.'; end if;
  if c_kind = 'team' and not i_own then raise exception 'Replies to team messages go to the owner privately.'; end if;
  return private.msg_post(p_conversation, my_business, my_name, p_kind, p_body, p_photos);
end;
$$;

/** Marks everything in a conversation as read (up to now). */
create or replace function public.mark_conversation_read(p_conversation uuid)
returns void language sql security definer set search_path = '' as $$
  update public.conversation_members set last_read_at = clock_timestamp()
  where conversation_id = p_conversation and user_id = auth.uid() and left_at is null;
$$;

-- ---------------------------------------------------------------------
-- Reading
-- ---------------------------------------------------------------------

/** The people I can message (not me), owner first. */
create or replace function public.message_people()
returns table (user_id uuid, name text, role text, is_owner boolean)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.name, p.role, p.is_owner
  from private.msg_me() me, private.msg_people(me.business_id) p
  where p.user_id <> auth.uid()
  order by p.is_owner desc, p.name;
$$;

/**
 * My inbox: each conversation I'm in, newest first, with its last message,
 * how many are unread, unread alerts, and the other members' names.
 */
create or replace function public.my_inbox()
returns table (conversation_id uuid, kind text, title text, all_team boolean, created_by_me boolean, last_message_at timestamptz,
  last_body text, last_kind text, last_sender text, last_photo boolean, unread int, unread_alerts int, members jsonb)
language sql stable security definer set search_path = '' as $$
  select c.id, c.kind, c.title, c.all_team, c.created_by = auth.uid(), c.last_message_at,
    lm.body, lm.kind, lm.sender_name, exists (select 1 from public.message_attachments a where a.message_id = lm.id),
    (select count(*)::int from public.messages x where x.conversation_id = c.id and x.sender_id is distinct from auth.uid()
      and x.created_at > coalesce(me.last_read_at, '-infinity'::timestamptz)),
    (select count(*)::int from public.messages x where x.conversation_id = c.id and x.sender_id is distinct from auth.uid() and x.kind = 'alert'
      and x.created_at > coalesce(me.last_read_at, '-infinity'::timestamptz)),
    coalesce((select jsonb_agg(jsonb_build_object('userId', m.user_id, 'name', m.display_name, 'isOwner', m.is_owner, 'left', m.left_at is not null)
      order by m.is_owner desc, m.display_name)
      from public.conversation_members m where m.conversation_id = c.id and m.user_id <> auth.uid()), '[]')
  from public.conversation_members me
  join public.conversations c on c.id = me.conversation_id
  left join lateral (select * from public.messages x where x.conversation_id = c.id order by x.created_at desc limit 1) lm on true
  where me.user_id = auth.uid() and me.left_at is null
  order by c.last_message_at desc
  limit 300;
$$;

-- ---------------------------------------------------------------------
-- Push notifications: each phone's Expo push token
-- ---------------------------------------------------------------------

/** This phone now belongs to me (a phone moves to whoever logged in last). */
create or replace function public.register_push_token(p_token text, p_platform text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce(btrim(p_token), '') = '' or length(p_token) > 300 then return; end if;
  insert into public.push_tokens (token, user_id, platform, updated_at)
  values (btrim(p_token), auth.uid(), left(coalesce(p_platform, ''), 20), now())
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, updated_at = now();
end;
$$;

/** Logging out: this phone stops getting my notifications. */
create or replace function public.remove_push_token(p_token text)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_tokens where token = btrim(coalesce(p_token, '')) and user_id = auth.uid();
$$;

-- ---------------------------------------------------------------------
-- A worker who leaves: out of every conversation (the history stays)
-- ---------------------------------------------------------------------
create or replace function private.msg_worker_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    update public.conversation_members set left_at = now() where employee_id = old.id and left_at is null;
    if old.user_id is not null then
      update public.conversation_members set left_at = now() where user_id = old.user_id and business_id = old.business_id and left_at is null;
    end if;
    return old;
  end if;
  if new.user_id is null or new.deleted_at is not null or new.status = 'inactive' then
    update public.conversation_members set left_at = now()
    where (employee_id = new.id or (old.user_id is not null and user_id = old.user_id and business_id = old.business_id)) and left_at is null;
  elsif old.status = 'inactive' and new.status <> 'inactive' then
    -- Back in the team: their conversations come back.
    update public.conversation_members set left_at = null where employee_id = new.id and user_id = new.user_id;
  end if;
  return new;
end;
$$;
drop trigger if exists employees_messages_leave on public.employees;
create trigger employees_messages_leave after update of user_id, deleted_at, status or delete on public.employees
  for each row execute function private.msg_worker_changed();

-- ---------------------------------------------------------------------
-- Live updates (new messages, read receipts) between phones
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['messages', 'conversation_members', 'conversations'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------
revoke all on function private.msg_me() from public, anon, authenticated;
revoke all on function private.msg_people(uuid) from public, anon, authenticated;
revoke all on function private.msg_post(uuid, uuid, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function private.msg_worker_changed() from public, anon, authenticated;
-- (Used by the security rules above, so signed-in users need to run them.)
revoke all on function public.msg_is_member(uuid) from public, anon;
revoke all on function public.msg_can_see_photo(text) from public, anon;
revoke all on function public.msg_my_business() from public, anon;
grant execute on function public.msg_is_member(uuid) to authenticated;
grant execute on function public.msg_can_see_photo(text) to authenticated;
grant execute on function public.msg_my_business() to authenticated;

revoke all on function public.start_conversation(uuid[], boolean, text, text, jsonb, text) from public, anon;
revoke all on function public.send_message(uuid, text, text, jsonb) from public, anon;
revoke all on function public.mark_conversation_read(uuid) from public, anon;
revoke all on function public.message_people() from public, anon;
revoke all on function public.my_inbox() from public, anon;
revoke all on function public.register_push_token(text, text) from public, anon;
revoke all on function public.remove_push_token(text) from public, anon;
grant execute on function public.start_conversation(uuid[], boolean, text, text, jsonb, text) to authenticated;
grant execute on function public.send_message(uuid, text, text, jsonb) to authenticated;
grant execute on function public.mark_conversation_read(uuid) to authenticated;
grant execute on function public.message_people() to authenticated;
grant execute on function public.my_inbox() to authenticated;
grant execute on function public.register_push_token(text, text) to authenticated;
grant execute on function public.remove_push_token(text) to authenticated;
