import { api } from "./api.js";
import "./style.css";

const app = document.querySelector("#app");

let roomId = "";
let playerName = "";
let mySecret = null;
let roomData = null;
let busy = false;

function render() {
  app.innerHTML = `
    <main class="container">
      <header class="brand">
        <h1>MISTRADER</h1>
        <p>NUMBER BATTLE</p>
      </header>

      <section class="panel">
        <h2>1 VS 1 BATTLE</h2>
        <p class="muted">Challenge your friend. Guess the secret number!</p>

        <input id="playerName" placeholder="Your name" maxlength="16"
          value="${playerName}" />

        <button id="create">CREATE ROOM</button>

        <div class="separator">OR JOIN A ROOM</div>

        <input id="roomCode" placeholder="Enter 6-digit room code"
          maxlength="6" inputmode="numeric" />

        <button id="join" class="secondary">JOIN ROOM</button>
        <button id="random" class="secondary">RANDOM MATCH</button>

        <div id="message"></div>
      </section>

      <section id="game"></section>
    </main>
  `;

  document.querySelector("#create").onclick = createRoom;
  document.querySelector("#join").onclick = joinRoom;
  document.querySelector("#random").onclick = randomMatch;
}

function message(text) {
  const el = document.querySelector("#message");
  if (el) el.textContent = text;
}

function getName() {
  playerName = document.querySelector("#playerName").value.trim();

  if (!playerName) {
    message("Please enter your name.");
    return false;
  }

  return true;
}

async function createRoom() {
  if (busy || !getName()) return;
  busy = true;

  try {
    const result = await api("create", { name: playerName });
    roomId = result.room.id;
    roomData = result.room;
    showRoom();
  } catch (error) {
    message(error.message);
  } finally {
    busy = false;
  }
}

async function joinRoom() {
  if (busy || !getName()) return;

  const code = document.querySelector("#roomCode").value.trim();

  if (!/^\d{6}$/.test(code)) {
    message("Enter a valid 6-digit room code.");
    return;
  }

  busy = true;

  try {
    const result = await api("join", {
      roomId: code,
      name: playerName
    });

    roomId = result.room.id;
    roomData = result.room;
    showRoom();
  } catch (error) {
    message(error.message);
  } finally {
    busy = false;
  }
}

async function randomMatch() {
  if (busy || !getName()) return;
  busy = true;

  try {
    const result = await api("match", { name: playerName });
    roomId = result.room.id;
    roomData = result.room;
    showRoom();
  } catch (error) {
    message(error.message);
  } finally {
    busy = false;
  }
}

function showRoom() {
  const game = document.querySelector("#game");

  game.innerHTML = `
    <section class="panel">
      <h2>YOUR ROOM</h2>
      <div class="room-code">${roomId}</div>
      <button id="share">SHARE INVITE</button>

      <p id="status">Waiting for opponent...</p>

      <div id="secretArea"></div>
      <div id="battleArea"></div>
    </section>
  `;

  document.querySelector("#share").onclick = async () => {
    const url = location.origin + "?room=" + roomId;

    if (navigator.share) {
      await navigator.share({
        title: "MISTRADER Number Battle",
        text: "Join my Number Battle room!",
        url
      });
    } else {
      await navigator.clipboard.writeText(url);
      message("Invite link copied!");
    }
  };

  refreshRoom();
  setInterval(() => {
    if (roomId) refreshRoom();
  }, 2500);
}

async function refreshRoom() {
  if (!roomId) return;

  try {
    const result = await api("room", { id: roomId }, "GET");
    roomData = result.room;

    const status = document.querySelector("#status");
    if (!status) return;

    if (roomData.state === "waiting") {
      status.textContent = "Waiting for another player...";
      return;
    }

    status.textContent = "Opponent connected!";

    if (roomData.state === "playing") {
      showSecretChoice();
      showBattle();
    }

    if (roomData.state === "finished") {
      status.textContent = "Game finished!";
    }
  } catch (error) {
    message(error.message);
  }
}

function showSecretChoice() {
  const area = document.querySelector("#secretArea");
  if (!area || mySecret !== null) return;

  area.innerHTML = `
    <h3>Choose your secret number</h3>
    <p class="muted">Choose a number between 1 and 100.</p>
    <input id="secret" type="number" min="1" max="100"
      placeholder="Your secret number" />
    <button id="lock">LOCK NUMBER</button>
  `;

  document.querySelector("#lock").onclick = async () => {
    const number = Number(document.querySelector("#secret").value);

    if (!Number.isInteger(number) || number < 1 || number > 100) {
      message("Choose a number from 1 to 100.");
      return;
    }

    try {
      await api("secret", { roomId, number });
      mySecret = number;
      area.innerHTML = "<p>Your secret number is locked!</p>";
      refreshRoom();
    } catch (error) {
      message(error.message);
    }
  };
}

function showBattle() {
  const area = document.querySelector("#battleArea");
  if (!area || roomData.state !== "playing") return;

  area.innerHTML = `
    <h3>Guess opponent's number</h3>
    <input id="guess" type="number" min="1" max="100"
      placeholder="Enter your guess" />
    <button id="submitGuess">SUBMIT GUESS</button>
    <div id="history"></div>
  `;

  document.querySelector("#submitGuess").onclick = async () => {
    const number = Number(document.querySelector("#guess").value);

    if (!Number.isInteger(number) || number < 1 || number > 100) {
      message("Enter a number between 1 and 100.");
      return;
    }

    try {
      const result = await api("guess", { roomId, guess: number });
      message(result.hint || "Guess submitted!");
      refreshRoom();
    } catch (error) {
      message(error.message);
    }
  };
}

render();

const params = new URLSearchParams(location.search);
const invitedRoom = params.get("room");

if (invitedRoom) {
  document.querySelector("#roomCode").value = invitedRoom;
}
