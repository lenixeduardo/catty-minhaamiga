begin;

-- Keep the current client contract. Do not rename or copy either legacy table.
create table if not exists public.practice_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz
);

-- Fail closed on unsupported schemas rather than guessing how to transform production.
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='practice_sessions' and column_name='id' and data_type='uuid' and (column_default is not null or is_identity='YES' or is_generated='ALWAYS'))
    or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='practice_sessions' and column_name='user_id' and data_type='uuid')
    or not exists (select 1 from information_schema.columns where table_schema='public' and table_name='practice_sessions' and column_name='ended_at' and data_type='timestamp with time zone')
    or exists (
      select 1 from information_schema.columns
      where table_schema='public' and table_name='practice_sessions' and column_name <> 'user_id'
        and is_nullable='NO' and column_default is null and is_identity='NO' and is_generated='NEVER'
    )
  then raise exception 'Incompatible practice_sessions; inspect live schema before migration'; end if;
end $$;

create table public.catty_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text unique check (username is null or username ~ '^[a-z0-9_]{3,24}$'),
  level text not null default 'A1' check (level in ('A1','A2','B1','B2','C1','C2')),
  tone smallint not null default 1 check (tone in (0,1,2))
);
create table public.catty_learning_memory (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  original text not null check (char_length(btrim(original)) between 1 and 160),
  corrected text not null check (char_length(btrim(corrected)) between 1 and 160),
  category text not null check (category in ('grammar','vocabulary','pronunciation','other')),
  created_at timestamptz not null default now()
);
create index catty_learning_memory_user_date_idx on public.catty_learning_memory(user_id,created_at desc);
create index if not exists catty_practice_sessions_user_idx on public.practice_sessions(user_id);

alter table public.practice_sessions enable row level security;
alter table public.catty_profiles enable row level security;
alter table public.catty_learning_memory enable row level security;

-- Restrictive owner policy also constrains legacy permissive policies.
create policy catty_practice_owner_fence on public.practice_sessions as restrictive for all to public
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy catty_practice_owner on public.practice_sessions for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy catty_profile_owner on public.catty_profiles for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy catty_memory_owner on public.catty_learning_memory for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.practice_sessions, public.catty_profiles, public.catty_learning_memory from public, anon, authenticated;
grant select on public.practice_sessions to authenticated;
grant insert (user_id), update (ended_at) on public.practice_sessions to authenticated;
grant select on public.catty_profiles to authenticated, service_role;
grant insert (user_id, username, level, tone), update (username, level, tone) on public.catty_profiles to authenticated;
-- PostgREST upsert includes conflict column in UPDATE when it appears in the body.
grant update (user_id) on public.catty_profiles to authenticated;
grant select, delete on public.catty_learning_memory to authenticated;
grant insert (user_id, original, corrected, category) on public.catty_learning_memory to authenticated;
commit;
