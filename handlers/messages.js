// handlers/messages.js
import { supabase } from "../supabase.js";

const MAX_LENGTH = 80;

/**
 * Post a wall message in a town.
 */
export async function postMessage(playerId, townId, content, posX, posY) {
  const trimmed = String(content).slice(0, MAX_LENGTH);

  const { data, error } = await supabase
    .from("wall_messages")
    .insert({
      player_id: playerId,
      town_id: townId,
      content: trimmed,
      pos_x: posX,
      pos_y: posY,
    })
    .select()
    .single();

  if (error) throw new Error(`wall_messages insert failed: ${error.message}`);
  return data;
}

/**
 * Fetch all wall messages for a town, newest first (limit 20).
 */
export async function getMessages(townId) {
  const { data, error } = await supabase
    .from("wall_messages")
    .select("id, player_id, content, pos_x, pos_y, created_at")
    .eq("town_id", townId)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) throw new Error(`wall_messages fetch failed: ${error.message}`);
  return data ?? [];
}