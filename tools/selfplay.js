// Headless games between bots, to check the bot's speed and strength.
//
//   node tools/selfplay.js [games] [seats]
//
// seats is a 4-letter string, one letter per player (Red, Blue, Green, Yellow):
// "b" = the bot, "r" = a random player that never walks off the board.
// Default: 50 games of "brrr" (one bot against three random players).
"use strict";

const Bot = require("../bot.js");

const SIZE = 4;
const PRIORITIES = [1, 2, 3, 4];
const TOKEN_CYCLES = 5;
const MAX_ROUNDS = TOKEN_CYCLES * (PRIORITIES.length - 1);
const START = [
  { row: 0, col: 0, facing: "right" },
  { row: 0, col: SIZE - 1, facing: "down" },
  { row: SIZE - 1, col: SIZE - 1, facing: "left" },
  { row: SIZE - 1, col: 0, facing: "up" },
];

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function randomPlan(s, id) {
  const plans = Bot.legalPlans(s, s.players[id]);
  return plans[Math.floor(Math.random() * plans.length)];
}

function playGame(seats) {
  const s = {
    size: SIZE,
    round: 1,
    maxRounds: MAX_ROUNDS,
    players: START.map((st, id) => ({ id, alive: true, tokens: PRIORITIES.slice(), cycles: 0, ...st })),
    referee: { state: "center", row: null, col: null },
    track: shuffle([0, 1, 2, 3]),
    queue: null,
    actIndex: 0,
  };
  s.track.forEach((id, i) => {
    s.players[id].tokens = PRIORITIES.filter((n) => n !== PRIORITIES[i]);
    // (Later hand-outs below use the track as it stands then.)
  });

  for (;;) {
    const alive = s.players.filter((p) => p.alive);
    // Each time tokens are handed out, a player loses the one matching their track place.
    for (const p of alive) {
      if (p.tokens.length === 0) p.tokens = PRIORITIES.filter((n) => n !== PRIORITIES[s.track.indexOf(p.id)]);
    }
    const plans = {};
    for (const p of alive) {
      plans[p.id] = seats[p.id] === "b" ? Bot.plan(s, p.id) : randomPlan(s, p.id);
    }
    for (const p of alive) {
      p.tokens = p.tokens.filter((t) => t !== plans[p.id].priority);
      if (p.tokens.length === 0) p.cycles++;
    }
    s.queue = Bot.buildQueue(s, plans);
    // The choice goes round in priority order; the last player still to act must act.
    s.actIndex = Bot.firstPending(s.queue);
    for (;;) {
      const pending = s.queue.filter((q) => !q.done);
      if (pending.length === 0) break;
      if (s.queue[s.actIndex].done) s.actIndex = Bot.nextPending(s.queue, s.actIndex);
      const q = s.queue[s.actIndex];
      const mustAct = q === pending[pending.length - 1];
      let choice = "act";
      if (!mustAct) {
        choice = seats[q.id] === "b" ? Bot.actOrWait(s, q.id) : Math.random() < 0.5 ? "act" : "wait";
      }
      if (choice === "wait") {
        s.actIndex = Bot.nextPending(s.queue, s.actIndex);
        continue;
      }
      q.done = true;
      Bot.perform(s, q.id, q.command);
      if (q.command === "stay" && s.players[q.id].alive) {
        const facings = ["up", "right", "down", "left"];
        s.players[q.id].facing =
          seats[q.id] === "b" ? Bot.stayFacing(s, q.id) : facings[Math.floor(Math.random() * 4)];
      }
      if (s.queue.some((x) => !x.done)) s.actIndex = Bot.nextPending(s.queue, s.actIndex);
      const left = s.players.filter((p) => p.alive);
      if (left.length === 1) return left[0].id;
      if (left.length === 0) return null;
    }
    s.queue = null;
    if (s.players.filter((p) => p.alive).every((p) => p.cycles >= TOKEN_CYCLES)) return s.track[0];
    s.round++;
  }
}

const games = Number(process.argv[2] || 50);
const seats = process.argv[3] || "brrr";
const wins = [0, 0, 0, 0];
const t0 = Date.now();
for (let g = 0; g < games; g++) {
  const w = playGame(seats);
  if (w !== null) wins[w]++;
}
const ms = Date.now() - t0;
console.log(`seats ${seats}, ${games} games, ${(ms / games).toFixed(0)} ms per game`);
["Red", "Blue", "Green", "Yellow"].forEach((n, i) =>
  console.log(`  ${n} (${seats[i] === "b" ? "bot" : "random"}): ${wins[i]} wins (${((100 * wins[i]) / games).toFixed(0)}%)`),
);
