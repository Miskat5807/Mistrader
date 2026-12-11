
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  });

const fail = (message, status = 400) =>
  json({ error: message }, status);

const cleanName = (value) =>
  String(value || "Player").trim().slice(0, 18) || "Player";

const newCode = () =>
  String(Math.floor(100000 + Math.random() * 900000));

const validCode = (id) => /^\d{6}$/.test(String(id || ""));

function getToken(request) {
  return request.headers.get("x-player-token") || "";
}

async function getRoom(db, id) {
  return db.prepare(
    "SELECT * FROM rooms WHERE id = ?"
  ).bind(id).first();
}

function playerIndex(room, token) {
  if (room.player1_token === token) return 1;
  if (room.player2_token === token) return 2;
  return 0;
}

function roomView(room, index) {
  return {
    roomId: room.id,
    state: room.state,
    players: [
      {
        name: room.player1_name,
        ready: room.secret1 !== null
      },
      ...(room.player2_token ? [{
        name: room.player2_name,
        ready: room.secret2 !== null
      }] : [])
    ],
    history: JSON.parse(room.history || "[]"),
    myTurn: room.turn_player === index,
    meReady: index === 1
      ? room.secret1 !== null
      : room.secret2 !== null,
    youWon: room.winner_player === index,
    winnerName:
      room.winner_player === 1
        ? room.player1_name
        : room.winner_player === 2
        ? room.player2_name
        : ""
  };
}

export async function onRequest({ request, env }) {
  if (!env.DB) {
    return fail("D1 database binding DB is missing.", 503);
  }

  const token = getToken(request);

  if (!/^[a-f0-9]{40,80}$/i.test(token)) {
    return fail("Player session missing. Reload the page.", 401);
  }

  const url = new URL(request.url);
  const action = url.pathname.split("/").filter(Boolean).pop();

  let data = {};

  if (request.method !== "GET") {
    try {
      data = await request.json();
    } catch {
      return fail("Invalid JSON body.");
    }
  }

  try {
    if (action === "create" && request.method === "POST") {
      const name = cleanName(data.name);

      for (let i = 0; i < 8; i++) {
        const id = newCode();

        try {
          await env.DB.prepare(`
            INSERT INTO rooms
            (id, player1_token, player1_name, state, history, created_at)
            VALUES (?, ?, ?, 'waiting', '[]', ?)
          `).bind(id, token, name, Date.now()).run();

          return json({ roomId: id });
        } catch (error) {
          if (!String(error.message).includes("UNIQUE")) {
            throw error;
          }
        }
      }

      return fail("Could not create room. Try again.", 503);
    }

    if (action === "join" && request.method === "POST") {
      const id = String(data.roomId || "");

      if (!validCode(id)) {
        return fail("Room code must have 6 digits.");
      }

      const name = cleanName(data.name);

      const result = await env.DB.prepare(`
        UPDATE rooms
        SET player2_token = ?,
            player2_name = ?,
            state = 'choosing'
        WHERE id = ?
          AND state = 'waiting'
          AND player2_token IS NULL
          AND player1_token <> ?
      `).bind(token, name, id, token).run();

      if (!result.meta.changes) {
        const room = await getRoom(env.DB, id);

        if (!room) return fail("Room not found.", 404);

        if (
          room.player1_token === token ||
          room.player2_token === token
        ) {
          return json({ roomId: id });
        }

        return fail("Room is full or already started.", 409);
      }

      return json({ roomId: id });
    }

    if (action === "match" && request.method === "POST") {
      const name = cleanName(data.name);

      const waiting = await env.DB.prepare(`
        SELECT id FROM rooms
        WHERE state = 'waiting'
          AND player2_token IS NULL
          AND player1_token <> ?
        ORDER BY created_at ASC
        LIMIT 10
      `).bind(token).all();

      for (const candidate of waiting.results || []) {
        const result = await env.DB.prepare(`
          UPDATE rooms
          SET player2_token = ?,
              player2_name = ?,
              state = 'choosing'
          WHERE id = ?
            AND state = 'waiting'
            AND player2_token IS NULL
        `).bind(token, name, candidate.id).run();

        if (result.meta.changes) {
          return json({ roomId: candidate.id });
        }
      }

      for (let i = 0; i < 8; i++) {
        const id = newCode();

        try {
          await env.DB.prepare(`
            INSERT INTO rooms
            (id, player1_token, player1_name, state, history, created_at)
            VALUES (?, ?, ?, 'waiting', '[]', ?)
          `).bind(id, token, name, Date.now()).run();

          return json({ roomId: id });
        } catch (error) {
          if (!String(error.message).includes("UNIQUE")) {
            throw error;
          }
        }
      }

      return fail("Matchmaking is busy. Try again.", 503);
    }

    const id = request.method === "GET"
      ? url.searchParams.get("roomId")
      : data.roomId;

    if (!validCode(id)) {
      return fail("Room code must have 6 digits.");
    }

    const room = await getRoom(env.DB, id);

    if (!room) return fail("Room not found.", 404);

    const index = playerIndex(room, token);

    if (!index) {
      return fail("You are not a member of this room.", 403);
    }

    if (action === "room" && request.method === "GET") {
      return json(roomView(room, index));
    }

    if (action === "secret" && request.method === "POST") {
      const number = Number(data.number);

      if (!Number.isInteger(number) || number < 1 || number > 100) {
        return fail("Choose a number from 1 to 100.");
      }

      if (room.state !== "choosing") {
        return fail("Secret selection is closed.", 409);
      }

      const column = index === 1 ? "secret1" : "secret2";
      const tokenColumn = index === 1
        ? "player1_token"
        : "player2_token";

      const result = await env.DB.prepare(`
        UPDATE rooms
        SET ${column} = ?
        WHERE id = ?
          AND state = 'choosing'
          AND ${column} IS NULL
          AND ${tokenColumn} = ?
      `).bind(number, id, token).run();

      if (!result.meta.changes) {
        return fail("Your secret is already locked.", 409);
      }

      await env.DB.prepare(`
        UPDATE rooms
        SET state = 'playing', turn_player = 1
        WHERE id = ?
          AND state = 'choosing'
          AND secret1 IS NOT NULL
          AND secret2 IS NOT NULL
      `).bind(id).run();

      return json({ ok: true });
    }

    if (action === "guess" && request.method === "POST") {
      const number = Number(data.number);

      if (!Number.isInteger(number) || number < 1 || number > 100) {
        return fail("Guess must be from 1 to 100.");
      }

      if (room.state !== "playing" || room.turn_player !== index) {
        return fail("It is not your turn.", 409);
      }

      const secret = index === 1
        ? room.secret2
        : room.secret1;

      if (secret === null || secret === undefined) {
        return fail("Opponent secret is not ready.", 409);
      }

      const hint = number === secret
        ? "Correct! 🎯"
        : number < secret
        ? "Higher ↑"
        : "Lower ↓";

      const history = JSON.parse(room.history || "[]");

      history.push({
        playerName: index === 1
          ? room.player1_name
          : room.player2_name,
        number,
        hint,
        at: Date.now()
      });

      const won = number === secret;

      const result = await env.DB.prepare(`
        UPDATE rooms
        SET history = ?,
            state = ?,
            winner_player = ?,
            turn_player = ?
        WHERE id = ?
          AND state = 'playing'
          AND turn_player = ?
          AND history = ?
      `).bind(
        JSON.stringify(history),
        won ? "finished" : "playing",
        won ? index : null,
        won ? null : (index === 1 ? 2 : 1),
        id,
        index,
        room.history || "[]"
      ).run();

      if (!result.meta.changes) {
        return fail("Turn changed. Please try again.", 409);
      }

      return json({ ok: true, hint });
    }

    return fail("Unknown API action.", 404);

  } catch (error) {
    return fail("Server error. Please retry.", 500);
  }
}
