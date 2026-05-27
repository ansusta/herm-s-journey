// handlers/peace.js
import { supabase } from "../supabase.js";

/**
 * Apply a peace delta to a town and nudge the global bar.
 * Returns the updated local + global scores.
 */
export async function applyPeaceDelta(townId, delta, playerId, description) {
  // ── 1. Read current local score ──────────────────────────────────────────
  const { data: bar, error: barErr } = await supabase
    .from("peace_bars")
    .select("local_score")
    .eq("town_id", townId)
    .single();

  if (barErr) throw new Error(`peace_bars fetch failed: ${barErr.message}`);

  const newLocal = Math.min(100, Math.max(0, bar.local_score + delta));

  // ── 2. Write local score ──────────────────────────────────────────────────
  const { error: localErr } = await supabase
    .from("peace_bars")
    .update({ local_score: newLocal, updated_at: new Date().toISOString() })
    .eq("town_id", townId);

  if (localErr) throw new Error(`peace_bars update failed: ${localErr.message}`);

  // ── 3. Read + nudge global (40% of local delta, matching your GDScript) ──
  const { data: global, error: globalErr } = await supabase
    .from("global_peace")
    .select("score")
    .eq("id", 1)
    .single();

  if (globalErr) throw new Error(`global_peace fetch failed: ${globalErr.message}`);

  const newGlobal = Math.min(
    100,
    Math.max(0, Math.round(global.score + delta * 0.4))
  );

  const { error: globalUpdateErr } = await supabase
    .from("global_peace")
    .update({ score: newGlobal, updated_at: new Date().toISOString() })
    .eq("id", 1);

  if (globalUpdateErr)
    throw new Error(`global_peace update failed: ${globalUpdateErr.message}`);

  // ── 4. Log the notable event ──────────────────────────────────────────────
  await supabase.from("notable_events").insert({
    town_id: townId,
    player_id: playerId,
    event_type: delta >= 0 ? "peace_gain" : "peace_loss",
    description: description ?? `peace delta ${delta}`,
    peace_delta: delta,
  });

  return { localScore: newLocal, globalScore: newGlobal, townId };
}

/**
 * Get the current peace state for a town (local) and the world (global).
 */
export async function getPeaceState(townId) {
  const [{ data: bar }, { data: global }] = await Promise.all([
    supabase.from("peace_bars").select("local_score").eq("town_id", townId).single(),
    supabase.from("global_peace").select("score").eq("id", 1).single(),
  ]);

  return {
    localScore: bar?.local_score ?? 60,
    globalScore: global?.score ?? 60,
    townId,
  };
}

/**
 * Get just the global peace score.
 */
export async function getGlobalPeace() {
  const { data } = await supabase
    .from("global_peace")
    .select("score")
    .eq("id", 1)
    .single();
  return data?.score ?? 60;
}