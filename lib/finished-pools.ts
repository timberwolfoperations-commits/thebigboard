// Which locked pools are over: every linked game is final. Derived from the
// games table like everything else, so a finished pool stops claiming to be
// "live" even when nobody has crowned a winner yet. Pools with no linked
// games (manually scored) are never called finished here.
export async function loadFinishedPoolIds(
  supabase: any,
  lockedPickemIds: string[],
  lockedRosterIds: string[]
): Promise<Set<string>> {
  const finished = new Set<string>();
  const check = async (table: "pickem_pool_games" | "pool_games", poolId: string) => {
    const { data, error } = await supabase
      .from(table)
      .select("games(status)")
      .eq("pool_id", poolId);
    if (error || !data || data.length === 0) return;
    if (data.every((row: any) => row.games?.status === "final")) finished.add(poolId);
  };
  await Promise.all([
    ...lockedPickemIds.map((id) => check("pickem_pool_games", id)),
    ...lockedRosterIds.map((id) => check("pool_games", id)),
  ]);
  return finished;
}
