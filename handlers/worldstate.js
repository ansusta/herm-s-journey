// handlers/worldstate.js
import { supabase } from "../supabase.js";

/**
 * Update the state of a world object (e.g. bridge "burning", house "destroyed").
 * objectId is a unique string like "town_01_bridge_north".
 */
export async function setObjectState(objectId, townId, objectType, state) {
  const { data, error } = await supabase
    .from("world_state")
    .upsert(
      {
        id: objectId,
        town_id: townId,
        object_type: objectType,
        state: state,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" }
    )
    .select()
    .single();

  if (error) throw new Error(`world_state upsert failed: ${error.message}`);
  return data;
}

/**
 * Get all world objects for a town (so a player loading in can see what others changed).
 */
export async function getTownWorldState(townId) {
  const { data, error } = await supabase
    .from("world_state")
    .select("id, object_type, state, updated_at")
    .eq("town_id", townId);

  if (error) throw new Error(`world_state fetch failed: ${error.message}`);
  return data ?? [];
}