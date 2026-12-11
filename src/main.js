
import { api } from "./api.js";
import "./style.css";

const $ = (selector) => document.querySelector(selector);

let room = "";
let pollTimer = null;

function showMessage(message) {
  const el = $("#message");
  if (el) el.textContent = message || "";
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

function safe(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function playerName() {
  return ($("#player-name")?.value || "Player")
    .trim()
    .slice(0, 18) || "Player";
}

function shell(content) {
  $("#app").innerHTML = `
    <div class="page">
      <header class="topbar">
        <div class="brand-mark">M</div>
        <div class="brand-copy">
          <strong>MISTRADER</strong>
          <span>NUMBER BATTLE</span>
        </div>
        <div class="online"><i></i> ONLINE</div>
      </header>

      ${content}

      <footer>© MISTRADER · PLAY FAIR · HAVE FUN</footer>
    </div>
  `;
}

function home() {
  stopPolling();
  room = "";

  history.replaceState({}, "", location.pathname);

  shell(`
    <main class="hero">
      <div class="eyebrow">
        <span></span> REAL-TIME 1 VS 1 GAME
      </div>

      <h1>
        GUESS SMART.<br>
        <em>WIN THE BATTLE.</em>
      </h1>

      <p class="intro">
        Challenge a friend, lock your secret number,
        and take turns guessing. First to find the number wins.
      </p>

      <section class="panel">
        <label for="player-name">YOUR PLAYER NAME</label>
        <input
          id="player-name"
          maxlength="18"
          placeholder="Enter your name"
          autocomplete="nickname"
        />

        <button id="create" class="primary">
          ＋ Create private room
        </button>

        <button id="random" class="secondary">
          ⚡ Find random player
        </button>

        <div class="or">
          <span>OR JOIN WITH A CODE</span>
        </div>

        <label for="room-code">SIX-DIGIT ROOM CODE</label>

        <input
          id="room-code"
          inputmode="numeric"
          maxlength="6"
          placeholder="000000"
        />

        <button id="join" class="outline">
          Join room <b>→</b>
        </button>
      </section>

      <div class="features">
        <div><b>01</b><span>Private rooms</span></div>
        <div><b>02</b><span>Live turns</span></div>
        <div><b>03</b><span>Higher / Lower hints</span></div>
      </div>

      <div id="message" class="message"></div>
    </main>
  `);

  const run = async (fn) => {
    showMessage("Connecting…");

    try {
      await fn();
    } catch (error) {
      showMessage(error.message);
    }
  };

  $("#create").onclick = () => run(async () => {
    const result = await api("create", {
      name: playerName()
    });

    await enterRoom(result.roomId);
  });

  $("#random").onclick = () => run(async () => {
    const result = await api("match", {
      name: playerName()
    });

    await enterRoom(result.roomId);
  });

  $("#join").onclick = () => run(async () => {
    const result = await api("join", {
      roomId: $("#room-code").value.trim(),
      name: playerName()
    });

    await enterRoom(result.roomId);
  });

  const invite = new URLSearchParams(location.search).get("room");

  if (invite) {
    $("#room-code").value = invite;
  }
}

async function enterRoom(id) {
  room = id;

  history.replaceState(
    {},
    "",
    `${location.pathname}?room=${id}`
  );

  shell(`
    <main class="game">

      <div class="game-head">
        <div>
          <div class="eyebrow">PRIVATE MATCH</div>
          <h1>ROOM <em>${id}</em></h1>
        </div>

        <button id="leave" class="small-btn">
          Leave
        </button>
      </div>

      <section class="panel room-panel">

        <div class="share-row">
          <span>INVITE YOUR OPPONENT</span>
          <button id="share" class="copy-btn">
            Share invite ↗
          </button>
        </div>

        <div id="players" class="players"></div>

        <div id="status" class="status">
          Loading match…
        </div>

        <div id="play-area"></div>

        <div class="activity">
          <h3>Match activity</h3>
          <div id="history"></div>
        </div>

      </section>

      <div id="message" class="message"></div>
    </main>
  `);

  $("#leave").onclick = home;

  $("#share").onclick = async () => {
    const url =
      `${location.origin}${location.pathname}?room=${id}`;

    const text =
      `Join my MISTRADER Number Battle room: ${id}`;

    try {
      if (navigator.share) {
        await navigator.share({
          title: "MISTRADER Number Battle",
          text,
          url
        });
      } else {
        await navigator.clipboard.writeText(
          `${text} ${url}`
        );

        showMessage("Invite link copied.");
      }
    } catch {
      try {
        await navigator.clipboard.writeText(
          `${text} ${url}`
        );

        showMessage("Invite link copied.");
      } catch {
        showMessage(url);
      }
    }
  };

  await refreshRoom();

  pollTimer = setInterval(refreshRoom, 2500);
}

async function refreshRoom() {
  if (!room) return;

  try {
    const data = await api(
      "room",
      { roomId: room },
      "GET"
    );

    const players = data.players || [];

    $("#players").innerHTML = players.map((p, i) => `
      <div class="player-card">
        <span>PLAYER ${i + 1}</span>
        <strong>${safe(p.name)}</strong>
        <small>
          ${p.ready ? "SECRET LOCKED" : "WAITING"}
        </small>
      </div>
    `).join("") + (
      players.length < 2
        ? `
          <div class="player-card waiting">
            <span>PLAYER 2</span>
            <strong>Waiting…</strong>
            <small>NOT CONNECTED</small>
          </div>
        `
        : ""
    );

    const status =
      data.state === "waiting"
        ? "Waiting for player 2 to join…"
        : data.state === "choosing"
        ? "Both players must lock a secret number."
        : data.state === "playing"
        ? (
            data.myTurn
              ? "Your turn. Make a guess!"
              : "Opponent's turn. Stay sharp…"
          )
        : `Match finished · ${data.winnerName || "Game over"}`;

    $("#status").textContent = status;

    let controls = "";

    if (data.state === "choosing" && !data.meReady) {
      controls = `
        <div class="game-action">
          <h2>Choose your secret</h2>
          <p>
            Pick a number from 1 to 100.
            Your opponent cannot see it.
          </p>

          <input
            id="secret-number"
            type="number"
            min="1"
            max="100"
            placeholder="1–100"
            inputmode="numeric"
          />

          <button id="lock-secret" class="primary">
            Lock my number
          </button>
        </div>
      `;
    } else if (
      data.state === "choosing" && data.meReady
    ) {
      controls = `
        <div class="waiting-note">
          ✓ Your secret is locked.
          Waiting for your opponent…
        </div>
      `;
    } else if (
      data.state === "playing" && data.myTurn
    ) {
      controls = `
        <div class="game-action">
          <h2>Guess the number</h2>
          <p>
            Enter your guess.
            The hint will tell you higher or lower.
          </p>

          <input
            id="guess-number"
            type="number"
            min="1"
            max="100"
            placeholder="Your guess"
            inputmode="numeric"
          />

          <button id="submit-guess" class="primary">
            Submit guess
          </button>
        </div>
      `;
    } else if (data.state === "playing") {
      controls = `
        <div class="waiting-note">
          Opponent is thinking.
          Your turn will appear here.
        </div>
      `;
    } else if (data.state === "finished") {
      controls = `
        <div class="result">
          <div class="trophy">
            ${data.youWon ? "🏆" : "🎯"}
          </div>

          <h2>
            ${data.youWon ? "YOU WON!" : "MATCH COMPLETE"}
          </h2>

          <p>
            ${safe(data.winnerName)} found the number.
          </p>

          <button id="back-home" class="primary">
            Back to home
          </button>
        </div>
      `;
    }

    $("#play-area").innerHTML = controls;

    $("#history").innerHTML =
      (data.history || [])
        .slice()
        .reverse()
        .map((item) => `
          <div class="history-item">
            <span>
              ${safe(item.playerName)}
              guessed <b>${item.number}</b>
            </span>
            <strong>${safe(item.hint)}</strong>
          </div>
        `)
        .join("") ||
      `<p class="empty">
        No guesses yet. The battle is about to begin.
      </p>`;

    if ($("#lock-secret")) {
      $("#lock-secret").onclick = async () => {
        try {
          const number = Number(
            $("#secret-number").value
          );

          await api("secret", {
            roomId: room,
            number
          });

          await refreshRoom();
        } catch (error) {
          showMessage(error.message);
        }
      };
    }

    if ($("#submit-guess")) {
      $("#submit-guess").onclick = async () => {
        try {
          const number = Number(
            $("#guess-number").value
          );

          const result = await api("guess", {
            roomId: room,
            number
          });

          showMessage(result.hint);

          await refreshRoom();
        } catch (error) {
          showMessage(error.message);
        }
      };
    }

    if ($("#back-home")) {
      $("#back-home").onclick = home;
    }

  } catch (error) {
    showMessage(error.message);
  }
}

home();
        
