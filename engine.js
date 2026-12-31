// Sumo game engine: the rules and the game state, with no page code.
//
// The same file runs in the browser (one device, players take turns at it) and in
// server.js (several devices on the same network). The page draws the game from
// `game.view(viewerIds)`, which hides what those viewers may not see.
//
//   const game = SumoEngine.create(["human", "bot", "human", "human"]);
//   game.start();
//   game.submitPlan(0, { command: "forward", priority: 2 });
//   ...
(function (root) {
  "use strict";

  const Bot = typeof module !== "undefined" && module.exports ? require("./bot.js") : root.SumoBot;

  const SIZE = 4;
  const PRIORITIES = [1, 2, 3, 4];
  const TOKEN_CYCLES = 5; // the game ends once every player has used all tokens this many times
  // The first cycle is one round short, because each player starts without one token.
  const MAX_ROUNDS = TOKEN_CYCLES * PRIORITIES.length - 1;
  const NAMES = ["Red", "Blue", "Green", "Yellow"];

  // Facings in clockwise order, so turning right is +1 and turning left is -1.
  const FACINGS = ["up", "right", "down", "left"];
  const VECTORS = {
    up: { row: -1, col: 0 },
    right: { row: 0, col: 1 },
    down: { row: 1, col: 0 },
    left: { row: 0, col: -1 },
  };
  const TURNS = { forward: 0, left: -1, right: 1, stay: null };

  // Avatars (drawn by avatars.js): people pick one of the player avatars, bots get a
  // robot at random, and each game has one of the referees at random.
  const PLAYER_AVATARS = 8;
  const BOT_AVATARS = 4;
  const REFEREE_AVATARS = 3;

  // A player's short name: trimmed, no control or invisible characters, at most 7 long
  // (it's written on the pawn).
  const NAME_MAX = 7;
  function cleanName(raw) {
    if (typeof raw !== "string") return "";
    const plain = raw
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    return Array.from(plain).slice(0, NAME_MAX).join("").trim();
  }

  function validPlayerAvatar(id) {
    return typeof id === "string" && /^p\d+$/.test(id) && Number(id.slice(1)) < PLAYER_AVATARS;
  }

  // The four corners, clockwise from the top left. A pawn in a corner faces the next
  // corner clockwise. Which colour starts in which corner is drawn at random.
  const START = [
    { row: 0, col: 0, facing: "right" },
    { row: 0, col: SIZE - 1, facing: "down" },
    { row: SIZE - 1, col: SIZE - 1, facing: "left" },
    { row: SIZE - 1, col: 0, facing: "up" },
  ];

  function turned(facing, turn) {
    const i = FACINGS.indexOf(facing);
    return FACINGS[(i + turn + FACINGS.length) % FACINGS.length];
  }

  function inBounds(row, col) {
    return row >= 0 && row < SIZE && col >= 0 && col < SIZE;
  }

  function cellName(row, col) {
    return String.fromCharCode(65 + col) + (row + 1);
  }

  // Where a command would take a pawn from its current position: new facing and square.
  function resolveCommand(pawn, command) {
    const turn = TURNS[command];
    if (turn === null || turn === undefined) return null;
    const facing = turned(pawn.facing, turn);
    const v = VECTORS[facing];
    return { facing, row: pawn.row + v.row, col: pawn.col + v.col };
  }

  function commandText(command) {
    if (command === "stay") return "stay";
    if (command === "forward") return "move forward";
    return `turn ${command} and move`;
  }

  // seatTypes: one "human" or "bot" per colour.
  // options.avatars: the player avatar ("p0"…) each person picked, by colour.
  // options.useAvatars: show avatars at all (off by default: plain numbered pawns).
  // options.names: the short name each person typed, by colour ("" for none).
  function create(seatTypes, options = {}) {
    const useAvatars = Boolean(options.useAvatars);
    const random = options.random || Math.random;
    const seats = seatTypes.slice();
    const isBot = (id) => seats[id] === "bot";
    const chosen = NAMES.map((_, i) => {
      const a = options.avatars && options.avatars[i];
      return validPlayerAvatar(a) ? a : `p${i}`;
    });
    let avatars = chosen.slice();
    const names = NAMES.map((_, i) => (seats[i] === "bot" ? "" : cleanName(options.names && options.names[i])));
    let refereeAvatar = "r0";

    // phase: "idle" (not started) | "planning" | "acting" | "over"
    let phase = "idle";
    let players, track, round, plans, queue, actIndex, winner, endReason, referee;
    // Each player's tokens and completed cycles at the start of the round. Everyone can work
    // these out from the priorities revealed so far, so they are public during planning.
    let publicTokens, publicCycles;
    const logs = [];

    // Each history line can carry `ev`, a small description of what happened (who pushed
    // whom, who fell off…), which the page's announcer turns into commentary.
    function log(text, cls, ev) {
      logs.push(ev ? { text, cls: cls || "", ev } : { text, cls: cls || "" });
    }

    function shuffle(arr) {
      const a = arr.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    }

    function alivePlayers() {
      return players.filter((p) => p.alive);
    }

    function playerAt(row, col) {
      return players.find((p) => p.alive && p.row === row && p.col === col);
    }

    // A player pawn or the referee standing on the square, if any.
    function pieceAt(row, col) {
      if (referee.state === "square" && referee.row === row && referee.col === col) return referee;
      return playerAt(row, col);
    }

    function isCentral(row, col) {
      const lo = SIZE / 2 - 1;
      const hi = SIZE / 2;
      return row >= lo && row <= hi && col >= lo && col <= hi;
    }

    // ---------- start ----------

    function start() {
      // Each colour starts in a random corner.
      const corners = shuffle([0, 1, 2, 3]);
      players = NAMES.map((colour, i) => ({
        id: i,
        // Shown in the history: "Kostya (Red)" when a name was typed, otherwise "Red".
        name: names[i] ? `${names[i]} (${colour})` : colour,
        alive: true,
        tokens: PRIORITIES.slice(),
        cycles: 0, // completed cycles of priority tokens
        lostToken: null,
        ...START[corners[i]],
      }));
      // Bots get different robots at random (there is one robot per colour, so they never repeat);
      // the referee is drawn at random too.
      const robots = shuffle(Array.from({ length: BOT_AVATARS }, (_, i) => `b${i}`));
      let nextRobot = 0;
      avatars = chosen.map((a, i) => (isBot(i) ? robots[nextRobot++ % robots.length] : a));
      refereeAvatar = `r${Math.floor(random() * REFEREE_AVATARS)}`;
      // The referee never acts. state: "center" (on the point between the 4 central squares),
      // "square" (on a board square, pushed like a pawn) or "gone" (pushed off the board).
      referee = { name: "Referee", state: "center", row: null, col: null };
      track = shuffle(players.map((p) => p.id));
      // For their first cycle, each player loses the token matching their track position:
      // leftmost loses 1 (the highest priority), next loses 2, and so on.
      track.forEach((id, i) => {
        const p = players[id];
        p.lostToken = PRIORITIES[i];
        p.tokens = PRIORITIES.filter((n) => n !== p.lostToken);
      });
      round = 1;
      winner = null;
      endReason = "";
      queue = null;
      logs.length = 0;
      const bots = players.filter((p) => isBot(p.id)).map((p) => p.name);
      if (bots.length) log(`Bots: ${bots.join(", ")}`);
      log(`Starting corners: ${players.map((p) => `${p.name} ${cellName(p.row, p.col)}`).join(", ")}`, "", { type: "start" });
      log(`Starting track: ${track.map((id) => players[id].name).join(", ")}`, "", { type: "track-start", id: track[0] });
      log(`First cycle without: ${track.map((id) => `${players[id].name} token ${players[id].lostToken}`).join(", ")}`, "plan");
      startPlanning();
    }

    // ---------- planning ----------

    // Everyone still in the game plans at once. Plans stay hidden until acting starts.
    function startPlanning() {
      phase = "planning";
      plans = {};
      queue = null;
      publicTokens = players.map((p) => p.tokens.slice());
      publicCycles = players.map((p) => p.cycles);
      log(`— Round ${round}/${MAX_ROUNDS}: planning —`, "round", { type: "planning", round, last: round === MAX_ROUNDS });
      for (const p of alivePlayers()) {
        if (isBot(p.id)) commitPlan(p, Bot.plan(snapshot(), p.id));
      }
    }

    function commitPlan(p, plan) {
      plans[p.id] = { command: plan.command, priority: plan.priority };
      p.tokens = p.tokens.filter((t) => t !== plan.priority);
      if (p.tokens.length === 0) {
        p.tokens = PRIORITIES.slice();
        p.cycles++;
        p.lostToken = null;
      }
    }

    // Ids of players who still have to plan this round, in colour order.
    function waitingToPlan() {
      if (phase !== "planning") return [];
      return alivePlayers()
        .filter((p) => !plans[p.id])
        .map((p) => p.id);
    }

    function allPlanned() {
      return phase === "planning" && waitingToPlan().length === 0;
    }

    function submitPlan(id, plan) {
      const p = players && players[id];
      if (phase !== "planning" || !p || !p.alive || plans[id]) return false;
      if (!plan || !(plan.command in TURNS) || !p.tokens.includes(plan.priority)) return false;
      commitPlan(p, plan);
      return true;
    }

    // ---------- acting ----------

    function startActing() {
      if (!allPlanned()) return false;
      phase = "acting";
      // Priority order: lower number first; ties go to whoever is further left on the track.
      queue = alivePlayers()
        .map((p) => {
          const target = resolveCommand(p, plans[p.id].command);
          // `dir` is the absolute direction the move will go (null for stay).
          return { id: p.id, ...plans[p.id], dir: target ? target.facing : null, done: false, waiting: false, outcome: "" };
        })
        .sort((a, b) => a.priority - b.priority || track.indexOf(a.id) - track.indexOf(b.id));
      log(`— Round ${round}/${MAX_ROUNDS}: acting —`, "round", { type: "acting", round });
      queue.forEach((q) => log(`${players[q.id].name} planned: priority ${q.priority}, ${commandText(q.command)}`, "plan"));
      // In the first round, the player last in priority order does not get to act.
      if (round === 1) {
        const last = queue[queue.length - 1];
        last.done = true;
        last.outcome = "skipped (last in round 1)";
        log(`${players[last.id].name} is last in priority order in round 1 and does not move.`, "", { type: "skip", id: last.id });
      }
      // actIndex points into `queue` at the player currently being asked.
      actIndex = queue.findIndex((q) => !q.done);
      return true;
    }

    // Players who still have to act this round, in priority order.
    function pending() {
      return queue.filter((q) => !q.done);
    }

    // The queue entry of the player currently being asked whether to act now or wait.
    function offered() {
      return phase === "acting" ? queue[actIndex] : null;
    }

    // The player last in priority order among those still to act must act.
    function mustAct() {
      const p = pending();
      return offered() === p[p.length - 1];
    }

    // Pass the choice to the next player still to act, going round in priority order.
    // So after you wait, everyone else still to act chooses before you choose again.
    function advance() {
      for (let step = 1; step <= queue.length; step++) {
        const i = (actIndex + step) % queue.length;
        if (!queue[i].done) {
          actIndex = i;
          return;
        }
      }
    }

    function waitTurn() {
      if (phase !== "acting" || mustAct()) return false;
      const q = offered();
      q.waiting = true;
      log(`${players[q.id].name} waits.`, "", { type: "wait", id: q.id });
      advance();
      offered().waiting = false;
      return true;
    }

    // `facing`: for a "stay" plan, the way the pawn turns to face as it stays (optional).
    function actNow(facing) {
      if (phase !== "acting") return false;
      if (facing !== undefined && facing !== null && !FACINGS.includes(facing)) return false;
      const q = offered();
      q.done = true;
      q.waiting = false;
      q.outcome = "acted";
      performCommand(players[q.id], q.command, q.command === "stay" ? facing : undefined);

      const remaining = alivePlayers();
      if (remaining.length === 1) {
        endGame(remaining[0], "last pawn standing");
        return true;
      }
      if (pending().length === 0) {
        if (alivePlayers().every((p) => p.cycles >= TOKEN_CYCLES)) {
          endGame(players[track[0]], `leftmost on the track after ${TOKEN_CYCLES} full cycles of priority tokens`);
          return true;
        }
        round++;
        startPlanning();
        return true;
      }
      advance();
      offered().waiting = false;
      return true;
    }

    // A bot whose turn it is chooses to act or wait.
    function botStep() {
      const q = offered();
      if (!q || !isBot(q.id)) return false;
      if (Bot.actOrWait(snapshot(), q.id) === "wait" && !mustAct()) return waitTurn();
      return actNow(q.command === "stay" ? Bot.stayFacing(snapshot(), q.id) : undefined);
    }

    function opposite(dir) {
      return turned(dir, 2);
    }

    // Called for every pawn that was pushed (and is still on the board).
    function cancelIfPushedBack(pawn, pushDir) {
      if (phase !== "acting") return;
      const q = queue.find((x) => x.id === pawn.id && !x.done);
      if (q && q.dir && q.dir === opposite(pushDir)) {
        q.done = true;
        q.outcome = "cancelled";
        log(`${pawn.name} was pushed ${pushDir}, against its planned move — its move is cancelled.`, "", { type: "cancel", id: pawn.id });
      }
    }

    function endGame(player, reason) {
      winner = player;
      endReason = reason;
      phase = "over";
      log(`${winner.name} wins — ${reason}!`, "win", { type: "win", id: winner.id, last: reason === "last pawn standing" });
    }

    function performCommand(player, command, stayFacing) {
      if (!player.alive) {
        log(`${player.name} is out and does nothing.`);
        return;
      }
      const from = cellName(player.row, player.col);
      const target = resolveCommand(player, command);
      if (!target) {
        // Staying: the pawn may turn to face any direction.
        if (stayFacing && stayFacing !== player.facing) {
          player.facing = stayFacing;
          log(`${player.name} stays on ${from} and turns to face ${stayFacing}.`, "", { type: "stay", id: player.id, turn: stayFacing });
        } else {
          log(`${player.name} stays on ${from}, facing ${player.facing}.`, "", { type: "stay", id: player.id, turn: null });
        }
        return;
      }
      const v = VECTORS[target.facing];
      const turnedText = target.facing !== player.facing ? `turns ${command}, ` : "";
      player.facing = target.facing;

      // Walking off the board is allowed, and knocks the pawn out.
      if (!inBounds(target.row, target.col)) {
        player.alive = false;
        log(`${player.name} ${turnedText}walks off the board from ${from} and is out!`, "out", { type: "walkoff", id: player.id });
        finishAction();
        return;
      }

      // Collect the contiguous line of pieces (pawns and the referee) in front of the mover.
      const chain = [];
      let r = target.row;
      let c = target.col;
      let p;
      while (inBounds(r, c) && (p = pieceAt(r, c))) {
        chain.push(p);
        r += v.row;
        c += v.col;
      }

      // Shift the line from the far end; anything leaving the board is off.
      for (let i = chain.length - 1; i >= 0; i--) {
        const q = chain[i];
        q.row += v.row;
        q.col += v.col;
        if (!inBounds(q.row, q.col)) {
          if (q === referee) referee.state = "gone";
          else q.alive = false;
        }
      }
      player.row = target.row;
      player.col = target.col;

      let text = `${player.name} ${turnedText}${from} → ${cellName(target.row, target.col)}`;
      const pushedNames = chain.filter((q) => q === referee || q.alive).map((q) => q.name);
      if (pushedNames.length) text += `, pushing ${pushedNames.join(" and ")}`;
      const pushedIds = chain.filter((q) => q === referee || q.alive).map((q) => (q === referee ? "ref" : q.id));
      log(text, "", { type: "move", id: player.id, to: cellName(target.row, target.col), pushed: pushedIds });

      // Each piece in the line that directly pushes the next one is responsible for that push.
      const line = [player, ...chain];
      for (let i = 0; i < chain.length; i++) {
        const pusher = line[i];
        const pushed = line[i + 1];
        if (pusher === referee) {
          if (!pushed.alive) log(`${pushed.name} was pushed off the board by the Referee and is out!`, "out", { type: "pushoff", id: pushed.id, by: "ref" });
          continue;
        }
        if (pushed === referee) {
          if (referee.state === "gone") {
            pusher.alive = false;
            log(`${pusher.name} pushed the Referee off the board and is out! The Referee leaves the game.`, "out", { type: "refoff", id: pusher.id });
          } else {
            moveOnTrack(pusher, +1, "pushed the Referee");
          }
        } else {
          if (!pushed.alive) log(`${pushed.name} was pushed off the board by ${pusher.name} and is out!`, "out", { type: "pushoff", id: pushed.id, by: pusher.id });
          moveOnTrack(pusher, -1, `pushed ${pushed.name}`);
        }
      }
      chain.filter((q) => q !== referee && q.alive).forEach((q) => cancelIfPushedBack(q, target.facing));

      // The first pawn to enter a central square bumps the Referee off the centre point
      // to the diagonally opposite central square. This does not affect the track.
      if (referee.state === "center" && player.alive && isCentral(player.row, player.col)) {
        referee.row = SIZE - 1 - player.row;
        referee.col = SIZE - 1 - player.col;
        referee.state = "square";
        log(`${player.name} enters the centre; the Referee moves to ${cellName(referee.row, referee.col)}.`, "", { type: "center", id: player.id });
      }

      finishAction();
    }

    // Remove knocked-out pawns from the track and from this round's queue.
    function finishAction() {
      track = track.filter((id) => players[id].alive);
      queue
        .filter((x) => !x.done && !players[x.id].alive)
        .forEach((x) => {
          x.done = true;
          x.outcome = "out";
        });
    }

    // step -1 moves a player one place left on the track, +1 one place right.
    function moveOnTrack(player, step, why) {
      if (!player.alive) return;
      track = track.filter((id) => players[id].alive);
      const i = track.indexOf(player.id);
      const j = i + step;
      if (i < 0 || j < 0 || j >= track.length) return;
      [track[i], track[j]] = [track[j], track[i]];
      log(`${player.name} ${why} and moves ${step < 0 ? "left" : "right"} on the track.`, "", { type: "track", id: player.id, step, ref: why === "pushed the Referee" });
    }

    // ---------- views ----------

    // A copy of the game state for the bot. During planning, tokens are the public ones.
    function snapshot() {
      const planning = phase === "planning";
      return {
        size: SIZE,
        round,
        maxRounds: MAX_ROUNDS,
        players: players.map((p) => ({
          id: p.id,
          alive: p.alive,
          row: p.row,
          col: p.col,
          facing: p.facing,
          cycles: planning ? publicCycles[p.id] : p.cycles,
          tokens: (planning ? publicTokens[p.id] : p.tokens).slice(),
        })),
        referee: { state: referee.state, row: referee.row, col: referee.col },
        track: track.slice(),
        queue: phase === "acting" ? queue.map((q) => ({ id: q.id, command: q.command, priority: q.priority, dir: q.dir, done: q.done })) : null,
        actIndex: phase === "acting" ? actIndex : 0,
      };
    }

    // What the players in `viewerIds` may see. During planning, other players' plans,
    // tokens and cycles are hidden (only what was public when planning began is shown).
    function view(viewerIds = []) {
      const shownAvatars = useAvatars ? avatars.slice() : seats.map(() => null);
      if (phase === "idle") return { phase, seats: seats.slice(), useAvatars, avatars: shownAvatars, log: [] };
      const viewers = new Set(viewerIds);
      const planning = phase === "planning";
      const hidden = (id) => planning && !viewers.has(id);
      const q = offered();
      return {
        phase,
        round,
        maxRounds: MAX_ROUNDS,
        tokenCycles: TOKEN_CYCLES,
        cycle: Math.min(Math.min(...alivePlayers().map((p) => (planning ? publicCycles[p.id] : p.cycles))) + 1, TOKEN_CYCLES),
        seats: seats.slice(),
        names: names.slice(),
        useAvatars,
        avatars: shownAvatars,
        refereeAvatar: useAvatars ? refereeAvatar : null,
        players: players.map((p) => ({
          id: p.id,
          name: p.name,
          alive: p.alive,
          row: p.row,
          col: p.col,
          facing: p.facing,
          lostToken: hidden(p.id) ? (publicCycles[p.id] === 0 ? p.lostToken : null) : p.lostToken,
          tokens: (hidden(p.id) ? publicTokens[p.id] : p.tokens).slice(),
          planned: planning ? Boolean(plans[p.id]) : null,
          plan: planning && viewers.has(p.id) && plans[p.id] ? { ...plans[p.id] } : null,
        })),
        publicTokens: planning ? publicTokens.map((t) => t.slice()) : null,
        waitingToPlan: waitingToPlan(),
        referee: { state: referee.state, row: referee.row, col: referee.col },
        track: track.slice(),
        queue: phase === "acting" ? queue.map((x) => ({ ...x })) : null,
        offered: q ? q.id : null,
        mustAct: q ? mustAct() : false,
        winner: winner ? winner.id : null,
        endReason,
        log: logs.map((l) => ({ ...l })),
      };
    }

    return {
      start,
      submitPlan,
      allPlanned,
      waitingToPlan,
      startActing,
      actNow,
      waitTurn,
      botStep,
      view,
      isBot,
      isAlive(id) {
        return Boolean(players && players[id] && players[id].alive);
      },
      get phase() {
        return phase;
      },
      get offeredId() {
        const q = offered();
        return q ? q.id : null;
      },
      get seats() {
        return seats.slice();
      },
      // The avatars people picked (bots' robots are drawn again each game).
      get chosenAvatars() {
        return chosen.slice();
      },
      get useAvatars() {
        return useAvatars;
      },
      get names() {
        return names.slice();
      },
    };
  }

  const api = {
    create,
    SIZE,
    PRIORITIES,
    NAMES,
    FACINGS,
    VECTORS,
    TURNS,
    PLAYER_AVATARS,
    BOT_AVATARS,
    REFEREE_AVATARS,
    validPlayerAvatar,
    cleanName,
    NAME_MAX,
    resolveCommand,
    commandText,
    cellName,
    inBounds,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SumoEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
