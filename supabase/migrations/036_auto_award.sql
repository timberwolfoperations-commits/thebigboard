-- 036: pools crown their own winner.
--
-- auto_award says whether the 15-minute sweep (lib/auto-award.ts) may settle
-- a pool once its games are final. On for every new pool. The commish's Undo
-- turns it off, so the sweep never re-crowns something a person took back.
--
-- Pools already locked when this first runs are switched OFF: nobody expects
-- an October pool to hand out points today. Their commish settles them by
-- hand, as before. That happens only once, so this is safe to re-run.
--
-- Until this has been run, the sweep does nothing at all.

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'pools' and column_name = 'auto_award'
  ) then
    alter table pools add column auto_award boolean not null default true;
    update pools set auto_award = false where lock_at <= now();
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'pickem_pools' and column_name = 'auto_award'
  ) then
    alter table pickem_pools add column auto_award boolean not null default true;
    update pickem_pools set auto_award = false where lock_at <= now();
  end if;
end $$;
