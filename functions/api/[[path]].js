function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store"
    }
  });
}

function getToken(request) {
  return request.headers.get("x-player-token") || "";
}

function validToken(token) {
  return /^[a-f0-9]{40,80}$/i.test(token);
}

function makeId() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

async function getRoom(db, id) {
  return db.prepare("SELECT * FROM rooms WHERE id = ?").bind(id).first();
}

function roomView(room, token) {
  const player = room.player1_token === token ? 1 : 2;

  return {
    id: room.id,
    state: room.state,
    player,
    player1: room.player1_name,
    player2: room.player2_name,
    ready1: room.secret1 !== null,
    ready2: room.secret2 !== null,
    turn: room.turn_player,
    winner: room.winner_player,
    history: JSON.parse(room.history || "[]")
  };
}

async function handle(request, env, action) {
  const db = env.DB;
  const token = getToken(request);

  if (!db) return json({ error: "Database binding DB missing" }, 500);
  if (!validToken(token)) return json({ error: "Invalid player token" }, 401);

  const method = request.method;
  let data = {};

  if (method === "POST") {
    data = await request.json().catch(() => ({}));
  }

  if (action === "create" && method === "POST") {
    const name = String(data.name || "").trim().slice(0, 16);
    if (!name) return json({ error: "Enter your name" }, 400);

    let id;
    let exists;

    do {
      id = makeId();
      exists = await getRoom(db, id);
    } while (exists);

    await db.prepare(`
      INSERT INTO rooms
      (id, player1_token, player1_name, state, history, created_at)
      VALUES (?, ?, ?, 'waiting', '[]', ?)
    `).bind(id, token, name, Date.now()).run();

    const room = await getRoom(db, id);
    return json({ room: roomView(room, token) });
  }

  if (action === "join" && method === "POST") {
    const id = String(data.roomId || "");
    const name = String(data.name || "").trim().slice(0, 16);
    const room = await getRoom(db, id);

    if (!room) return json({ error: "Room not found" }, 404);
    if (!name) return json({ error: "Enter your name" }, 400);

    if (room.player1_token === token) {
      return json({ room: roomView(room, token) });
    }

    if (room.player2_token && room.player2_token !== token) {
      return json({ error: "Room is full" }, 409);
    }

    if (room.state !== "waiting" && room.player2_token !== token) {
      return json({ error: "Game already started" }, 409);
    }

    await db.prepare(`
      UPDATE rooms
      SET player2_token = ?, player2_name = ?, state = 'playing', turn_player = 1
      WHERE id = ? AND state = 'waiting' AND player2_token IS NULL
    `).bind(token, name, id).run();

    const updated = await getRoom(db, id);
    return json({ room: roomView(updated, token) });
  }

  if (action === "match" && method === "POST") {
    const name = String(data.name || "").trim().slice(0, 16);
    if (!name) return json({ error: "Enter your name" }, 400);

    const waiting = await db.prepare(`
      SELECT * FROM rooms
      WHERE state = 'waiting' AND player2_token IS NULL
      AND player1_token != ?
      ORDER BY created_at ASC LIMIT 1
    `).bind(token).first();

    if (waiting) {
      await db.prepare(`
        UPDATE rooms SET player2_token = ?, player2_name = ?,
        state = 'playing', turn_player = 1
        WHERE id = ? AND state = 'waiting' AND player2_token IS NULL
      `).bind(token, name, waiting.id).run();

      const updated = await getRoom(db, waiting.id);
      return json({ room: roomView(updated, token) });
    }

    let id;
    do {
      id = makeId();
    } while (await getRoom(db, id));

    await db.prepare(`
      INSERT INTO rooms
      (id, player1_token, player1_name, state, history, created_at)
      VALUES (?, ?, ?, 'waiting', '[]', ?)
    `).bind(id, token, name, Date.now()).run();

    const room = await getRoom(db, id);
    return json({ room: roomView(room, token) });
  }

  if (action === "room" && method === "GET") {
    const id = new URL(request.url).searchParams.get("id") || "";
    const room = await getRoom(db, id);

    if (!room) return json({ error: "Room not found" }, 404);

    if (room.player1_token !== token && room.player2_token !== token) {
      return json({ error: "You are not in this room" }, 403);
    }

    return json({ room: roomView(room, token) });
  }

  if (action === "secret" && method === "POST") {
    const id = String(data.roomId || "");
    const number = Number(data.number);
    const room = await getRoom(db, id);

    if (!room) return json({ error: "Room not found" }, 404);
    if (!Number.isInteger(number) || number < 1 || number > 100) {
      return json({ error: "Choose a number from 1 to 100" }, 400);
    }

    let column;

    if (room.player1_token === token) column = "secret1";
    else if (room.player2_token === token) column = "secret2";
    else return json({ error: "Not a room player" }, 403);

    if (room.state !== "playing") return json({ error: "Game is not ready" }, 400);
    if (room[column] !== null) return json({ error: "Secret already locked" }, 409);

    await db.prepare(`UPDATE rooms SET ${column} = ? WHERE id = ? AND ${column} IS NULL`)
      .bind(number, id).run();

    return json({ ok: true });
  }

  if (action === "guess" && method === "POST") {
    const id = String(data.roomId || "");
    const guess = Number(data.guess);
    const room = await getRoom(db, id);

    if (!room) return json({ error: "Room not found" }, 404);
    if (!Number.isInteger(guess) || guess < 1 || guess > 100) {
      return json({ error: "Guess must be between 1 and 100" }, 400);
    }

    let player;
    let opponentSecret;

    if (room.player1_token === token) {
      player = 1;
      opponentSecret = room.secret2;
    } else if (room.player2_token === token) {
      player = 2;
      opponentSecret = room.secret1;
    } else {
      return json({ error: "Not a room player" }, 403);
    }

    if (room.state !== "playing") return json({ error: "Game is not active" }, 400);
    if (room.secret1 === null || room.secret2 === null) {
      return json({ error: "Both players must lock their numbers first" }, 400);
    }
    if (room.turn_player !== player) return json({ error: "Wait for your turn" }, 409);

    const hint = guess === opponentSecret
      ? "Correct! You won!"
      : guess < opponentSecret
        ? "Higher"
        : "Lower";

    const history = JSON.parse(room.history || "[]");
    history.push({ player, guess, hint, time: Date.now() });

    const won = guess === opponentSecret;

    await db.prepare(`
      UPDATE rooms
      SET history = ?, turn_player = ?, state = ?, winner_player = ?
      WHERE id = ? AND state = 'playing' AND turn_player = ?
    `).bind(
      JSON.stringify(history),
      won ? player : (player === 1 ? 2 : 1),
      won ? "finished" : "playing",
      won ? player : null,
      id,
      player
    ).run();

    return json({ hint, won });
  }

  return json({ error: "Unknown action or method" }, 404);
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const action = url.pathname.split("/").pop();

  try {
    return await handle(context.request, context.env, action);
  } catch (error) {
    return json({ error: error.message || "Server error" }, 500);
  }
}
