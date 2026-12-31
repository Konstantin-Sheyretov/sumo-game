// Sumo game server: play on several devices on the same Wi-Fi network.
//
//   node server.js            (or: PORT=9000 node server.js)
//
// Then open the address it prints on every device. Needs only Node.js (version 16 or
// newer): no packages to install. Works on a computer, or on an Android phone in Termux.
//
// The server runs the one game (with room.js and engine.js) and sends each device what it
// may see.
// Devices get updates over Server-Sent Events and send their choices with POST requests.
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const Room = require("./room.js");

const PORT = Number(process.env.PORT) || 8080;

// The only files the server hands out.
const FILES = {
  "/": "index.html",
  "/index.html": "index.html",
  "/style.css": "style.css",
  "/game.js": "game.js",
  "/engine.js": "engine.js",
  "/room.js": "room.js",
  "/avatars.js": "avatars.js",
  "/sound.js": "sound.js",
  "/vendor/qrcode.js": "vendor/qrcode.js",
  "/bot.js": "bot.js",
};
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

// ---------- room ----------

// The lobby, seats, presses and the game itself live in room.js (shared with online
// rooms hosted in a browser). Here we only keep each device's open event streams.
const room = Room.create({
  join: () => ({ note: "Other devices on this Wi-Fi join by opening:", code: null, urls: lanUrls() }),
});
const streams = new Map(); // device id -> Set of open event streams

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

function broadcast() {
  for (const [id, set] of streams) {
    const data = `data: ${JSON.stringify(room.messageFor(id))}\n\n`;
    for (const res of set) res.write(data);
  }
}

// ---------- HTTP ----------

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

function openEvents(req, res, id) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.write("retry: 2000\n\n");
  if (!streams.has(id)) streams.set(id, new Set());
  streams.get(id).add(res);
  room.connect(id);
  broadcast(); // this device gets its first update; the others see it online
  req.on("close", () => {
    const set = streams.get(id);
    if (set) {
      set.delete(res);
      if (!set.size) streams.delete(id);
    }
    room.disconnect(id);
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
    if (!a || !Room.validClient(a.client)) return sendJson(res, 400, { error: "Bad request." });
    let error;
    try {
      error = room.handle(a.client, a);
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
    if (!Room.validClient(id)) return sendJson(res, 400, { error: "Bad request." });
    return openEvents(req, res, id);
  }
  if (req.method === "POST" && url.pathname === "/api/action") return readAction(req, res);
  if (req.method === "GET" && FILES[url.pathname]) return serveFile(res, FILES[url.pathname]);
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found");
});

// Keep idle event streams open through phones and routers that drop quiet connections.
setInterval(() => {
  for (const set of streams.values()) for (const res of set) res.write(": ping\n\n");
}, 20000);

server.listen(PORT, "0.0.0.0", () => {
  console.log("Sumo game server is running.");
  console.log("Open one of these on every device on the same Wi-Fi:");
  for (const u of lanUrls()) console.log(`  ${u}`);
  console.log("Press Ctrl+C to stop.");
});
