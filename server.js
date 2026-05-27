// server.js — Herm I & Herm II multiplayer backend
import "dotenv/config";
import { WebSocketServer, WebSocket } from "ws";
import { createServer } from "http";
import { applyPeaceDelta, getPeaceState, getGlobalPeace } from "./handlers/peace.js";
import { enterZone, leaveZone, getAllZones } from "./handlers/zones.js";
import { postMessage, getMessages } from "./handlers/messages.js";
import { setObjectState, getTownWorldState } from "./handlers/worldstate.js";

// ── HTTP server (needed for Render health checks) ─────────────────────────
const http = createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", clients: clients.size }));
  } else {
    res.writeHead(404);
    res.end();
  }
});

const PORT = process.env.PORT || 3000;
const wss = new WebSocketServer({ server: http });

// ── Connected clients: Map<playerId, WebSocket> ───────────────────────────
const clients = new Map();

// ── Helpers ───────────────────────────────────────────────────────────────

/** Send a JSON message to a specific player (if connected). */
function sendTo(playerId, payload) {
  const ws = clients.get(playerId);
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

/** Broadcast to all connected clients except the sender. */
function broadcast(senderPlayerId, payload) {
  for (const [pid, ws] of clients) {
    if (pid !== senderPlayerId && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }
}

/** Send error back to caller. */
function sendError(ws, code, message) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "error", code, message }));
  }
}

// ── Message router ────────────────────────────────────────────────────────
async function handleMessage(ws, raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    return sendError(ws, "bad_json", "Message must be valid JSON");
  }

  const { type } = msg;

  // ── auth — first message every client must send ───────────────────────
  if (type === "auth") {
    const { player_id } = msg;
    const valid = ["herm_1", "herm_2"];
    if (!valid.includes(player_id)) {
      return sendError(ws, "bad_player_id", "player_id must be herm_1 or herm_2");
    }

    // Kick any stale connection for this player
    const existing = clients.get(player_id);
    if (existing && existing !== ws) {
      existing.close(4000, "replaced");
    }

    clients.set(player_id, ws);
    ws._playerId = player_id;

    // Send them the current world snapshot
    try {
      const globalScore = await getGlobalPeace();
      const zones = await getAllZones();
      ws.send(
        JSON.stringify({
          type: "auth_ok",
          player_id,
          global_score: globalScore,
          zones, // [{player_id, zone_id}, ...]
        })
      );
      console.log(`[auth] ${player_id} connected`);
    } catch (err) {
      sendError(ws, "snapshot_failed", err.message);
    }
    return;
  }

  // All other messages require authentication
  const playerId = ws._playerId;
  if (!playerId) {
    return sendError(ws, "not_authed", "Send auth first");
  }

  switch (type) {
    // ── zone_enter — player walks into a town / area ─────────────────────
    case "zone_enter": {
      const { zone_id } = msg;
      if (!zone_id) return sendError(ws, "missing_field", "zone_id required");

      try {
        const result = await enterZone(playerId, zone_id);
        if (!result.ok) {
          // Other player is there — block entry
          ws.send(JSON.stringify({ type: "zone_blocked", ...result }));
          return;
        }

        ws.send(JSON.stringify({ type: "zone_entered", zone_id }));

        // Tell the other player where you are (so their UI can show it)
        broadcast(playerId, {
          type: "player_zone_update",
          player_id: playerId,
          zone_id,
        });

        // Send them the local peace state for this town
        // zone_id may be "town_01", "town_02", etc — map to town int id
        // For now we pass zone_id as town identifier; adjust if your towns
        // table uses numeric ids — you'll want a lookup here.
        console.log(`[zone] ${playerId} entered ${zone_id}`);
      } catch (err) {
        sendError(ws, "zone_error", err.message);
      }
      break;
    }

    // ── zone_leave ────────────────────────────────────────────────────────
    case "zone_leave": {
      try {
        await leaveZone(playerId);
        broadcast(playerId, {
          type: "player_zone_update",
          player_id: playerId,
          zone_id: null,
        });
        console.log(`[zone] ${playerId} left their zone`);
      } catch (err) {
        sendError(ws, "zone_error", err.message);
      }
      break;
    }

    // ── peace_request — player asks for current peace in a town ──────────
    case "peace_request": {
      const { town_id } = msg;
      if (!town_id) return sendError(ws, "missing_field", "town_id required");

      try {
        const state = await getPeaceState(town_id);
        ws.send(JSON.stringify({ type: "peace_state", ...state }));
      } catch (err) {
        sendError(ws, "peace_error", err.message);
      }
      break;
    }

    // ── peace_delta — game reports a peace change (quest done, bridge burned…)
    case "peace_delta": {
      const { town_id, delta, description } = msg;
      if (town_id == null || delta == null) {
        return sendError(ws, "missing_field", "town_id and delta required");
      }

      try {
        const state = await applyPeaceDelta(town_id, delta, playerId, description);

        // Echo updated state to both players
        const payload = { type: "peace_state", ...state };
        ws.send(JSON.stringify(payload));
        broadcast(playerId, payload);

        console.log(
          `[peace] ${playerId} delta=${delta} town=${town_id} → local=${state.localScore} global=${state.globalScore}`
        );
      } catch (err) {
        sendError(ws, "peace_error", err.message);
      }
      break;
    }

    // ── wall_post — write a message on a wall ────────────────────────────
    case "wall_post": {
      const { town_id, content, pos_x, pos_y } = msg;
      if (!town_id || !content) {
        return sendError(ws, "missing_field", "town_id and content required");
      }

      try {
        const record = await postMessage(
          playerId,
          town_id,
          content,
          pos_x ?? 0,
          pos_y ?? 0
        );

        // Confirm to sender
        ws.send(JSON.stringify({ type: "wall_post_ok", message: record }));

        // Notify the other player (they'll see it next time they visit)
        broadcast(playerId, {
          type: "wall_new_message",
          town_id,
          message: record,
        });

        console.log(`[wall] ${playerId} posted in ${town_id}: "${content}"`);
      } catch (err) {
        sendError(ws, "wall_error", err.message);
      }
      break;
    }

    // ── wall_fetch — read messages in a town ─────────────────────────────
    case "wall_fetch": {
      const { town_id } = msg;
      if (!town_id) return sendError(ws, "missing_field", "town_id required");

      try {
        const messages = await getMessages(town_id);
        ws.send(JSON.stringify({ type: "wall_messages", town_id, messages }));
      } catch (err) {
        sendError(ws, "wall_error", err.message);
      }
      break;
    }

    // ── world_state_set — player burns bridge, destroys house, etc. ──────
    case "world_state_set": {
      const { object_id, town_id, object_type, state } = msg;
      if (!object_id || !town_id || !object_type || !state) {
        return sendError(ws, "missing_field", "object_id, town_id, object_type, state required");
      }

      try {
        const record = await setObjectState(object_id, town_id, object_type, state);

        // Tell the other player so they see the same world
        broadcast(playerId, {
          type: "world_state_update",
          ...record,
        });

        ws.send(JSON.stringify({ type: "world_state_ok", ...record }));
        console.log(`[world] ${playerId} set ${object_id} → ${state}`);
      } catch (err) {
        sendError(ws, "world_error", err.message);
      }
      break;
    }

    // ── world_state_fetch — load all changed objects in a town ───────────
    case "world_state_fetch": {
      const { town_id } = msg;
      if (!town_id) return sendError(ws, "missing_field", "town_id required");

      try {
        const objects = await getTownWorldState(town_id);
        ws.send(
          JSON.stringify({ type: "world_state_snapshot", town_id, objects })
        );
      } catch (err) {
        sendError(ws, "world_error", err.message);
      }
      break;
    }

    default:
      sendError(ws, "unknown_type", `Unknown message type: ${type}`);
  }
}

// ── WebSocket lifecycle ───────────────────────────────────────────────────
wss.on("connection", (ws, req) => {
  console.log(`[ws] new connection from ${req.socket.remoteAddress}`);
  ws._playerId = null;

  ws.on("message", (data) => handleMessage(ws, data.toString()));

  ws.on("close", async () => {
    if (ws._playerId) {
      clients.delete(ws._playerId);
      try {
        await leaveZone(ws._playerId);
        broadcast(ws._playerId, {
          type: "player_zone_update",
          player_id: ws._playerId,
          zone_id: null,
        });
      } catch {}
      console.log(`[ws] ${ws._playerId} disconnected`);
    }
  });

  ws.on("error", (err) => {
    console.error(`[ws] error for ${ws._playerId ?? "unauthenticated"}:`, err.message);
  });
});

http.listen(PORT, () => {
  console.log(`Herm server running on port ${PORT}`);
});