-- 037: The Weekly.
--
-- One pick'em a week, open to everybody, that opens the next week's game by
-- itself (lib/weekly.ts). One set of picks competes twice: against everyone,
-- and inside each chat you share with other players.
--
-- Points go chat by chat: the best score in each chat takes 10 on that
-- chat's board. Those rows live in pickem_chat_winners. A Weekly's overall
-- winner is still in pickem_pool_winners (that's the crown), but it does not
-- pay the host group a second time (lib/lifetime.ts).
--
-- Needs 036. Safe to re-run.

alter table pickem_pools add column if not exists is_weekly boolean not null default false;
alter table pickem_pools add column if not exists weekly_repeats boolean not null default false;

-- Two sweeps in the same minute can't both open next week.
create unique index if not exists pickem_pools_weekly_once
  on pickem_pools (group_id, lock_at) where is_weekly;

create table if not exists pickem_chat_winners (
  pool_id uuid not null references pickem_pools (id) on delete cascade,
  group_id uuid not null references groups (id) on delete cascade,
  user_id uuid not null references profiles (id) on delete cascade,
  points int not null default 10 check (points >= 0),
  created_at timestamptz not null default now(),
  primary key (pool_id, group_id, user_id)
);
create index if not exists pickem_chat_winners_group_idx on pickem_chat_winners (group_id);

alter table pickem_chat_winners enable row level security;
drop policy if exists "pickem chat winners readable" on pickem_chat_winners;
create policy "pickem chat winners readable" on pickem_chat_winners
  for select to authenticated using (is_group_member(group_id));
-- No write policies: only the server hands out points.

-- Only the server can make a pool The Weekly.
create or replace function guard_weekly_flag()
returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.is_weekly := false;
      new.weekly_repeats := false;
    elsif new.is_weekly <> old.is_weekly or new.weekly_repeats <> old.weekly_repeats then
      raise exception 'The Weekly is run from its own page.';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists guard_weekly_flag on pickem_pools;
create trigger guard_weekly_flag before insert or update on pickem_pools
  for each row execute function guard_weekly_flag();
