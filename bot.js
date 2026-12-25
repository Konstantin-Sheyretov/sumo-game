// Sumo bot: a computer player for the sumo game.
//
// The bot works on plain "state" objects (snapshots of the game), never on the page:
//   {
//     size, round, maxRounds,
//     players: [{ id, alive, row, col, facing, tokens: [..], cycles }],
//     referee: { state: "center" | "square" | "gone", row, col },
//     track: [player ids, leftmost first],
//     queue: [{ id, command, priority, dir, done }] | null,   // acting phase only
//     actIndex,          // acting phase only: index into queue of the player being asked
//   }
//
// Two decisions:
//   SumoBot.plan(state, id)      -> { command, priority }   (planning, hidden information)
//   SumoBot.actOrWait(state, id) -> "act" | "wait"          (acting, everything revealed)
//   SumoBot.stayFacing(state, id) -> facing                  (acting on "stay": which way to turn)
//
// Acting is solved exactly: every act/wait order is searched, and each player is assumed
// to pick what is best for itself (max-n search). Planning tries every plan the bot has
// against sampled plans for the opponents, solves the acting phase for each sample, and
// keeps the plan with the best average result.
(function (root) {
  "use strict";

  const FACINGS = ["up", "right", "down", "left"];
  const VECTORS = {
    up: { row: -1, col: 0 },
    right: { row: 0, col: 1 },
    down: { row: 1, col: 0 },
    left: { row: 0, col: -1 },
  };
  const TURNS = { forward: 0, left: -1, right: 1, stay: null };
  const COMMANDS = Object.keys(TURNS);
  const MOVES = ["forward", "left", "right"];

  // Tunable weights for the position score.
  const W = {
    win: 1000,
    trackBase: 8, // value of one track place early in the game...
    trackLate: 30, // ...plus this much more by the last round
    threat: 14, // per opponent that can push this pawn off next round
    attack: 3, // per opponent this pawn can push off next round
    edge: 2, // per board edge this pawn stands on
    room: 1, // per move (forward / left / right) that stays on the board: favours facing inwards
    tokenCost: { 1: 1.2, 2: 0.6, 3: 0.2, 4: 0 }, // mild preference to save strong tokens
  };
  const SAMPLES = 40; // opponent plan samples per planning decision
  const OPPONENT_TEMPERATURE = 4; // lower = opponents assumed to play their best move more often
  const PICK_MARGIN = 0.75; // the bot picks at random among plans this close to the best

  // ---------- simulator (mirrors the rules in engine.js) ----------

  function clone(s) {
    return {
      size: s.size,
      round: s.round,
      maxRounds: s.maxRounds,
      players: s.players.map((p) => ({ ...p, tokens: p.tokens.slice() })),
      referee: { ...s.referee },
      track: s.track.slice(),
      queue: s.queue ? s.queue.map((q) => ({ ...q })) : null,
      actIndex: s.actIndex || 0,
    };
  }

  function turned(facing, turn) {
    return FACINGS[(FACINGS.indexOf(facing) + turn + 4) % 4];
  }

  function opposite(dir) {
    return turned(dir, 2);
  }

  function inBounds(s, row, col) {
    return row >= 0 && row < s.size && col >= 0 && col < s.size;
  }

  function isCentral(s, row, col) {
    const lo = s.size / 2 - 1;
    const hi = s.size / 2;
    return row >= lo && row <= hi && col >= lo && col <= hi;
  }

  function playerAt(s, row, col) {
    return s.players.find((p) => p.alive && p.row === row && p.col === col);
  }

  function pieceAt(s, row, col) {
    const r = s.referee;
    if (r.state === "square" && r.row === row && r.col === col) return r;
    return playerAt(s, row, col);
  }

  function resolve(player, command) {
    const turn = TURNS[command];
    if (turn === null) return null;
    const facing = turned(player.facing, turn);
    const v = VECTORS[facing];
    return { facing, row: player.row + v.row, col: player.col + v.col };
  }

  function moveOnTrack(s, player, step) {
    if (!player.alive) return;
    s.track = s.track.filter((id) => s.players[id].alive);
    const i = s.track.indexOf(player.id);
    const j = i + step;
    if (i < 0 || j < 0 || j >= s.track.length) return;
    [s.track[i], s.track[j]] = [s.track[j], s.track[i]];
  }

  function finish(s) {
    s.track = s.track.filter((id) => s.players[id].alive);
    if (s.queue) s.queue.forEach((q) => { if (!q.done && !s.players[q.id].alive) q.done = true; });
  }

  // Carry out one pawn's command on `s` (mutates it).
  function perform(s, id, command) {
    const player = s.players[id];
    if (!player.alive) return;
    const target = resolve(player, command);
    if (!target) return;
    const v = VECTORS[target.facing];
    player.facing = target.facing;

    if (!inBounds(s, target.row, target.col)) {
      player.alive = false;
      finish(s);
      return;
    }

    const chain = [];
    let r = target.row;
    let c = target.col;
    let p;
    while (inBounds(s, r, c) && (p = pieceAt(s, r, c))) {
      chain.push(p);
      r += v.row;
      c += v.col;
    }
    for (let i = chain.length - 1; i >= 0; i--) {
      const q = chain[i];
      q.row += v.row;
      q.col += v.col;
      if (!inBounds(s, q.row, q.col)) {
        if (q === s.referee) s.referee.state = "gone";
        else q.alive = false;
      }
    }
    player.row = target.row;
    player.col = target.col;

    const line = [player, ...chain];
    for (let i = 0; i < chain.length; i++) {
      const pusher = line[i];
      const pushed = line[i + 1];
      if (pusher === s.referee) continue;
      if (pushed === s.referee) {
        if (s.referee.state === "gone") pusher.alive = false;
        else moveOnTrack(s, pusher, +1);
      } else {
        moveOnTrack(s, pusher, -1);
      }
    }
    if (s.queue) {
      chain
        .filter((q) => q !== s.referee && q.alive)
        .forEach((pawn) => {
          const q = s.queue.find((x) => x.id === pawn.id && !x.done);
          if (q && q.dir && q.dir === opposite(target.facing)) q.done = true;
        });
    }

    if (s.referee.state === "center" && player.alive && isCentral(s, player.row, player.col)) {
      s.referee.row = s.size - 1 - player.row;
      s.referee.col = s.size - 1 - player.col;
      s.referee.state = "square";
    }
    finish(s);
  }

  // The acting queue for a set of plans, in priority order (ties: leftmost on the track).
  function buildQueue(s, plans) {
    const queue = Object.keys(plans)
      .map(Number)
      .filter((id) => s.players[id].alive)
      .map((id) => {
        const t = resolve(s.players[id], plans[id].command);
        return { id, command: plans[id].command, priority: plans[id].priority, dir: t ? t.facing : null, done: false };
      })
      .sort((a, b) => a.priority - b.priority || s.track.indexOf(a.id) - s.track.indexOf(b.id));
    if (s.round === 1 && queue.length) queue[queue.length - 1].done = true;
    return queue;
  }

  // ---------- position score ----------

  // Ids knocked out if `mover` carries out `command` right now (no state is changed).
  function kills(s, mover, command) {
    const t = resolve(mover, command);
    if (!t) return [];
    if (!inBounds(s, t.row, t.col)) return [mover.id];
    const v = VECTORS[t.facing];
    const line = [mover];
    let r = t.row;
    let c = t.col;
    let p;
    while (inBounds(s, r, c) && (p = pieceAt(s, r, c))) {
      line.push(p);
      r += v.row;
      c += v.col;
    }
    if (line.length === 1 || inBounds(s, r, c)) return [];
    const last = line[line.length - 1];
    if (last === s.referee) {
      const pusher = line[line.length - 2];
      return pusher === s.referee ? [] : [pusher.id];
    }
    return [last.id];
  }

  function score(s, p, aliveCount, gameOver) {
    if (!p.alive) return -W.win;
    if (aliveCount === 1) return W.win;
    const place = s.track.indexOf(p.id);
    if (gameOver) return place === 0 ? W.win : -W.win / 2 - 10 * place;

    const progress = Math.min(1, s.round / s.maxRounds);
    let v = -place * (W.trackBase + W.trackLate * progress);

    for (const o of s.players) {
      if (!o.alive || o.id === p.id) continue;
      if (MOVES.some((m) => kills(s, o, m).includes(p.id))) v -= W.threat;
      if (MOVES.some((m) => kills(s, p, m).includes(o.id))) v += W.attack;
    }
    for (const m of MOVES) {
      const t = resolve(p, m);
      if (inBounds(s, t.row, t.col)) v += W.room;
    }
    const last = s.size - 1;
    if (p.row === 0 || p.row === last) v -= W.edge;
    if (p.col === 0 || p.col === last) v -= W.edge;
    return v;
  }

  // Score of the position for every player, indexed by player id.
  function scoreAll(s, gameOver) {
    const aliveCount = s.players.filter((p) => p.alive).length;
    return s.players.map((p) => score(s, p, aliveCount, gameOver));
  }

  // ---------- acting: exact max-n search ----------

  function key(s, actIndex) {
    const ps = s.players.map((p) => (p.alive ? `${p.row}${p.col}${p.facing[0]}` : "x")).join(",");
    const q = s.queue.map((x) => (x.done ? 1 : 0)).join("");
    return `${ps}|${s.referee.state}${s.referee.row}${s.referee.col}|${s.track.join("")}|${q}|${actIndex}`;
  }

  // `actIndex` is an index into the whole queue (in priority order) of the player being
  // offered the choice. After that player acts or waits, the choice passes to the next
  // player still to act, wrapping back to the top: someone who waits only chooses again
  // after everyone else still to act has chosen. The player last in priority order among
  // those still to act must act, so every pass round the queue has at least one action.

  // Index of the next player still to act after `i` (wrapping), or -1 if none.
  function nextPending(queue, i) {
    for (let step = 1; step <= queue.length; step++) {
      const j = (i + step) % queue.length;
      if (!queue[j].done) return j;
    }
    return -1;
  }

  function firstPending(queue) {
    return queue.findIndex((q) => !q.done);
  }

  // Returns { values, choice } for the player being offered the choice at `actIndex`.
  function solve(s, actIndex, memo) {
    const pending = s.queue.filter((q) => !q.done);
    const aliveCount = s.players.filter((p) => p.alive).length;
    if (pending.length === 0 || aliveCount <= 1) {
      const gameOver = aliveCount <= 1 || (s.round >= s.maxRounds && pending.length === 0);
      return { values: scoreAll(s, gameOver), choice: null };
    }
    // The offered player may have been taken out of the queue (cancelled or knocked out).
    if (actIndex < 0 || s.queue[actIndex].done) actIndex = nextPending(s.queue, actIndex < 0 ? -1 : actIndex);
    const k = key(s, actIndex);
    if (memo.has(k)) return memo.get(k);

    const q = s.queue[actIndex];
    const next = clone(s);
    next.queue[actIndex].done = true;
    perform(next, q.id, q.command);
    // A pawn acting on "stay" may turn to face any way; assume it picks its best facing.
    if (q.command === "stay" && next.players[q.id].alive) next.players[q.id].facing = bestStayFacing(next, q.id);
    const act = solve(next, nextPending(next.queue, actIndex), memo);

    let result = { values: act.values, choice: "act" };
    if (q !== pending[pending.length - 1]) {
      const wait = solve(s, nextPending(s.queue, actIndex), memo);
      if (wait.values[q.id] > act.values[q.id] + 1e-9) result = { values: wait.values, choice: "wait" };
    }
    memo.set(k, result);
    return result;
  }

  // The facing that scores best for a pawn that stays where it is (keeps its current
  // facing unless another one is strictly better).
  function bestStayFacing(s, id) {
    const aliveCount = s.players.filter((p) => p.alive).length;
    const current = s.players[id].facing;
    const valueOf = (f) => {
      const n = clone(s);
      n.players[id].facing = f;
      return score(n, n.players[id], aliveCount, false);
    };
    let best = current;
    let bestValue = valueOf(current);
    for (const f of FACINGS) {
      if (f === current) continue;
      const v = valueOf(f);
      if (v > bestValue + 1e-9) {
        best = f;
        bestValue = v;
      }
    }
    return best;
  }

  function stayFacing(state, id) {
    return bestStayFacing(clone(state), id);
  }

  function actOrWait(state, id) {
    const s = clone(state);
    const pending = s.queue.filter((q) => !q.done);
    const q = s.queue[s.actIndex];
    if (!q || q.done || q.id !== id) return "act";
    if (q === pending[pending.length - 1]) return "act";
    return solve(s, s.actIndex, new Map()).choice || "act";
  }

  // ---------- planning ----------

  function legalPlans(s, p) {
    const plans = [];
    for (const command of COMMANDS) {
      const t = resolve(p, command);
      if (t && !inBounds(s, t.row, t.col)) continue; // never walk off the board
      for (const priority of p.tokens) plans.push({ command, priority });
    }
    return plans;
  }

  // How likely each opponent command is: how good it looks if the opponent moved alone.
  function opponentModel(s, o) {
    const commands = COMMANDS.filter((cmd) => {
      const t = resolve(o, cmd);
      return !t || inBounds(s, t.row, t.col);
    });
    const values = commands.map((cmd) => {
      const n = clone(s);
      n.queue = null;
      perform(n, o.id, cmd);
      const aliveCount = n.players.filter((p) => p.alive).length;
      return score(n, n.players[o.id], aliveCount, false);
    });
    const best = Math.max(...values);
    const weights = values.map((v) => Math.exp((v - best) / OPPONENT_TEMPERATURE));
    const total = weights.reduce((a, b) => a + b, 0);
    return commands.map((command, i) => ({ command, p: weights[i] / total }));
  }

  function pick(dist, rand) {
    let x = rand() * dist.reduce((a, d) => a + d.p, 0);
    for (const d of dist) {
      x -= d.p;
      if (x <= 0) return d;
    }
    return dist[dist.length - 1];
  }

  function plan(state, id, options = {}) {
    const rand = options.random || Math.random;
    const samples = options.samples || SAMPLES;
    const s = clone(state);
    s.queue = null;
    const me = s.players[id];
    const mine = legalPlans(s, me);
    if (mine.length === 0) return { command: "stay", priority: me.tokens[0] };
    if (mine.length === 1) return mine[0];

    // Sample opponents' plans once, and test every plan of ours against the same samples.
    const opponents = s.players.filter((p) => p.alive && p.id !== id);
    const models = opponents.map((o) => ({ o, dist: opponentModel(s, o) }));
    const sampled = [];
    for (let i = 0; i < samples; i++) {
      const plans = {};
      for (const { o, dist } of models) {
        const priority = o.tokens[Math.floor(rand() * o.tokens.length)];
        plans[o.id] = { command: pick(dist, rand).command, priority };
      }
      sampled.push(plans);
    }

    const scored = mine.map((mp) => {
      let total = 0;
      for (const others of sampled) {
        const n = clone(s);
        n.queue = buildQueue(n, { ...others, [id]: mp });
        n.actIndex = firstPending(n.queue);
        total += solve(n, n.actIndex, new Map()).values[id];
      }
      const lastOfCycle = me.tokens.length === 1;
      const cost = lastOfCycle ? 0 : W.tokenCost[mp.priority] || 0;
      return { plan: mp, value: total / samples - cost };
    });
    const best = Math.max(...scored.map((x) => x.value));
    const top = scored.filter((x) => x.value >= best - PICK_MARGIN);
    return top[Math.floor(rand() * top.length)].plan;
  }

  const api = { plan, actOrWait, perform, buildQueue, clone, solve, legalPlans, scoreAll, nextPending, firstPending, stayFacing };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SumoBot = api;
})(typeof window !== "undefined" ? window : globalThis);
