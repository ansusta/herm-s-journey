// handlers/zones.js
import { supabase } from "../supabase.js";

/**
 * Try to move a player to a zone.
 * Returns { ok: true, zoneId } on success.
 * Returns { ok: false, reason, occupiedBy } if the other player is already there.
 */
export async function enterZone(playerId, zoneId) {
  // ── 1. Who is currently in this zone? ────────────────────────────────────
  const { data: rows, error } = await supabase
    .from("player_zones")
    .select("player_id, zone_id")
    .eq("zone_id", zoneId);

  if (error) throw new Error(`player_zones fetch failed: ${error.message}`);

  const others = rows.filter((r) => r.player_id !== playerId);
  if (others.length > 0) {
    return {
      ok: false,
      reason: "zone_occupied",
      occupiedBy: others[0].player_id,
      zoneId,
    };
  }

  // ── 2. Upsert this player's zone ─────────────────────────────────────────
  const { error: upsertErr } = await supabase.from("player_zones").upsert(
    { player_id: playerId, zone_id: zoneId, updated_at: new Date().toISOString() },
    { onConflict: "player_id" }
  );

  if (upsertErr) throw new Error(`player_zones upsert failed: ${upsertErr.message}`);

  return { ok: true, zoneId };
}

/**
 * Clear a player's zone (they left / disconnected).
 */
export async function leaveZone(playerId) {
  await supabase
    .from("player_zones")
    .update({ zone_id: null, updated_at: new Date().toISOString() })
    .eq("player_id", playerId);
}

/**
 * Get all current player locations.
 */
export async function getAllZones() {
  const { data } = await supabase
    .from("player_zones")
    .select("player_id, zone_id");
  return data ?? [];
}