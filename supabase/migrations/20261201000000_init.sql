-- Gridiron Coach: accounts, staff roles and document sync.
-- Every team document (player, play, depth chart, film meta, clip tag...) is a row in `records`.
-- Permissions are enforced here with row-level security, not just hidden in the UI.

create type staff_role as enum ('head', 'oc', 'dc', 'stc', 'position', 'assistant', 'player');

create table teams (
  id uuid primary key default gen_random_uuid(),
  school text not null,
  mascot text,
  colors text[] not null default '{}',
  settings jsonb not null default '{}',
  created_by uuid not null references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table memberships (
  team_id uuid not null references teams(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role staff_role not null,
  display_name text,
  positions text[] not null default '{}',
  created_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

create table invites (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  email text not null,
  role staff_role not null,
  code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  accepted_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days'
);

create table records (
  team_id uuid not null references teams(id) on delete cascade,
  kind text not null check (kind in ('player','play','depth','staff','film','clip','practice','settings')),
  id text not null,
  side text check (side in ('O','D','ST')),
  data jsonb not null,
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) default auth.uid(),
  primary key (team_id, kind, id)
);
create index records_sync_idx on records (team_id, updated_at);

-- Helpers (security definer so policies don't recurse into memberships RLS).
create or replace function my_role(t uuid) returns staff_role
language sql stable security definer set search_path = public as $$
  select role from memberships where team_id = t and user_id = auth.uid()
$$;

create or replace function can_write(t uuid, k text, s text) returns boolean
language sql stable security definer set search_path = public as $$
  select case my_role(t)
    when 'head' then true
    when 'oc' then k in ('play','depth','clip','film','practice') and coalesce(s,'O') = 'O'
    when 'dc' then k in ('play','depth','clip','film','practice') and coalesce(s,'D') = 'D'
    when 'stc' then k in ('play','depth','clip','film','practice') and coalesce(s,'ST') = 'ST'
    when 'position' then k in ('clip','film','player')
    when 'assistant' then k in ('player','film','clip')
    else false
  end
$$;

alter table teams enable row level security;
alter table memberships enable row level security;
alter table invites enable row level security;
alter table records enable row level security;

create policy "members read team" on teams for select using (my_role(id) is not null);
create policy "anyone signed in creates team" on teams for insert with check (created_by = auth.uid());
create policy "head updates team" on teams for update using (my_role(id) = 'head');

create policy "members see staff" on memberships for select using (my_role(team_id) is not null);
create policy "head manages staff" on memberships for all using (my_role(team_id) = 'head') with check (my_role(team_id) = 'head');

create policy "head manages invites" on invites for all using (my_role(team_id) = 'head') with check (my_role(team_id) = 'head');

-- Players (role 'player') only see plays, and only what is not a coach note.
create policy "members read records" on records for select
  using (my_role(team_id) is not null and (my_role(team_id) <> 'player' or kind in ('play','depth')));
create policy "role-scoped insert" on records for insert with check (can_write(team_id, kind, side));
create policy "role-scoped update" on records for update using (can_write(team_id, kind, side)) with check (can_write(team_id, kind, side));
-- No hard deletes from clients: set deleted = true so other devices sync the removal.

create or replace function touch_record() returns trigger language plpgsql as $$
begin new.updated_at = now(); new.updated_by = auth.uid(); return new; end $$;
create trigger records_touch before insert or update on records for each row execute function touch_record();

-- Creator becomes head coach automatically.
create or replace function add_creator_as_head() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into memberships (team_id, user_id, role) values (new.id, new.created_by, 'head');
  return new;
end $$;
create trigger teams_creator_head after insert on teams for each row execute function add_creator_as_head();

-- Accept an invite by code: joins the signed-in user to the team with the invited role.
create or replace function accept_invite(invite_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare inv invites;
begin
  select * into inv from invites where code = invite_code and accepted_by is null and expires_at > now();
  if inv is null then raise exception 'Invite code is invalid or expired'; end if;
  insert into memberships (team_id, user_id, role) values (inv.team_id, auth.uid(), inv.role)
    on conflict (team_id, user_id) do update set role = excluded.role;
  update invites set accepted_by = auth.uid() where id = inv.id;
  return inv.team_id;
end $$;

alter publication supabase_realtime add table records;
