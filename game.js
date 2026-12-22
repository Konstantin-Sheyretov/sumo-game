(() => {
  "use strict";

  const SIZE = 4;
  const PRIORITIES = [1, 2, 3, 4];
  const TOKEN_CYCLES = 5; // the game ends once every player has used all tokens this many times
  // Every time the tokens are handed out (at the start and after each cycle), each player
  // loses one, so a cycle lasts one round less than there are tokens.
  const CYCLE_ROUNDS = PRIORITIES.length - 1;
  const MAX_ROUNDS = TOKEN_CYCLES * CYCLE_ROUNDS;
  const NAMES = ["Red", "Blue", "Green", "Yellow"];

  // Facings in clockwise order, so turning right is +1 and turning left is -1.
  const FACINGS = ["up", "right", "down", "left"];
  const VECTORS = {
    up: { row: -1, col: 0 },
    right: { row: 0, col: 1 },
    down: { row: 1, col: 0 },
    left: { row: 0, col: -1 },
  };
  const ARROWS = { up: "↑", right: "→", down: "↓", left: "←" };

  // Pawns start in the corners, each facing the next pawn clockwise.
  const START = [
    { row: 0, col: 0, facing: "right" },
    { row: 0, col: SIZE - 1, facing: "down" },
    { row: SIZE - 1, col: SIZE - 1, facing: "left" },
    { row: SIZE - 1, col: 0, facing: "up" },
  ];

  const COMMANDS = {
    forward: { label: "Forward", symbol: "↑", turn: 0, key: ["ArrowUp", "w", "W"] },
    left: { label: "Left", symbol: "↰", turn: -1, key: ["ArrowLeft", "a", "A"] },
    right: { label: "Right", symbol: "↱", turn: 1, key: ["ArrowRight", "d", "D"] },
    stay: { label: "Stay", symbol: "●", turn: null, key: ["ArrowDown", "s", "S"] },
  };

  const boardEl = document.getElementById("board");
  const statusEl = document.getElementById("status");
  const trackEl = document.getElementById("track");
  const panelEl = document.getElementById("panel");
  const logEl = document.getElementById("log");
  const resetBtn = document.getElementById("reset");
  const newGameBtn = document.getElementById("new-game");

  const SEATS_KEY = "sumo-seats";

  // Who plays each colour: "human" or "bot". Chosen on the setup screen.
  let seats = loadSeats();

  // phase: "setup" | "planning" | "handoff" | "acting" | "over"
  let players, track, round, phase, planners, planIndex, plans, draft, queue, actIndex, winner, endReason;
  // Each player's tokens at the start of the round. Everyone can work these out from the
  // revealed priorities, so bots may plan with them without peeking at this round's choices.
  let publicTokens;
  // The referee never acts. state: "center" (on the point between the 4 central squares),
  // "square" (on a board square, pushed like a pawn) or "gone" (pushed off the board).
  let referee;

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function loadSeats() {
    try {
      const saved = JSON.parse(localStorage.getItem(SEATS_KEY));
      if (Array.isArray(saved) && saved.length === NAMES.length && saved.every((x) => x === "human" || x === "bot")) {
        return saved;
      }
    } catch (e) {
      // No storage available: fall back to all humans.
    }
    return NAMES.map(() => "human");
  }

  function saveSeats() {
    try {
      localStorage.setItem(SEATS_KEY, JSON.stringify(seats));
    } catch (e) {
      // Not saved; the choice still applies to this game.
    }
  }

  function isBot(id) {
    return seats[id] === "bot";
  }

  function displayName(id) {
    return isBot(id) ? `${NAMES[id]} 🤖` : NAMES[id];
  }

  function makePlayers() {
    players = START.map((s, i) => ({
      id: i,
      name: NAMES[i],
      alive: true,
      tokens: PRIORITIES.slice(),
      cycles: 0, // completed cycles of priority tokens
      lostToken: null,
      ...s,
    }));
    referee = { name: "Referee", state: "center", row: null, col: null };
  }

  // The setup screen, where each colour is set to a person or a bot.
  function showSetup() {
    makePlayers();
    track = [];
    round = 1;
    phase = "setup";
    logEl.innerHTML = "";
    render();
  }

  function reset() {
    makePlayers();
    track = shuffle(players.map((p) => p.id));
    round = 1;
    winner = null;
    endReason = "";
    logEl.innerHTML = "";
    const bots = players.filter((p) => isBot(p.id)).map((p) => p.name);
    if (bots.length) log(`Bots: ${bots.join(", ")}`);
    log(`Starting track: ${track.map((id) => NAMES[id]).join(", ")}`);
    handOutTokens(players);
    startPlanning();
  }

  // Each time the tokens are handed out — at the start, and whenever a player has used
  // them all — each player gets all of them except the one matching their place on the
  // track at that moment: leftmost loses 1 (the highest priority), next loses 2, and so on.
  function handOutTokens(who) {
    for (const p of who) {
      p.lostToken = PRIORITIES[track.indexOf(p.id)];
      p.tokens = PRIORITIES.filter((n) => n !== p.lostToken);
    }
    const order = track.filter((id) => who.some((p) => p.id === id));
    log(`New tokens: ${order.map((id) => `${NAMES[id]} without ${players[id].lostToken}`).join(", ")}`, "plan");
  }

  // ---------- helpers ----------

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

  function inBounds(row, col) {
    return row >= 0 && row < SIZE && col >= 0 && col < SIZE;
  }

  function cellName(row, col) {
    return String.fromCharCode(65 + col) + (row + 1);
  }

  function turned(facing, turn) {
    const i = FACINGS.indexOf(facing);
    return FACINGS[(i + turn + FACINGS.length) % FACINGS.length];
  }

  // Where a command would take a pawn from its current position: new facing and square.
  function resolveCommand(player, command) {
    const c = COMMANDS[command];
    if (c.turn === null) return null;
    const facing = turned(player.facing, c.turn);
    const v = VECTORS[facing];
    return { facing, row: player.row + v.row, col: player.col + v.col };
  }

  function commandText(command) {
    if (command === "stay") return "stay";
    if (command === "forward") return "move forward";
    return `turn ${command} and move`;
  }

  function log(text, cls) {
    const li = document.createElement("li");
    li.textContent = text;
    if (cls) li.className = cls;
    logEl.prepend(li);
  }

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    Object.assign(node, props);
    children.forEach((c) => node.append(c));
    return node;
  }

  // All living players plan every round, so they are always on the same cycle.
  function currentCycle() {
    const p = alivePlayers()[0];
    return Math.min(p.cycles + 1, TOKEN_CYCLES);
  }

  // A copy of the game state for the bot. During planning, tokens are the public ones.
  function snapshot() {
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
        cycles: p.cycles,
        tokens: (phase === "planning" || phase === "handoff" ? publicTokens[p.id] : p.tokens).slice(),
      })),
      referee: { state: referee.state, row: referee.row, col: referee.col },
      track: track.slice(),
      queue: phase === "acting" ? queue.map((q) => ({ id: q.id, command: q.command, priority: q.priority, dir: q.dir, done: q.done })) : null,
      actIndex: phase === "acting" ? actIndex : 0,
    };
  }

  // ---------- planning ----------

  function startPlanning() {
    phase = "planning";
    plans = {};
    planners = alivePlayers().map((p) => p.id);
    planIndex = 0;
    // Whoever has used all their tokens gets new ones now, by their current track place.
    const empty = alivePlayers().filter((p) => p.tokens.length === 0);
    if (empty.length) handOutTokens(empty);
    publicTokens = players.map((p) => p.tokens.slice());
    draft = { command: null, priority: null };
    log(`— Round ${round}/${MAX_ROUNDS}: planning —`, "round");
    advancePlanning();
  }

  // Let bots plan until it is a person's turn; once everyone has planned, act.
  function advancePlanning() {
    while (planIndex < planners.length && isBot(planners[planIndex])) {
      const id = planners[planIndex];
      commitPlan(players[id], SumoBot.plan(snapshot(), id));
      planIndex++;
    }
    if (planIndex < planners.length) {
      phase = "planning";
      draft = { command: null, priority: null };
      render();
    } else {
      startActing();
    }
  }

  function commitPlan(p, plan) {
    plans[p.id] = { command: plan.command, priority: plan.priority };
    p.tokens = p.tokens.filter((t) => t !== plan.priority);
    // Used them all: the cycle is complete. New tokens are handed out when the next
    // round's planning starts (by the track as it stands then).
    if (p.tokens.length === 0) p.cycles++;
  }

  // Index of the next person (not a bot) still to plan after `from`, or -1.
  function nextHumanPlanner(from) {
    for (let i = from + 1; i < planners.length; i++) if (!isBot(planners[i])) return i;
    return -1;
  }

  function planner() {
    return players[planners[planIndex]];
  }

  function chooseCommand(command) {
    if (phase !== "planning" || !COMMANDS[command]) return;
    draft.command = command;
    render();
  }

  function choosePriority(n) {
    if (phase !== "planning" || !planner().tokens.includes(n)) return;
    draft.priority = n;
    render();
  }

  function lockIn() {
    if (phase !== "planning" || draft.command === null || draft.priority === null) return;
    commitPlan(planner(), draft);
    draft = { command: null, priority: null };
    phase = "handoff";
    render();
  }

  function continueFromHandoff() {
    if (phase !== "handoff") return;
    planIndex++;
    advancePlanning();
  }

  // ---------- acting ----------

  function startActing() {
    phase = "acting";
    // Priority order: lower number first; ties go to whoever is further left on the track.
    queue = planners
      .map((id) => {
        const target = resolveCommand(players[id], plans[id].command);
        // `dir` is the absolute direction the move will go (null for stay).
        return { id, ...plans[id], dir: target ? target.facing : null, done: false, outcome: "" };
      })
      .sort((a, b) => a.priority - b.priority || track.indexOf(a.id) - track.indexOf(b.id));
    log(`— Round ${round}/${MAX_ROUNDS}: acting —`, "round");
    queue.forEach((q) => log(`${NAMES[q.id]} planned: priority ${q.priority}, ${commandText(q.command)}`, "plan"));
    // In the first round, the player last in priority order does not get to act.
    if (round === 1) {
      const last = queue[queue.length - 1];
      last.done = true;
      last.outcome = "skipped (last in round 1)";
      log(`${NAMES[last.id]} is last in priority order in round 1 and does not move.`);
    }
    // actIndex points into `queue` at the player currently being asked.
    actIndex = queue.findIndex((q) => !q.done);
    render();
  }

  // Players who still have to act this round, in priority order.
  function pending() {
    return queue.filter((q) => !q.done);
  }

  // The player currently being asked whether to act now or wait.
  function offered() {
    return queue[actIndex];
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

  // When it's a bot's turn to act or wait, nothing happens until someone presses
  // the bot's button; then the bot chooses and its choice is carried out.
  function botStep() {
    if (phase !== "acting" || !isBot(offered().id)) return;
    const q = offered();
    if (SumoBot.actOrWait(snapshot(), q.id) === "wait" && !mustAct()) waitTurn();
    else actNow(q.command === "stay" ? SumoBot.stayFacing(snapshot(), q.id) : undefined);
  }

  function waitTurn() {
    if (phase !== "acting" || mustAct()) return;
    const q = offered();
    q.waiting = true;
    log(`${NAMES[q.id]} waits.`);
    advance();
    offered().waiting = false;
    render();
  }

  // `facing`: for a "stay" plan, the way the pawn turns to face as it stays (optional).
  function actNow(facing) {
    if (phase !== "acting") return;
    const q = offered();
    q.done = true;
    q.waiting = false;
    q.outcome = "acted";
    performCommand(players[q.id], q.command, q.command === "stay" ? facing : undefined);

    const remaining = alivePlayers();
    if (remaining.length === 1) {
      return endGame(remaining[0], "last pawn standing");
    }
    if (pending().length === 0) {
      if (alivePlayers().every((p) => p.cycles >= TOKEN_CYCLES)) {
        return endGame(players[track[0]], `leftmost on the track after ${TOKEN_CYCLES} full cycles of priority tokens`);
      }
      round++;
      startPlanning();
      return;
    }
    advance();
    offered().waiting = false;
    render();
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
      log(`${pawn.name} was pushed ${pushDir}, against its planned move — its move is cancelled.`);
    }
  }

  function endGame(player, reason) {
    winner = player;
    endReason = reason;
    phase = "over";
    log(`${winner.name} wins — ${reason}!`, "win");
    render();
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
        log(`${player.name} stays on ${from} and turns to face ${stayFacing}.`);
      } else {
        log(`${player.name} stays on ${from}, facing ${player.facing}.`);
      }
      return;
    }
    const v = VECTORS[target.facing];
    const turnedText = target.facing !== player.facing ? `turns ${command}, ` : "";
    player.facing = target.facing;

    // Walking off the board is allowed, and knocks the pawn out.
    if (!inBounds(target.row, target.col)) {
      player.alive = false;
      log(`${player.name} ${turnedText}walks off the board from ${from} and is out!`, "out");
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
    log(text);

    // Each piece in the line that directly pushes the next one is responsible for that push.
    const line = [player, ...chain];
    for (let i = 0; i < chain.length; i++) {
      const pusher = line[i];
      const pushed = line[i + 1];
      if (pusher === referee) {
        if (!pushed.alive) log(`${pushed.name} was pushed off the board by the Referee and is out!`, "out");
        continue;
      }
      if (pushed === referee) {
        if (referee.state === "gone") {
          pusher.alive = false;
          log(`${pusher.name} pushed the Referee off the board and is out! The Referee leaves the game.`, "out");
        } else {
          moveOnTrack(pusher, +1, "pushed the Referee");
        }
      } else {
        if (!pushed.alive) log(`${pushed.name} was pushed off the board by ${pusher.name} and is out!`, "out");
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
      log(`${player.name} enters the centre; the Referee moves to ${cellName(referee.row, referee.col)}.`);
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
    log(`${player.name} ${why} and moves ${step < 0 ? "left" : "right"} on the track.`);
  }

  // ---------- rendering ----------

  function render() {
    renderStatus();
    renderTrack();
    renderBoard();
    renderPanel();
    newGameBtn.hidden = phase === "setup";
    resetBtn.hidden = phase === "setup";
  }

  function roundInfo() {
    return `Round ${round}/${MAX_ROUNDS} · token cycle ${currentCycle()}/${TOKEN_CYCLES}`;
  }

  function renderStatus() {
    let text;
    let color = "var(--fg)";
    if (phase === "setup") {
      text = "New game: choose who plays";
    } else if (phase === "planning") {
      text = `${planner().name}, plan your action`;
      color = `var(--p${planner().id + 1})`;
    } else if (phase === "handoff") {
      text = "Planning…";
    } else if (phase === "acting") {
      const q = offered();
      if (isBot(q.id)) text = `${displayName(q.id)}'s turn to act or wait`;
      else text = mustAct() ? `${NAMES[q.id]} must act now` : `${NAMES[q.id]}: act now or wait?`;
      color = `var(--p${q.id + 1})`;
    } else {
      text = `${winner.name} wins!`;
      color = `var(--p${winner.id + 1})`;
    }
    statusEl.textContent = text;
    statusEl.style.color = color;
    document.getElementById("round").textContent = phase === "setup" ? "" : roundInfo();
  }

  function renderTrack() {
    trackEl.innerHTML = "";
    if (phase === "setup") return;
    trackEl.append(el("span", { className: "track-label", textContent: "Track:" }));
    track.forEach((id) => {
      trackEl.append(el("span", { className: `tag p${id + 1}`, textContent: displayName(id) }));
    });
    players
      .filter((p) => !p.alive)
      .forEach((p) => trackEl.append(el("span", { className: `tag p${p.id + 1} out`, textContent: `${p.name} (out)` })));
  }

  function renderBoard() {
    const planning = phase === "planning";
    const me = planning ? planner() : null;
    let actorId = null;
    if (phase === "acting") actorId = offered().id;
    if (phase === "over") actorId = winner.id;

    // Squares the current planner can click, keyed by "row,col".
    const targets = {};
    if (planning) {
      for (const cmd of ["forward", "left", "right"]) {
        const t = resolveCommand(me, cmd);
        if (inBounds(t.row, t.col)) targets[`${t.row},${t.col}`] = cmd;
      }
      targets[`${me.row},${me.col}`] = "stay";
    }

    boardEl.innerHTML = "";
    for (let row = 0; row < SIZE; row++) {
      for (let col = 0; col < SIZE; col++) {
        const cell = el("button", { type: "button", className: "cell" });
        cell.setAttribute("role", "gridcell");
        const occupant = playerAt(row, col);
        let label = cellName(row, col);

        if (pieceAt(row, col) === referee) {
          cell.append(el("span", { className: "referee", textContent: "R" }));
          label += ", Referee";
        }
        if (occupant) {
          cell.append(pawnEl(occupant, planning ? occupant.id === me.id : occupant.id === actorId));
          label += `, ${occupant.name} pawn facing ${occupant.facing}`;
          // Once plans are revealed, show each pending move's direction on the pawn.
          const q = phase === "acting" ? queue.find((x) => x.id === occupant.id && !x.done) : null;
          if (q) {
            const badge = el("span", {
              className: `plan-badge ${q.dir ? `to-${q.dir}` : "stay"}`,
              textContent: q.dir ? ARROWS[q.dir] : "■",
              title: `${occupant.name} plans to ${commandText(q.command)} (priority ${q.priority})`,
            });
            cell.append(badge);
            label += `, plans to ${q.dir ? `move ${q.dir}` : "stay"}`;
          }
        }

        const cmd = targets[`${row},${col}`];
        if (cmd) {
          cell.classList.add("target");
          if (draft.command === cmd) cell.classList.add("chosen");
          if (cmd !== "stay") cell.append(el("span", { className: "cmd-hint", textContent: COMMANDS[cmd].label }));
          cell.addEventListener("click", () => chooseCommand(cmd));
          label += `, plan: ${commandText(cmd)}`;
        } else {
          cell.tabIndex = -1;
        }
        cell.setAttribute("aria-label", label);
        boardEl.append(cell);
      }
    }

    if (referee.state === "center") {
      const ref = el("span", { className: "referee at-center", textContent: "R" });
      ref.setAttribute("aria-label", "Referee on the centre point");
      boardEl.append(ref);
    }
  }

  function pawnEl(player, active) {
    const deg = FACINGS.indexOf(player.facing) * 90;
    const pawn = el("span", { className: `pawn p${player.id + 1}` + (active ? " active" : "") }, [
      el("span", { className: "nose" }),
      el("span", { className: "num", textContent: player.id + 1 }),
    ]);
    pawn.style.setProperty("--rot", `${deg}deg`);
    return pawn;
  }

  function renderPanel() {
    panelEl.innerHTML = "";
    if (phase === "setup") renderSetupPanel();
    else if (phase === "planning") renderPlanningPanel();
    else if (phase === "handoff") renderHandoffPanel();
    else if (phase === "acting") renderActingPanel();
    else renderOverPanel();
  }

  function renderSetupPanel() {
    const rows = el("div", { className: "setup" });
    players.forEach((p) => {
      const row = el("div", { className: "setup-row" }, [
        el("span", { className: `tag p${p.id + 1}`, textContent: p.name }),
      ]);
      for (const [value, label] of [["human", "Person"], ["bot", "Bot 🤖"]]) {
        const b = el("button", { type: "button", className: "choice wide", textContent: label });
        b.dataset.seat = `${p.id}-${value}`;
        b.setAttribute("aria-pressed", String(seats[p.id] === value));
        if (seats[p.id] === value) b.classList.add("selected");
        b.addEventListener("click", () => {
          seats[p.id] = value;
          saveSeats();
          render();
        });
        row.append(b);
      }
      rows.append(row);
    });

    const allBots = seats.every((x) => x === "bot");
    const start = el("button", {
      type: "button",
      className: "primary",
      textContent: allBots ? "Start game (watch the bots)" : "Start game",
    });
    start.addEventListener("click", reset);
    panelEl.append(
      el("p", { className: "small", textContent: "Set each colour to a person or a bot. Bots plan instantly; when a bot is to act or wait, press its button to let it choose." }),
      rows,
      start,
    );
  }

  // The priority tokens each other player had left when this round's planning began.
  // This is public: everyone can work it out from the priorities revealed so far.
  function othersTokensEl(me) {
    const box = el("div", { className: "others-tokens" }, [
      el("p", { className: "small", textContent: "Other players' tokens at the start of planning:" }),
    ]);
    for (const p of alivePlayers()) {
      if (p.id === me.id) continue;
      const left = publicTokens[p.id];
      const row = el("div", { className: "tokens-row" }, [
        el("span", { className: `tag p${p.id + 1}`, textContent: displayName(p.id) }),
      ]);
      for (const n of PRIORITIES) {
        const has = left.includes(n);
        const chip = el("span", { className: "token" + (has ? "" : " used"), textContent: n });
        chip.title = has ? `${p.name} has token ${n}` : `${p.name} does not have token ${n} this round`;
        row.append(chip);
      }
      row.setAttribute("aria-label", `${p.name} has tokens ${left.join(", ") || "none"}`);
      box.append(row);
    }
    return box;
  }

  function renderPlanningPanel() {
    const me = planner();

    const cmds = el("div", { className: "choice-row" }, [el("span", { className: "choice-label", textContent: "Command" })]);
    for (const [name, c] of Object.entries(COMMANDS)) {
      const b = el("button", { type: "button", className: "choice wide", textContent: `${c.symbol} ${c.label}` });
      b.dataset.command = name;
      if (draft.command === name) b.classList.add("selected");
      b.addEventListener("click", () => chooseCommand(name));
      cmds.append(b);
    }

    const prios = el("div", { className: "choice-row" }, [el("span", { className: "choice-label", textContent: "Priority" })]);
    PRIORITIES.forEach((n) => {
      const b = el("button", { type: "button", className: "choice", textContent: n });
      b.dataset.priority = n;
      b.disabled = !me.tokens.includes(n);
      if (b.disabled) {
        b.title =
          n === me.lostToken
            ? "Not yours this cycle (from your track position when the tokens were handed out)"
            : "Already used — comes back once all are used";
        if (n === me.lostToken) b.classList.add("lost");
      }
      if (draft.priority === n) b.classList.add("selected");
      b.addEventListener("click", () => choosePriority(n));
      prios.append(b);
    });

    const info = [`Facing ${ARROWS[me.facing]} ${me.facing}.`];
    if (me.lostToken) info.push(`No token ${me.lostToken} this cycle (your track place).`);
    if (draft.command && draft.command !== "stay") {
      const t = resolveCommand(me, draft.command);
      if (!inBounds(t.row, t.col)) info.push("⚠ From here this walks off the board!");
    }
    if (round === 1) info.push("Round 1: the player last in priority order does not move.");

    const lock = el("button", { type: "button", className: "primary", textContent: "Lock in plan" });
    lock.disabled = draft.command === null || draft.priority === null;
    lock.addEventListener("click", lockIn);

    panelEl.append(
      cmds,
      prios,
      el("p", { className: "info", textContent: info.join(" ") }),
      othersTokensEl(me),
      el("p", {
        className: "small",
        textContent: "Keys: ↑ forward, ← left, → right, ↓/S stay, 1–4 priority, Enter to lock in. Others: look away!",
      }),
      lock,
    );
  }

  function renderHandoffPanel() {
    const done = players[planners[planIndex]];
    const nextIndex = nextHumanPlanner(planIndex);
    const last = nextIndex < 0;
    const next = last ? null : players[planners[nextIndex]];
    panelEl.append(
      el("p", { className: "handoff", textContent: `${done.name}'s plan is locked in and hidden.` }),
      el("p", { textContent: last ? "All plans are locked in." : `Pass the device to ${next.name}.` }),
    );
    const b = el("button", {
      type: "button",
      className: "primary",
      textContent: last ? "Reveal plans & act" : `I'm ${next.name} — start planning`,
    });
    b.addEventListener("click", continueFromHandoff);
    panelEl.append(b);
    b.focus({ preventScroll: true });
  }

  function renderActingPanel() {
    const current = offered();
    const list = el("ol", { className: "queue" });
    queue.forEach((q) => {
      let text = `${displayName(q.id)} — priority ${q.priority}: ${commandText(q.command)}`;
      if (q.done) text += ` (${q.outcome})`;
      else if (q.waiting) text += " (waiting)";
      list.append(
        el("li", {
          className: `p-text${q.id + 1}` + (q.done ? " done" : "") + (q === current ? " current" : ""),
          textContent: text,
        }),
      );
    });

    const rules = el("p", {
      className: "small",
      textContent:
        "Going round in priority order (ties: leftmost on the track), each player acts now or waits. If you wait, everyone else still to act chooses before you choose again. The player last in priority order among those still to act must act.",
    });

    // A bot's turn: one button lets the bot choose to act or wait.
    if (isBot(current.id)) {
      const botB = el("button", {
        type: "button",
        className: "primary",
        textContent: `▶ Let ${displayName(current.id)} make its move`,
      });
      botB.dataset.act = "bot";
      botB.addEventListener("click", botStep);
      panelEl.append(
        rules,
        list,
        el("div", { className: "act-buttons" }, [botB]),
        el("p", {
          className: "small",
          textContent: mustAct()
            ? "The bot is last still to act, so it will act. Key: Enter."
            : "The bot will choose to act now or wait. Key: Enter.",
        }),
      );
      return;
    }

    const me = players[current.id];
    const staying = current.command === "stay";
    const actB = el("button", {
      type: "button",
      className: "primary",
      textContent: staying
        ? `keep facing ${ARROWS[me.facing]} ${me.facing}`
        : `Act now: ${commandText(current.command)}`,
    });
    actB.dataset.act = "now";
    actB.addEventListener("click", () => actNow());

    // Acting on "stay", the pawn may also turn to face another way: the keep-facing
    // button and the three turn buttons are the same size, in a 2×2 grid.
    let turnRow = null;
    if (staying) {
      turnRow = el("div", { className: "stay-options" }, [actB]);
      for (const f of FACINGS) {
        if (f === me.facing) continue;
        const b = el("button", {
          type: "button",
          className: "secondary",
          textContent: `turn to face ${ARROWS[f]} ${f}`,
        });
        b.dataset.face = f;
        b.addEventListener("click", () => actNow(f));
        turnRow.append(b);
      }
    }
    const waitB = el("button", { type: "button", textContent: "Wait", className: "secondary" });
    waitB.dataset.act = "wait";
    waitB.disabled = mustAct();
    if (waitB.disabled) waitB.title = "Last player still to act — must act now";
    waitB.addEventListener("click", waitTurn);

    panelEl.append(
      rules,
      list,
      ...(turnRow
        ? [el("p", { className: "handoff", textContent: "Act now: stay and…" }), turnRow, el("div", { className: "act-buttons" }, [waitB])]
        : [el("div", { className: "act-buttons" }, [actB, waitB])]),
      el("p", {
        className: "small",
        textContent: staying
          ? "Keys: Enter act now (keep facing), arrow keys stay and face that way, W wait."
          : "Keys: Enter act now, W wait.",
      }),
    );
  }

  function renderOverPanel() {
    const b = el("button", { type: "button", className: "primary", textContent: "Play again" });
    b.addEventListener("click", reset);
    const change = el("button", { type: "button", className: "secondary", textContent: "Change players" });
    change.addEventListener("click", showSetup);
    panelEl.append(
      el("p", { className: "handoff", textContent: `${displayName(winner.id)} wins — ${endReason}.` }),
      el("div", { className: "act-buttons" }, [b, change]),
    );
  }

  // ---------- input ----------

  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (phase === "acting") {
      if (isBot(offered().id)) {
        if (e.key === "Enter" && e.target.tagName !== "BUTTON") botStep();
        return;
      }
      const arrowFacing = { ArrowUp: "up", ArrowRight: "right", ArrowDown: "down", ArrowLeft: "left" }[e.key];
      if (arrowFacing && offered().command === "stay") {
        e.preventDefault();
        actNow(arrowFacing);
      } else if (e.key === "Enter" && e.target.tagName !== "BUTTON") actNow();
      else if (e.key === "w" || e.key === "W") waitTurn();
      return;
    }
    if (phase !== "planning") return;
    const cmd = Object.entries(COMMANDS).find(([, c]) => c.key.includes(e.key));
    if (cmd) {
      e.preventDefault();
      chooseCommand(cmd[0]);
    } else if (["1", "2", "3", "4"].includes(e.key)) {
      choosePriority(Number(e.key));
    } else if (e.key === "Enter" && e.target.tagName !== "BUTTON") {
      lockIn();
    }
  });

  resetBtn.addEventListener("click", reset);
  newGameBtn.addEventListener("click", showSetup);
  showSetup();
})();
