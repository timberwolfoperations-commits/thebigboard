-- 035: the database enforces the rules, not just the app.
--
-- Until now the lock times, the sign-offs and the points were checked only
-- in the server actions. But the browser holds a working database key (that
-- is how Supabase is meant to work), so anyone signed in could skip the app
-- and, for example, mark a bet as won, sign off on someone else's behalf,
-- change a pick after the game, or award themselves points.
--
-- RUN THIS AFTER DEPLOYING the code that ships with it: that code writes
-- winners and quiz results through the server's own key, which the old code
-- did not. In the other order, awarding and quizzes fail until the deploy.
--
-- How the guards tell app-server work from a player: a player's own requests
-- run as the database role "authenticated". The service key, foreign-key
-- cascades and our security-definer functions run as other roles and pass.
--
-- Safe to re-run.

create or replace function is_player_request()
returns boolean language sql stable set search_path = public as $$
  select current_user in ('authenticated', 'anon');
$$;

-- ================================================================== bets
alter table bets add column if not exists proposed_at timestamptz;
update bets set proposed_at = now() where status = 'awaiting' and proposed_at is null;

create or replace function guard_bet_update()
returns trigger language plpgsql set search_path = public as $$
declare
  v_same_result boolean;
begin
  if not is_player_request() then
    if new.status = 'awaiting' and new.proposed_at is not distinct from old.proposed_at
       and (old.status <> 'awaiting' or new.proposed_winner_id is distinct from old.proposed_winner_id) then
      new.proposed_at := now();
    end if;
    return new;
  end if;

  if (to_jsonb(new) - array['status','proposed_winner_id','proposed_by','proposed_at'])
     is distinct from
     (to_jsonb(old) - array['status','proposed_winner_id','proposed_by','proposed_at']) then
    raise exception 'The terms of a bet can''t change once it''s made.';
  end if;
  new.proposed_at := old.proposed_at;

  if old.status in ('settled', 'void') then
    raise exception 'This bet is already closed.';
  end if;
  if new.proposed_winner_id is not null and not exists (
    select 1 from bet_participants
    where bet_id = old.id and user_id = new.proposed_winner_id
  ) then
    raise exception 'The winner has to be someone in the bet.';
  end if;

  -- Admins can settle or void a live bet.
  if is_group_admin(old.group_id) and (
    new.status = 'void'
    or (new.status = 'settled' and old.status <> 'pending' and new.proposed_winner_id is not null)
  ) then
    return new;
  end if;

  v_same_result := new.proposed_winner_id is not distinct from old.proposed_winner_id
               and new.proposed_by is not distinct from old.proposed_by;

  if is_bet_participant(old.id) then
    -- Propose (or re-propose) a winner.
    if old.status in ('open', 'awaiting') and new.status = 'awaiting'
       and new.proposed_winner_id is not null and new.proposed_by = auth.uid() then
      new.proposed_at := clock_timestamp();
      return new;
    end if;
    -- Dispute.
    if old.status = 'awaiting' and new.status = 'disputed' and v_same_result then
      return new;
    end if;
    -- Settle, once every single person signed off.
    if old.status = 'awaiting' and new.status = 'settled' and v_same_result
       and not exists (select 1 from bet_participants where bet_id = old.id and not approved) then
      return new;
    end if;
  end if;

  -- Overdue auto-settle: a week past the settle date AND the proposal has
  -- been up for 3 days. Without the second part, proposing yourself on a
  -- bet that is already late would settle it on the next page view.
  if old.status = 'awaiting' and new.status = 'settled' and v_same_result
     and old.settle_date < current_date - 7
     and old.proposed_at < now() - interval '3 days' then
    return new;
  end if;

  raise exception 'That bet can''t be changed that way.';
end $$;

drop trigger if exists guard_bet_update on bets;
create trigger guard_bet_update before update on bets
  for each row execute function guard_bet_update();

-- A new proposal wipes every sign-off except the proposer's, in the same
-- transaction, so nobody's old approval can count for a new winner.
create or replace function reset_bet_approvals()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update bet_participants
    set approved = (user_id = new.proposed_by)
    where bet_id = new.id;
  return null;
end $$;

drop trigger if exists reset_bet_approvals on bets;
create trigger reset_bet_approvals after update on bets
  for each row
  when (new.status = 'awaiting' and new.proposed_at is distinct from old.proposed_at)
  execute function reset_bet_approvals();

drop policy if exists "bets creatable by members" on bets;
create policy "bets creatable by members" on bets
  for insert to authenticated
  with check (
    is_group_member(group_id) and created_by = auth.uid()
    and status = 'pending' and proposed_winner_id is null
  );

-- Sign-offs: your own row, and only the approval switch.
drop policy if exists "participants manageable by participants" on bet_participants;
create policy "participants manageable by participants" on bet_participants
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function guard_bet_participant_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if not is_player_request() then return new; end if;
  if new.bet_id <> old.bet_id or new.user_id <> old.user_id or new.accepted <> old.accepted then
    raise exception 'Use Accept or Decline to answer a bet.';
  end if;
  if new.approved and not exists (
    select 1 from bets where id = new.bet_id and status = 'awaiting'
  ) then
    raise exception 'Nothing to approve right now.';
  end if;
  return new;
end $$;

drop trigger if exists guard_bet_participant_update on bet_participants;
create trigger guard_bet_participant_update before update on bet_participants
  for each row execute function guard_bet_participant_update();

-- Only the person making the bet invites people, only while it is pending,
-- and nobody can be marked as accepted but themselves.
drop policy if exists "participants creatable by members" on bet_participants;
create policy "participants creatable by members" on bet_participants
  for insert to authenticated with check (
    not approved
    and (not accepted or user_id = auth.uid())
    and exists (
      select 1 from bets b
      join group_members m on m.group_id = b.group_id and m.user_id = bet_participants.user_id
      where b.id = bet_participants.bet_id
        and b.created_by = auth.uid() and b.status = 'pending'
    )
  );

-- Same as 004, plus: the lock time counts here too. The invite link used to
-- let someone join after the lock.
create or replace function respond_to_bet(p_bet_id uuid, p_accept boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_status text;
  v_lock timestamptz;
  v_remaining int;
  v_unaccepted int;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;

  select status, lock_at into v_status, v_lock from bets where id = p_bet_id for update;
  if v_status is null then raise exception 'Bet not found'; end if;
  if v_status != 'pending' then raise exception 'This bet is already live'; end if;
  if p_accept and v_lock <= now() then
    raise exception 'This bet locked before everyone accepted.';
  end if;

  if not exists (
    select 1 from bet_participants
    where bet_id = p_bet_id and user_id = auth.uid()
  ) then raise exception 'You are not in this bet'; end if;

  if p_accept then
    update bet_participants set accepted = true
      where bet_id = p_bet_id and user_id = auth.uid();

    select count(*) into v_remaining from bet_participants where bet_id = p_bet_id;
    select count(*) into v_unaccepted from bet_participants
      where bet_id = p_bet_id and accepted = false;
    if v_unaccepted = 0 and v_remaining >= 2 then
      update bets set status = 'open' where id = p_bet_id;
    end if;
  else
    delete from bet_participants
      where bet_id = p_bet_id and user_id = auth.uid();

    select count(*) into v_remaining from bet_participants where bet_id = p_bet_id;
    if v_remaining < 2 then
      update bets set status = 'void' where id = p_bet_id;
    end if;
  end if;
end $$;

create or replace function accept_bet_invite(p_token text)
returns table (new_group_id uuid, new_bet_id uuid)
language plpgsql security definer set search_path = public as $$
declare
  v_bet_id uuid;
  v_group_id uuid;
  v_status text;
  v_lock timestamptz;
  v_remaining int;
  v_unaccepted int;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;

  select b.id, b.group_id, b.status, b.lock_at
    into v_bet_id, v_group_id, v_status, v_lock
    from bets b where b.invite_token = p_token for update;
  if v_bet_id is null then raise exception 'Invalid invite link'; end if;

  -- Already in: the link just opens the bet.
  if exists (
    select 1 from bet_participants p
    where p.bet_id = v_bet_id and p.user_id = auth.uid() and p.accepted
  ) then
    return query select v_group_id, v_bet_id;
    return;
  end if;

  if v_status not in ('pending', 'open') then
    raise exception 'This bet is no longer open for invites';
  end if;
  if v_lock <= now() then
    raise exception 'This bet is locked. Too late to get in on it.';
  end if;

  insert into profiles (id) values (auth.uid()) on conflict (id) do nothing;

  insert into group_members (group_id, user_id, role)
    values (v_group_id, auth.uid(), 'member')
    on conflict do nothing;

  insert into bet_participants (bet_id, user_id, accepted)
    values (v_bet_id, auth.uid(), true)
    on conflict (bet_id, user_id) do update set accepted = true;

  select count(*) into v_remaining from bet_participants where bet_id = v_bet_id;
  select count(*) into v_unaccepted from bet_participants
    where bet_id = v_bet_id and accepted = false;
  if v_status = 'pending' and v_unaccepted = 0 and v_remaining >= 2 then
    update bets set status = 'open' where id = v_bet_id;
  end if;

  return query select v_group_id, v_bet_id;
end $$;

-- =============================================================== pick'em
-- Lookups run as the owner so they give the same answer for members and
-- open-pool guests.
create or replace function pickem_game_open(p_pool uuid, p_game uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from pickem_pools p
    join pickem_pool_games l on l.pool_id = p.id and l.game_id = p_game
    join games g on g.id = l.game_id
    where p.id = p_pool and p.lock_at > now()
      and (g.starts_at is null or g.starts_at > now())
  );
$$;

create or replace function guard_pickem_pick()
returns trigger language plpgsql set search_path = public as $$
begin
  if not is_player_request() then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if tg_op in ('UPDATE', 'DELETE') and not pickem_game_open(old.pool_id, old.game_id) then
    raise exception 'Picks are locked.';
  end if;
  if tg_op = 'DELETE' then return old; end if;

  if not pickem_game_open(new.pool_id, new.game_id) then
    raise exception 'Picks are locked.';
  end if;
  if not exists (
    select 1 from games g
    where g.id = new.game_id
      and upper(new.picked_team) in (upper(g.home_team), upper(g.away_team))
  ) then
    raise exception 'Pick one of the two teams.';
  end if;

  if exists (select 1 from pickem_pools where id = new.pool_id and variant = 'confidence') then
    if new.confidence is null then raise exception 'Rank that pick.'; end if;
    if (select count(*) from pickem_picks
        where pool_id = new.pool_id and user_id = new.user_id and game_id <> new.game_id) >= 5 then
      raise exception 'Top 5 means 5 picks. Drop one to change your card.';
    end if;
    if exists (select 1 from pickem_picks
        where pool_id = new.pool_id and user_id = new.user_id
          and game_id <> new.game_id and confidence = new.confidence) then
      raise exception 'You already used that rank on another game.';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists guard_pickem_pick on pickem_picks;
create trigger guard_pickem_pick before insert or update or delete on pickem_picks
  for each row execute function guard_pickem_pick();

create or replace function pickem_line_open(p_pool uuid, p_line uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from pickem_pools p
    join pickem_lines l on l.pool_id = p.id and l.id = p_line
    where p.id = p_pool and p.lock_at > now()
  );
$$;

create or replace function guard_prop_pick()
returns trigger language plpgsql set search_path = public as $$
begin
  if is_player_request() then
    if tg_op in ('UPDATE', 'DELETE') and not pickem_line_open(old.pool_id, old.line_id) then
      raise exception 'Picks are locked.';
    end if;
    if tg_op in ('INSERT', 'UPDATE') and not pickem_line_open(new.pool_id, new.line_id) then
      raise exception 'Picks are locked.';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

drop trigger if exists guard_prop_pick on pickem_prop_picks;
create trigger guard_prop_pick before insert or update or delete on pickem_prop_picks
  for each row execute function guard_prop_pick();

-- ========================================================== roster pools
create or replace function guard_pool_entry()
returns trigger language plpgsql set search_path = public as $$
declare
  v_pool uuid := case when tg_op = 'DELETE' then old.pool_id else new.pool_id end;
begin
  if is_player_request() and not exists (
    select 1 from pools where id = v_pool and lock_at > now()
  ) then
    raise exception 'Picks are locked.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

drop trigger if exists guard_pool_entry on pool_entries;
create trigger guard_pool_entry before insert or delete on pool_entries
  for each row execute function guard_pool_entry();

-- The whole roster arrives in one insert, so check it as a whole.
create or replace function guard_pool_roster()
returns trigger language plpgsql set search_path = public as $$
begin
  if not is_player_request() then return null; end if;
  if exists (
    select 1
    from (select distinct entry_id from added) a
    join pool_entries e on e.id = a.entry_id
    join pools p on p.id = e.pool_id
    left join lateral (
      select count(*) as n, coalesce(sum(pl.salary), 0) as spent,
             bool_and(pl.pool_id = e.pool_id) as all_ours
      from pool_entry_picks k join pool_players pl on pl.id = k.player_id
      where k.entry_id = e.id
    ) r on true
    where p.lock_at <= now() or r.n > p.roster_size or r.spent > p.budget or not r.all_ours
  ) then
    raise exception 'That roster breaks the pool''s rules.';
  end if;
  return null;
end $$;

drop trigger if exists guard_pool_roster on pool_entry_picks;
create trigger guard_pool_roster after insert on pool_entry_picks
  referencing new table as added
  for each statement execute function guard_pool_roster();

-- Setting a pool up belongs to whoever runs it.
drop policy if exists "pool players addable by members" on pool_players;
create policy "pool players addable by members" on pool_players
  for insert to authenticated with check (
    exists (
      select 1 from pools p
      where p.id = pool_players.pool_id and p.lock_at > now()
        and (p.created_by = auth.uid() or is_group_admin(p.group_id))
    )
  );

drop policy if exists "pool games linkable by members" on pool_games;
create policy "pool games linkable by members" on pool_games
  for insert to authenticated with check (
    exists (select 1 from pools p where p.id = pool_games.pool_id and p.created_by = auth.uid())
  );

drop policy if exists "pickem pool games linkable" on pickem_pool_games;
create policy "pickem pool games linkable" on pickem_pool_games
  for insert to authenticated with check (
    exists (select 1 from pickem_pools p where p.id = pickem_pool_games.pool_id and p.created_by = auth.uid())
  );

-- Winner columns are written by the server only; a lock can't be reopened.
create or replace function guard_pool_row()
returns trigger language plpgsql set search_path = public as $$
begin
  if not is_player_request() then return new; end if;
  if tg_op = 'INSERT' then
    new.winner_user_id := null;
    new.winner_points := 10;
    return new;
  end if;
  if new.winner_user_id is distinct from old.winner_user_id
     or new.winner_points is distinct from old.winner_points then
    raise exception 'Winners are awarded from the pool page.';
  end if;
  if new.group_id <> old.group_id or new.created_by <> old.created_by then
    raise exception 'A pool stays with its group.';
  end if;
  if new.lock_at <> old.lock_at and old.lock_at <= now() then
    raise exception 'Picks are locked.';
  end if;
  return new;
end $$;

drop trigger if exists guard_pool_row on pools;
create trigger guard_pool_row before insert or update on pools
  for each row execute function guard_pool_row();
drop trigger if exists guard_pool_row on pickem_pools;
create trigger guard_pool_row before insert or update on pickem_pools
  for each row execute function guard_pool_row();

-- ============================================================== survivor
create or replace function guard_survivor_entry()
returns trigger language plpgsql set search_path = public as $$
begin
  if is_player_request() and exists (
    select 1 from survivor_pools p
    join games g on g.sport = 'NFL' and g.season = p.season and g.week = p.start_week
    where p.id = new.pool_id and g.starts_at <= now()
  ) then
    raise exception 'This survivor already kicked off. Entries are closed.';
  end if;
  return new;
end $$;

drop trigger if exists guard_survivor_entry on survivor_entries;
create trigger guard_survivor_entry before insert on survivor_entries
  for each row execute function guard_survivor_entry();

create or replace function guard_survivor_pick()
returns trigger language plpgsql set search_path = public as $$
begin
  if not is_player_request() then return new; end if;
  -- Once your team has kicked off you're on it for the week.
  if exists (
    select 1 from survivor_picks k join games g on g.id = k.game_id
    where k.entry_id = new.entry_id and k.week = new.week and g.starts_at <= now()
  ) then
    raise exception 'Your team already kicked off, so your pick is locked.';
  end if;
  if tg_op = 'UPDATE' and (new.entry_id <> old.entry_id or new.week <> old.week) then
    raise exception 'That pick belongs to another week.';
  end if;
  if not exists (
    select 1 from survivor_entries e
    join survivor_pools p on p.id = e.pool_id
    join games g on g.id = new.game_id
    where e.id = new.entry_id and g.sport = 'NFL' and g.season = p.season
      and g.week = new.week and g.week >= p.start_week and g.starts_at > now()
      and new.picked_team in (g.home_team, g.away_team)
  ) then
    raise exception 'That game is closed for picks.';
  end if;
  if exists (
    select 1 from survivor_picks k
    where k.entry_id = new.entry_id and k.week <> new.week and k.picked_team = new.picked_team
  ) then
    raise exception 'You already used that team. No team twice.';
  end if;
  return new;
end $$;

drop trigger if exists guard_survivor_pick on survivor_picks;
create trigger guard_survivor_pick before insert or update on survivor_picks
  for each row execute function guard_survivor_pick();

-- ==================================================== points and quizzes
-- Written only by the server, after its own checks. Reading is unchanged.
drop policy if exists "pickem pool winners commish insert" on pickem_pool_winners;
drop policy if exists "pickem season winners admin write" on pickem_season_winners;
drop policy if exists "quiz winners commish insert" on quiz_winners;
drop policy if exists "quiz runs own insert" on quiz_runs;
drop policy if exists "quiz runs own update" on quiz_runs;
drop policy if exists "quiz answers own insert" on quiz_answers;

-- ============================================================ loose ends
-- sync_state (018) never had Row Level Security, so anyone on the internet
-- could write to it.
alter table sync_state enable row level security;
drop policy if exists "sync state readable" on sync_state;
create policy "sync state readable" on sync_state
  for select to authenticated using (true);

-- Group names of open pools are for signed-in people.
revoke all on open_pool_hosts from anon, public;
grant select on open_pool_hosts to authenticated;
