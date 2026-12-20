// Sumo game server: play on several devices on the same Wi-Fi network.
//
//   node server.js            (or: PORT=9000 node server.js)
//
// Then open the address it prints on every device. Needs only Node.js (version 16 or
// newer): no packages to install. Works on a computer, or on an Android phone in Termux.
//
// The server runs the one game (with engine.js) and sends each device what it may see.
// Devices get updates over Server-Sent Events and send their choices with POST requests.
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const Engine = require("./engine.js");

const PORT = Number(process.env.PORT) || 8080;
const COLOURS = Engine.NAMES;

// The only files the server hands out.
const FILES = {
  "/": "index.html",
  "/index.html": "index.html",
  "/style.css": "style.css",
  "/game.js": "game.js",
  "/engine.js": "engine.js",
  "/bot.js": "bot.js",
};
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

// ---------- state ----------

// Each colour is "open" (for a person) or "bot"; `owner` is the device playing it.
const seats = COLOURS.map(() => ({ type: "open", owner: null }));
let game = null; // null while in the lobby
const clients = new Map(); // device id -> Set of open event streams

// Starting the game and letting a bot move need a press from every playing device.
// `votes` holds the devices that have pressed for the action now waiting ("start" in the
// lobby, "bot" on a bot's turn); it is cleared whenever the game or the seats change.
let votes = new Set();

function isOnline(id) {
  const streams = clients.get(id);
  return Boolean(streams && streams.size);
}

function seatsOf(id) {
  return seats.map((s, i) => (s.owner === id ? i : -1)).filter((i) => i >= 0);
}

// Devices that play at least one colour and are connected. Offline devices are not waited
// for, so a phone that drops out can't freeze the game (its colour can be taken over).
function playingDevices() {
  const ids = new Set(seats.map((s) => s.owner).filter((id) => id && isOnline(id)));
  return [...ids];
}

function isPlayer(id) {
  return seatsOf(id).length > 0;
}

// Spectators (devices with no colour) may only press when no player is connected at all,
// e.g. in a game of bots.
function mayVote(id) {
  return isPlayer(id) || playingDevices().length === 0;
}

// The action that is waiting for presses right now, if any.
function voteKind() {
  if (!game) return seats.every((s) => s.type === "bot" || s.owner) ? "start" : null;
  return game.offeredId !== null && game.isBot(game.offeredId) ? "bot" : null;
}

// Once every playing device has pressed (or, with no player connected, anyone has), the
// waiting action happens. Also checked when a device disconnects.
function completeIfReady() {
  const kind = voteKind();
  if (!kind || votes.size === 0) return;
  const needed = playingDevices();
  if (needed.length && !needed.every((d) => votes.has(d))) return;
  votes.clear();
  if (kind === "start") {
    startGame(seats.map((s) => (s.type === "bot" ? "bot" : "human")));
  } else {
    game.botStep();
    autoAct();
  }
}

function lanUrls() {
  const urls = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      const v4 = a.family === "IPv4" || a.family === 4;
      if (v4 && !a.internal) urls.push(`http://${a.address}:${PORT}/`);
    }
  }
  return urls.length ? urls : [`http://localhost:${PORT}/`];
}

// What one device is told: its colours, the lobby, the presses so far, and its view of the
// game. A spectator's view (no colours) shows only public information.
function messageFor(id) {
  const kind = voteKind();
  const spectators = [...clients.keys()].filter((c) => !isPlayer(c)).length;
  return {
    you: { seats: seatsOf(id), spectator: !isPlayer(id), mayVote: mayVote(id) },
    lobby: {
      seats: seats.map((s) => ({
        type: s.type,
        owner: s.owner === null ? null : s.owner === id ? "you" : "other",
        online: s.owner ? isOnline(s.owner) : false,
      })),
      spectators,
      urls: lanUrls(),
    },
    votes: kind
      ? {
          kind,
          youPressed: votes.has(id),
          devices: playingDevices().map((d) => ({ seats: seatsOf(d), you: d === id, pressed: votes.has(d) })),
        }
      : null,
    game: game ? game.view(seatsOf(id)) : null,
  };
}

function broadcast() {
  for (const [id, streams] of clients) {
    const data = `data: ${JSON.stringify(messageFor(id))}\n\n`;
    for (const res of streams) res.write(data);
  }
}

// ---------- actions ----------

function validSeat(seat) {
  return Number.isInteger(seat) && seat >= 0 && seat < seats.length;
}

function startGame(types) {
  game = Engine.create(types);
  game.start();
  autoAct();
}

// When everyone has planned, the plans are revealed and acting starts.
function autoAct() {
  if (game && game.phase === "planning" && game.allPlanned()) game.startActing();
}

// Carries out one device's request. Returns an error message, or null if it worked.
function handle(id, a) {
  const owns = (seat) => validSeat(seat) && seats[seat].owner === id;
  const before = voteKind();
  const error = doAction(id, a, owns);
  // Any change other than a press clears the presses, so everyone confirms what they see.
  if (!error && a.type !== "start" && a.type !== "bot" && a.type !== "unpress") votes.clear();
  if (voteKind() !== before) votes.clear();
  return error;
}

function doAction(id, a, owns) {
  switch (a.type) {
    case "claim": {
      if (!validSeat(a.seat)) return "No such colour.";
      const s = seats[a.seat];
      if (s.type === "bot") {
        if (game) return "That colour is a bot in this game.";
        s.type = "open";
      }
      if (s.owner && s.owner !== id && isOnline(s.owner)) return "Someone else is playing that colour.";
      s.owner = id;
      return null;
    }
    case "release":
      if (!owns(a.seat)) return "That isn't your colour.";
      seats[a.seat].owner = null;
      return null;
    case "setType": {
      if (game) return "Colours can only be changed in the lobby.";
      if (!validSeat(a.seat)) return "No such colour.";
      if (!mayVote(id)) return "Only players can change the colours. Pick a colour to play.";
      const s = seats[a.seat];
      if (a.value === "bot") {
        if (s.owner && s.owner !== id && isOnline(s.owner)) return "Someone is playing that colour.";
        s.type = "bot";
        s.owner = null;
      } else {
        s.type = "open";
      }
      return null;
    }
    case "start":
      if (game) return "A game is already running.";
      if (!seats.every((s) => s.type === "bot" || s.owner)) return "Every colour needs a player or a bot.";
      if (!mayVote(id)) return "Only players can start the game. Pick a colour to play.";
      votes.add(id);
      completeIfReady();
      return null;
    case "unpress":
      votes.delete(id);
      return null;
    case "plan":
      if (!game) return "No game is running.";
      if (!owns(a.seat)) return "That isn't your colour.";
      if (!game.submitPlan(a.seat, a.plan)) return "That plan can't be used.";
      autoAct();
      return null;
    case "act":
      if (!game || game.phase !== "acting") return "It isn't time to act.";
      if (!owns(game.offeredId)) return "It isn't your turn.";
      if (!game.actNow(a.facing)) return "That can't be done.";
      autoAct();
      return null;
    case "wait":
      if (!game || game.phase !== "acting") return "It isn't time to act.";
      if (!owns(game.offeredId)) return "It isn't your turn.";
      if (!game.waitTurn()) return "You're last still to act, so you must act now.";
      return null;
    case "bot":
      if (!game || game.offeredId === null || !game.isBot(game.offeredId)) return "It isn't a bot's turn.";
      if (!mayVote(id)) return "Only players can move the bots.";
      votes.add(id);
      completeIfReady();
      return null;
    case "restart":
      if (!game) return "No game is running.";
      if (!mayVote(id)) return "Only players can restart the game.";
      startGame(game.seats);
      return null;
    case "lobby":
      if (!mayVote(id)) return "Only players can end the game.";
      game = null;
      return null;
    default:
      return "Unknown request.";
  }
}

// ---------- HTTP ----------

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

function validClient(id) {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{6,64}$/.test(id);
}

function openEvents(req, res, id) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.write("retry: 2000\n\n");
  if (!clients.has(id)) clients.set(id, new Set());
  clients.get(id).add(res);
  broadcast(); // this device gets its first update; the others see it online
  req.on("close", () => {
    const streams = clients.get(id);
    if (streams) {
      streams.delete(res);
      if (!streams.size) clients.delete(id);
    }
    completeIfReady();
    broadcast();
  });
}

function readAction(req, res) {
  let body = "";
  req.on("data", (chunk) => {
    body += chunk;
    if (body.length > 10000) req.destroy();
  });
  req.on("end", () => {
    let a;
    try {
      a = JSON.parse(body);
    } catch (e) {
      return sendJson(res, 400, { error: "Bad request." });
    }
    if (!a || !validClient(a.client)) return sendJson(res, 400, { error: "Bad request." });
    let error;
    try {
      error = handle(a.client, a);
    } catch (e) {
      console.error(e);
      error = "Something went wrong on the server.";
    }
    if (error) return sendJson(res, 400, { error });
    sendJson(res, 200, { ok: true });
    broadcast();
  });
}

function serveFile(res, name) {
  fs.readFile(path.join(__dirname, name), (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not found");
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(name)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "GET" && url.pathname === "/api/info") return sendJson(res, 200, { sumoServer: true });
  if (req.method === "GET" && url.pathname === "/api/events") {
    const id = url.searchParams.get("client");
    if (!validClient(id)) return sendJson(res, 400, { error: "Bad request." });
    return openEvents(req, res, id);
  }
  if (req.method === "POST" && url.pathname === "/api/action") return readAction(req, res);
  if (req.method === "GET" && FILES[url.pathname]) return serveFile(res, FILES[url.pathname]);
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found");
});

// Keep idle event streams open through phones and routers that drop quiet connections.
setInterval(() => {
  for (const streams of clients.values()) for (const res of streams) res.write(": ping\n\n");
}, 20000);

server.listen(PORT, "0.0.0.0", () => {
  console.log("Sumo game server is running.");
  console.log("Open one of these on every device on the same Wi-Fi:");
  for (const u of lanUrls()) console.log(`  ${u}`);
  console.log("Press Ctrl+C to stop.");
});
