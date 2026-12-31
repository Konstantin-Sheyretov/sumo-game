// The page: draws the game and passes players' choices to the engine.
//
// Two modes, picked automatically when the page loads:
// - local:   opened from GitHub Pages or a file. The rules run here (engine.js) and the
//            players share this one device, passing it round to plan.
// - network: opened from server.js. The rules run on the server; this device controls the
//            colours it picked in the lobby and gets updates as the game goes on.
(() => {
  "use strict";

  const E = window.SumoEngine;
  const { SIZE, PRIORITIES, NAMES, FACINGS } = E;
  const ARROWS = { up: "↑", right: "→", down: "↓", left: "←" };
  const COMMANDS = {
    forward: { label: "Forward", symbol: "↑", key: ["ArrowUp", "w", "W"] },
    left: { label: "Left", symbol: "↰", key: ["ArrowLeft", "a", "A"] },
    right: { label: "Right", symbol: "↱", key: ["ArrowRight", "d", "D"] },
    stay: { label: "Stay", symbol: "●", key: ["ArrowDown", "s", "S"] },
  };

  const boardEl = document.getElementById("board");
  const statusEl = document.getElementById("status");
  const roundEl = document.getElementById("round");
  const trackEl = document.getElementById("track");
  const panelEl = document.getElementById("panel");
  const logEl = document.getElementById("log");
  const announcerEl = document.getElementById("announcer");
  const joinTopEl = document.getElementById("join-top");
  const resetBtn = document.getElementById("reset");
  const newGameBtn = document.getElementById("new-game");

  // "loading" until we know whether a game server is there.
  let mode = "loading";

  // Local mode: who plays each colour ("human" or "bot"), the engine, and the colour that
  // has just locked in a plan (while the "pass the device" screen is showing).
  const SEATS_KEY = "sumo-seats";
  const AVATARS_KEY = "sumo-avatars";
  let seats = loadSeats();
  let avatars = loadAvatars(); // the avatar each person-played colour picked
  const USE_AVATARS_KEY = "sumo-use-avatars";
  let useAvatars = loadUseAvatars(); // off unless switched on (on one device, this device decides)
  // Per colour: let bots move without that player pressing (on unless switched off).
  const AUTO_KEY = "sumo-auto-bots";
  let autoBots = loadAutoBots();
  // Per colour: the short name its player typed ("" for none).
  const NAMES_KEY = "sumo-names";
  let names = loadNames();

  let game = null;
  let handoffFrom = null;

  // Network mode: this device's id and the latest update from the server.
  const CLIENT_KEY = "sumo-client";
  let clientId = null;
  let net = null;
  let connected = false;
  let errorText = "";
  // How this device talks to the room: { kind: "server" | "host" | "guest", send(action), leave() }.
  let link = null;

  // Local mode's setup screen: play on this device, host an online room, or join one.
  let setupTab = "device";
  let peerStatus = ""; // progress or problems while creating or joining an online room
  let joinCode = "";

  // The plan being put together on this device.
  let draft = { seat: null, round: null, command: null, priority: null };

  // ---------- helpers ----------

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
      localStorage.setItem(AVATARS_KEY, JSON.stringify(avatars));
    } catch (e) {
      // Not saved; the choice still applies to this game.
    }
  }

  function loadNames() {
    try {
      const saved = JSON.parse(localStorage.getItem(NAMES_KEY));
      if (Array.isArray(saved) && saved.length === NAMES.length) return saved.map((n) => E.cleanName(n));
    } catch (e) {
      // Fall back to no names.
    }
    return NAMES.map(() => "");
  }

  function saveNames() {
    try {
      localStorage.setItem(NAMES_KEY, JSON.stringify(names));
    } catch (e) {
      // Not remembered; still applies to this game.
    }
  }

  // What to call a colour's player: their typed name, or the colour's name. In a game the
  // names come from the game; before it, from this device's setup or the lobby.
  function seatName(id, v) {
    let n = "";
    if (v && v.names) n = v.names[id];
    else if (mode === "network") n = net && net.lobby ? net.lobby.seats[id].name : "";
    else if (seats[id] !== "bot") n = names[id];
    return n || NAMES[id];
  }

  // A box for typing a colour's short name. `onName` gets the cleaned name.
  function nameInput(seat, value, onName) {
    const input = el("input", {
      type: "text",
      className: "name-input",
      value,
      placeholder: "Name (optional)",
      maxLength: E.NAME_MAX,
      autocomplete: "off",
      spellcheck: false,
    });
    input.dataset.nameSeat = String(seat);
    input.setAttribute("aria-label", `${NAMES[seat]}: player's name`);
    input.addEventListener("input", () => onName(E.cleanName(input.value), false));
    input.addEventListener("change", () => onName(E.cleanName(input.value), true));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") input.blur();
    });
    return input;
  }

  function loadAutoBots() {
    try {
      const saved = JSON.parse(localStorage.getItem(AUTO_KEY));
      if (Array.isArray(saved) && saved.length === NAMES.length && saved.every((x) => typeof x === "boolean")) return saved;
    } catch (e) {
      // Fall back to all on.
    }
    return NAMES.map(() => true);
  }

  function saveAutoBots() {
    try {
      localStorage.setItem(AUTO_KEY, JSON.stringify(autoBots));
    } catch (e) {
      // Not remembered; still applies to this game.
    }
  }

  // The "⚡ Auto bots" switch for one colour. `onSet` is null when this device may not change it.
  function autoBotsButton(seat, on, onSet) {
    const b = button(on ? "⚡ Auto bots: on" : "⚡ Auto bots: off", "choice wide auto-bots" + (on ? " selected" : ""), () => onSet && onSet(!on), {
      auto: `${seat}`,
    });
    b.setAttribute("aria-pressed", String(on));
    b.title = on ? "Bots move without waiting for this player to press" : "This player presses to let each bot move";
    b.disabled = !onSet;
    return b;
  }

  // One device: do bots move by themselves? Only while every person still in the game has
  // auto on; once no person is left, observers step through with the bot's button.
  function localAuto() {
    const people = NAMES.map((_, i) => i).filter((i) => !game.isBot(i) && game.isAlive(i));
    return people.length > 0 && people.every((i) => autoBots[i]);
  }

  function loadUseAvatars() {
    try {
      return localStorage.getItem(USE_AVATARS_KEY) === "on";
    } catch (e) {
      return false;
    }
  }

  function saveUseAvatars() {
    try {
      localStorage.setItem(USE_AVATARS_KEY, useAvatars ? "on" : "off");
    } catch (e) {
      // Not remembered; still applies to this game.
    }
  }

  // The "Avatars: Off / On" switch. `onSet` is null when this device may not change it.
  function avatarsSwitch(on, onSet) {
    const row = el("div", { className: "setup-row avatars-switch" }, [el("span", { className: "choice-label wide-label", textContent: "Avatars" })]);
    if (!onSet) {
      row.append(el("span", { className: "seat-status", textContent: `${on ? "On" : "Off"} (the host decides)` }));
      return row;
    }
    for (const [value, label] of [[false, "Off"], [true, "On"]]) {
      const b = button(label, "choice wide" + (on === value ? " selected" : ""), () => onSet(value), { avatars: value ? "on" : "off" });
      b.setAttribute("aria-pressed", String(on === value));
      row.append(b);
    }
    return row;
  }

  function loadAvatars() {
    try {
      const saved = JSON.parse(localStorage.getItem(AVATARS_KEY));
      if (Array.isArray(saved) && saved.length === NAMES.length && saved.every(E.validPlayerAvatar) && new Set(saved).size === saved.length) {
        return saved;
      }
    } catch (e) {
      // Fall back to the defaults below.
    }
    return NAMES.map((_, i) => `p${i}`);
  }

  // ---------- avatars ----------

  function avatarEl(id, className = "avatar") {
    const span = el("span", { className });
    span.innerHTML = window.SumoAvatars.svg(id);
    return span;
  }

  function avatarName(id) {
    return id ? window.SumoAvatars.find(id).name : "";
  }

  // A colour's name tag, with its avatar when there is one.
  function tagEl(id, text, avatar, extra = "") {
    const tag = el("span", { className: `tag p${id + 1}${extra}` });
    if (avatar) tag.append(avatarEl(avatar, "mini-avatar"));
    tag.append(text);
    return tag;
  }

  // A row of the people's avatars to pick from. `taken` are avatars other colours have;
  // `onPick` is null when this device may not change the choice.
  function avatarPicker(seat, current, taken, onPick) {
    const row = el("div", { className: "avatar-pick" });
    for (let n = 0; n < E.PLAYER_AVATARS; n++) {
      const id = `p${n}`;
      const b = el("button", { type: "button", className: "avatar-choice" + (id === current ? " selected" : "") });
      b.append(avatarEl(id, "pick-avatar"));
      b.dataset.avatar = `${seat}-${id}`;
      b.title = avatarName(id) + (taken.includes(id) ? " (taken)" : "");
      b.setAttribute("aria-label", `${NAMES[seat]}: ${avatarName(id)}`);
      b.setAttribute("aria-pressed", String(id === current));
      b.disabled = !onPick || (taken.includes(id) && id !== current);
      if (onPick) b.addEventListener("click", () => onPick(id));
      row.append(b);
    }
    return row;
  }

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    Object.assign(node, props);
    children.forEach((c) => node.append(c));
    return node;
  }

  function button(text, className, onClick, data = {}) {
    const b = el("button", { type: "button", className, textContent: text });
    Object.entries(data).forEach(([k, v]) => (b.dataset[k] = v));
    b.addEventListener("click", onClick);
    return b;
  }

  function cellName(row, col) {
    return E.cellName(row, col);
  }

  function commandText(command) {
    return E.commandText(command);
  }

  // ---------- what this device sees ----------

  // Everything the drawing code needs: the game view, the colours this device controls,
  // and whose plan (if anyone's) is being made here right now.
  function context() {
    if (mode === "local") {
      if (!game) return { phase: "setup", v: null, mine: new Set(), planner: null };
      const humans = NAMES.map((_, i) => i).filter((i) => !game.isBot(i));
      let planner = null;
      if (game.phase === "planning" && handoffFrom === null) {
        const next = game.waitingToPlan().find((id) => !game.isBot(id));
        planner = next === undefined ? null : next;
      }
      // While planning, show only what the current planner may see.
      const viewers = game.phase === "planning" ? (planner === null ? [] : [planner]) : humans;
      const v = game.view(viewers);
      return withDraft({ phase: v.phase, v, mine: new Set(humans), planner });
    }

    if (!net || !net.game) return { phase: "setup", v: null, mine: new Set(net ? net.you.seats : []), planner: null };
    const v = net.game;
    const mine = new Set(net.you.seats);
    let planner = null;
    if (v.phase === "planning") {
      const next = v.waitingToPlan.find((id) => mine.has(id) && v.seats[id] !== "bot");
      planner = next === undefined ? null : next;
    }
    return withDraft({ phase: v.phase, v, mine, planner });
  }

  // Start a fresh draft whenever the planner or the round changes.
  function withDraft(c) {
    if (draft.seat !== c.planner || draft.round !== c.v.round) {
      draft = { seat: c.planner, round: c.v.round, command: null, priority: null };
    }
    return c;
  }

  function isBotSeat(v, id) {
    return v.seats[id] === "bot";
  }

  function displayName(v, id) {
    return isBotSeat(v, id) ? `${NAMES[id]} 🤖` : seatName(id, v);
  }

  function lobbySeat(id) {
    return net && net.lobby ? net.lobby.seats[id] : null;
  }

  // In network mode: a colour whose player has dropped off, so another device may take it.
  function canTakeOver(id) {
    const s = lobbySeat(id);
    return mode === "network" && s && s.type !== "bot" && s.owner !== "you" && (!s.owner || !s.online);
  }

  // In network mode: may this device press Start / a bot's button, restart, or end the game?
  // Spectators may not, unless no player is connected at all.
  function mayVote() {
    return mode !== "network" || Boolean(net && net.you.mayVote);
  }

  // Restart or end the game: anyone playing a colour, even one that is out.
  function mayManage() {
    return mode !== "network" || Boolean(net && net.you.mayManage);
  }

  // Network mode: who has pressed for the action that is waiting (start, or a bot's move).
  function pressesEl() {
    const votes = net && net.votes;
    if (!votes || votes.devices.length === 0) return el("span");
    const list = el("ul", { className: "press-status" });
    for (const d of votes.devices) {
      const name = d.seats.map((id) => seatName(id, net && net.game)).join(" & ");
      list.append(
        el("li", {
          className: d.pressed ? "pressed" : "",
          textContent: `${d.you ? `You (${name})` : name}: ${d.auto ? "auto ✓" : d.pressed ? "pressed ✓" : "waiting…"}`,
        }),
      );
    }
    const done = votes.devices.filter((d) => d.pressed).length;
    return el("div", { className: "presses" }, [
      el("p", { className: "small", textContent: `Every player presses before it happens (${done}/${votes.devices.length}):` }),
      list,
    ]);
  }

  // The button for an action every player has to press: press, or take your press back.
  function pressButton(label, type) {
    if (mode !== "network") return button(label, "primary", () => act({ type }), { act: type });
    if (net.votes && net.votes.youPressed) {
      return button("Take back my press", "secondary", () => act({ type: "unpress" }), { act: "unpress" });
    }
    const b = button(label, "primary", () => act({ type }), { act: type });
    b.disabled = !mayVote();
    return b;
  }

  // ---------- actions ----------

  function act(action) {
    if (mode === "loading") return;
    if (mode === "network") return send(action);
    switch (action.type) {
      case "start":
        game = E.create(seats, { avatars, useAvatars, names });
        game.start();
        handoffFrom = null;
        break;
      case "plan":
        if (game.submitPlan(action.seat, action.plan)) handoffFrom = action.seat;
        break;
      case "continue":
        handoffFrom = null;
        break;
      case "act":
        game.actNow(action.facing);
        break;
      case "wait":
        game.waitTurn();
        break;
      case "bot":
        game.botStep();
        break;
      case "restart":
        game = E.create(game.seats, { avatars: game.chosenAvatars, useAvatars: game.useAvatars, names: game.names });
        game.start();
        handoffFrom = null;
        break;
      case "lobby":
        game = null;
        break;
    }
    // Once everyone has planned (and nobody is looking at the hand-over screen), act.
    if (game && game.phase === "planning" && handoffFrom === null && game.allPlanned()) game.startActing();
    // Bots whose move nobody has to confirm play on straight away.
    for (let n = 0; n < 200 && game && game.phase === "acting" && game.isBot(game.offeredId) && localAuto(); n++) {
      game.botStep();
      if (game.phase === "planning" && game.allPlanned()) game.startActing();
    }
    render();
  }

  function send(action) {
    errorText = "";
    if (link) link.send(action);
  }

  // Requests to server.js go by POST; its updates arrive as Server-Sent Events.
  function serverSend(action) {
    fetch("api/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client: clientId, ...action }),
    })
      .then((r) => r.json().catch(() => ({})).then((body) => ({ ok: r.ok, body })))
      .then(({ ok, body }) => {
        if (!ok) {
          errorText = body.error || "That didn't work.";
          render();
        }
      })
      .catch(() => {
        errorText = "Couldn't reach the game server.";
        render();
      });
  }

  function chooseCommand(command) {
    const c = context();
    if (c.planner === null || !COMMANDS[command]) return;
    draft.command = command;
    render();
  }

  function choosePriority(n) {
    const c = context();
    if (c.planner === null || !c.v.players[c.planner].tokens.includes(n)) return;
    draft.priority = n;
    render();
  }

  function lockIn() {
    const c = context();
    if (c.planner === null || draft.command === null || draft.priority === null) return;
    const plan = { command: draft.command, priority: draft.priority };
    draft = { seat: null, round: null, command: null, priority: null };
    act({ type: "plan", seat: c.planner, plan });
  }

  // ---------- drawing ----------

  function render() {
    // Redraws (e.g. another device's update) must not throw away a name being typed.
    const focused = document.activeElement;
    const typing =
      focused && focused.dataset && focused.dataset.nameSeat !== undefined
        ? { seat: focused.dataset.nameSeat, value: focused.value, start: focused.selectionStart, end: focused.selectionEnd }
        : null;
    renderAll();
    if (typing) {
      const again = panelEl.querySelector(`input[data-name-seat="${typing.seat}"]`);
      if (again) {
        again.value = typing.value;
        again.focus({ preventScroll: true });
        try {
          again.setSelectionRange(typing.start, typing.end);
        } catch (e) {
          // Some inputs don't support selection; focus is enough.
        }
      }
    }
  }

  function renderAll() {
    const c = context();
    renderStatus(c);
    renderTrack(c);
    renderBoard(c);
    renderPanel(c);
    renderLog(c);
    renderAnnouncer(c);
    const inGame = c.phase !== "setup";
    resetBtn.hidden = !inGame || !mayManage();
    newGameBtn.hidden = !inGame || !mayManage();
    newGameBtn.textContent = mode === "network" ? "Back to lobby" : "New game";
  }

  function renderStatus(c) {
    const { v } = c;
    let text;
    let color = "var(--fg)";
    if (c.phase === "setup") {
      text = mode === "network" ? "Lobby: pick your colour" : mode === "local" ? "New game: choose who plays" : "";
    } else if (c.phase === "planning") {
      if (c.planner !== null) {
        text = `${seatName(c.planner, v)}, plan your action`;
        color = `var(--p${c.planner + 1})`;
      } else if (mode === "local") {
        text = "Planning…";
      } else {
        text = `Waiting for ${v.waitingToPlan.map((id) => seatName(id, v)).join(", ")} to plan…`;
      }
    } else if (c.phase === "acting") {
      const id = v.offered;
      if (isBotSeat(v, id)) text = `${displayName(v, id)}'s turn to act or wait`;
      else if (c.mine.has(id)) text = v.mustAct ? `${seatName(id, v)} must act now` : `${seatName(id, v)}: act now or wait?`;
      else text = `Waiting for ${seatName(id, v)} to act or wait…`;
      color = `var(--p${id + 1})`;
    } else {
      text = `${seatName(v.winner, v)} wins!`;
      color = `var(--p${v.winner + 1})`;
    }
    statusEl.textContent = text;
    statusEl.style.color = color;

    let info = c.phase === "setup" ? "" : `Round ${v.round}/${v.maxRounds} · token cycle ${v.cycle}/${v.tokenCycles}`;
    if (mode === "network") {
      const you = [...c.mine].map((id) => seatName(id, v));
      const status = net && net.you.out ? `You're out (${you.join(", ")}): watching` : you.length ? `You: ${you.join(", ")}` : "You're watching (spectator)";
      info += `${info ? " · " : ""}${status}`;
    }
    roundEl.textContent = info;
  }

  function renderTrack(c) {
    trackEl.innerHTML = "";
    if (c.phase === "setup") return;
    const { v } = c;
    trackEl.append(el("span", { className: "track-label", textContent: "Track:" }));
    v.track.forEach((id) => trackEl.append(tagEl(id, displayName(v, id), v.avatars[id])));
    v.players.filter((p) => !p.alive).forEach((p) => trackEl.append(tagEl(p.id, `${p.name} (out)`, v.avatars[p.id], " out")));
  }

  function renderBoard(c) {
    boardEl.innerHTML = "";
    boardEl.classList.toggle("with-avatars", Boolean(c.v && c.v.useAvatars));
    if (c.phase === "setup") {
      drawEmptyBoard();
      return;
    }
    const { v } = c;
    const me = c.planner !== null ? v.players[c.planner] : null;
    let actorId = null;
    if (c.phase === "acting") actorId = v.offered;
    if (c.phase === "over") actorId = v.winner;

    // Squares the current planner can click, keyed by "row,col".
    const targets = {};
    if (me) {
      for (const cmd of ["forward", "left", "right"]) {
        const t = E.resolveCommand(me, cmd);
        if (E.inBounds(t.row, t.col)) targets[`${t.row},${t.col}`] = cmd;
      }
      targets[`${me.row},${me.col}`] = "stay";
    }
    const refOn = (row, col) => v.referee.state === "square" && v.referee.row === row && v.referee.col === col;

    for (let row = 0; row < SIZE; row++) {
      for (let col = 0; col < SIZE; col++) {
        const cell = el("button", { type: "button", className: "cell" });
        cell.setAttribute("role", "gridcell");
        const occupant = v.players.find((p) => p.alive && p.row === row && p.col === col);
        let label = cellName(row, col);

        if (refOn(row, col)) {
          cell.append(refereeEl(v.refereeAvatar));
          label += v.refereeAvatar ? `, Referee ${avatarName(v.refereeAvatar)}` : ", Referee";
        }
        if (occupant) {
          const name = v.names && v.names[occupant.id];
          cell.append(pawnEl(occupant, me ? occupant.id === me.id : occupant.id === actorId, v.avatars[occupant.id], name));
          // With avatars, the name goes on a label under the face (on the square, so it
          // stays at the bottom however the pawn is turned).
          if (name && v.avatars[occupant.id]) cell.append(el("span", { className: "pawn-label", textContent: name }));
          label += `, ${occupant.name} pawn facing ${occupant.facing}`;
          if (v.avatars[occupant.id]) label += ` (${avatarName(v.avatars[occupant.id])})`;
          // Once plans are revealed, show each pending move's direction on the pawn.
          const q = v.queue ? v.queue.find((x) => x.id === occupant.id && !x.done) : null;
          if (q) {
            cell.append(
              el("span", {
                className: `plan-badge ${q.dir ? `to-${q.dir}` : "stay"}`,
                textContent: q.dir ? ARROWS[q.dir] : "■",
                title: `${occupant.name} plans to ${commandText(q.command)} (priority ${q.priority})`,
              }),
            );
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

    if (v.referee.state === "center") {
      const ref = refereeEl(v.refereeAvatar, " at-center");
      ref.setAttribute("aria-label", `Referee${v.refereeAvatar ? ` ${avatarName(v.refereeAvatar)}` : ""} on the centre point`);
      boardEl.append(ref);
    }
  }

  // The striped referee piece: this game's referee avatar, a plain "R" without avatars, or
  // a "?" before a game with avatars starts (the referee is drawn at random then).
  function refereeEl(avatar, extra = "", mystery = false) {
    if (!avatar) return el("span", { className: `referee${mystery ? " mystery" : ""}${extra}`, textContent: mystery ? "?" : "R" });
    const ref = el("span", { className: `referee${extra}` });
    ref.append(avatarEl(avatar, "ref-avatar"));
    return ref;
  }

  // Before a game starts the board is empty: the starting corners and the referee are
  // drawn at random when the game starts.
  function drawEmptyBoard() {
    for (let row = 0; row < SIZE; row++) {
      for (let col = 0; col < SIZE; col++) {
        const cell = el("button", { type: "button", className: "cell", tabIndex: -1 });
        cell.setAttribute("role", "gridcell");
        cell.setAttribute("aria-label", cellName(row, col));
        boardEl.append(cell);
      }
    }
    // With avatars on, the referee is drawn at random when the game starts.
    const avatarsOn = mode === "network" ? Boolean(net && net.lobby.useAvatars) : useAvatars;
    boardEl.classList.toggle("with-avatars", avatarsOn);
    boardEl.append(refereeEl(null, " at-center", avatarsOn));
  }

  // A pawn in its colour, with a pointer showing which way it faces. On it: the player's
  // name (or number), or with avatars their face. Faces and writing stay upright however
  // the pawn is turned; longer names are written smaller to fit.
  function pawnEl(player, active, avatar, name) {
    const deg = FACINGS.indexOf(player.facing) * 90;
    const parts = [el("span", { className: "nose" })];
    if (avatar) {
      parts.push(avatarEl(avatar, "avatar"));
    } else {
      const text = name || String(player.id + 1);
      const num = el("span", { className: "num" + (name ? " named" : ""), textContent: text });
      num.style.setProperty("--len", String(Math.max(2, Array.from(text).length)));
      parts.push(num);
    }
    const pawn = el("span", { className: `pawn p${player.id + 1}` + (active ? " active" : "") }, parts);
    pawn.style.setProperty("--rot", `${deg}deg`);
    return pawn;
  }

  // ---------- the announcer (for observers only) ----------
  //
  // Spectators, and anyone watching a game of bots on this device, get bombastic
  // commentary on what happens. It is made from the public history only, so it shows
  // nothing that observers couldn't already see.

  const SHOUTS = {
    start: [
      "Ladies and gentlemen, robots and referees… WELCOME TO THE RING! Tonight's referee: {ref}!",
      "The crowd is ON ITS FEET! Four contenders, one ring, and {ref} keeping order. LET'S GO!",
      "It's sumo night, folks! {ref} adjusts the stripes… this is going to be MAGNIFICENT!",
    ],
    "start-plain": [
      "Ladies and gentlemen… WELCOME TO THE RING! Four contenders, one referee, ZERO mercy!",
      "The crowd is ON ITS FEET! Four wrestlers enter the ring. Only one will rule it!",
    ],
    "track-start": [
      "{who} starts at the front of the track. The pressure is ON!",
      "Fortune smiles on {who}, leading the track before a single shove!",
    ],
    planning: [
      "Round {n}! The wrestlers are plotting in SECRET. I can hear the gears turning!",
      "Round {n}! Shifty eyes all round, folks. Somebody is planning something DEVIOUS!",
      "Round {n} begins! Tokens are clinking, plans are brewing, and I need a snack!",
    ],
    "planning-last": ["THE FINAL ROUND! Everything comes down to THIS! I can't watch! (I'm watching.)"],
    acting: [
      "The plans are REVEALED! Let the chaos BEGIN!",
      "Cards on the table! Who blinks first? WHO BLINKS FIRST?!",
      "Here we go! Every move is out in the open now!",
    ],
    skip: [
      "{who} is still tying their belt — no move this round! Embarrassing!",
      "{who} came last in the order and just stands there, waving at the crowd!",
    ],
    wait: [
      "{who} WAITS… mind games! Pure psychological warfare!",
      "{who} bides their time. The patience of a mountain monk!",
      "{who} says 'after you'. So polite! So SUSPICIOUS!",
    ],
    cancel: [
      "{who}'s plan is RUINED! Shoved backwards before they could take a step!",
      "Oh, the HUMILIATION! {who} gets pushed back and the plan goes up in smoke!",
    ],
    stay: [
      "{who} stands firm. Like a mountain. A very round mountain.",
      "{who} doesn't budge an inch! Rooted like an ancient tree!",
      "{who} stays put and glares at everyone. Intimidating!",
    ],
    turn: [
      "{who} spins to face {dir}! What a PIROUETTE!",
      "{who} whirls round to face {dir}! The judges give it a ten!",
    ],
    move: [
      "{who} shuffles to {to} with menacing grace.",
      "{who} creeps over to {to}… the tension is UNBEARABLE!",
      "A bold step by {who} onto {to}!",
    ],
    push: [
      "WHAM! {who} slams into {victims}!",
      "{who} SHOVES {victims} across the ring! The crowd goes WILD!",
      "Oh my goodness! {who} bulldozes {victims} like a runaway sushi cart!",
    ],
    pushref: [
      "{who} bumps right into the referee! {ref} is NOT amused!",
      "{who} shoves {ref}! You can't DO that! …Apparently you can!",
    ],
    center: [
      "{who} storms the centre of the ring! {ref} scrambles out of the way!",
      "{who} claims the middle! {ref} hops aside like a startled pigeon!",
    ],
    trackleft: ["{who} surges ahead on the track!", "Up the track goes {who}! The momentum is REAL!"],
    trackright: ["{who} slides back on the track for that referee incident. Justice!", "The track punishes {who}. Down a place!"],
    pushoff: [
      "OUT! {victim} is SENT FLYING by {who}! Pack your bags!",
      "GOODBYE, {victim}! {who} launches them clean out of the ring!",
      "UNBELIEVABLE! {victim} is OUT, and {who} didn't even break a sweat!",
    ],
    refpushoff: ["The referee just knocked {victim} OUT of the ring?! Is that even LEGAL?!"],
    walkoff: [
      "{who} just… walked off the edge?! I have NEVER seen such confidence!",
      "Oh no, {who}! That's the wrong way! OUT on their own two feet!",
    ],
    refoff: [
      "SCANDAL! {who} pushed the REFEREE out of the ring and is DISQUALIFIED!",
      "OUTRAGEOUS! {who} sends {ref} flying and gets thrown out! What a night!",
    ],
    winlast: [
      "AND IT'S OVER! {who} IS THE LAST ONE STANDING! A LEGEND IS BORN!",
      "VICTORY! {who} rules the ring! Somebody get this champion a trophy!",
    ],
    wintrack: [
      "THE FINAL BELL! {who} takes it on the track! What a CHAMPION!",
      "It's all over! {who} wins on the track, cool as a cucumber!",
    ],
  };

  // The same history line always gets the same line of commentary.
  function pick(list, seed) {
    let h = 0;
    for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return list[h % list.length];
  }

  function shout(v, ev, index) {
    // The announcer calls players by their goofy avatar's name and colour, or the colour.
    const who = (id) => (v.avatars[id] ? `${avatarName(v.avatars[id])} (${NAMES[id]})` : NAMES[id]);
    const ref = v.refereeAvatar ? avatarName(v.refereeAvatar) : "the referee";
    const words = { who: ev.id !== undefined ? who(ev.id) : "", ref, n: ev.round, to: ev.to, dir: ev.turn };
    let key = ev.type;
    switch (ev.type) {
      case "start":
        if (!v.refereeAvatar) key = "start-plain";
        break;
      case "planning":
        key = ev.last ? "planning-last" : "planning";
        break;
      case "stay":
        key = ev.turn ? "turn" : "stay";
        break;
      case "move": {
        const victims = ev.pushed.filter((x) => x !== "ref").map(who);
        if (victims.length) {
          words.victims = victims.join(" AND ");
          key = "push";
        } else if (ev.pushed.includes("ref")) key = "pushref";
        else key = "move";
        break;
      }
      case "track":
        if (ev.ref || ev.step > 0) key = "trackright";
        else return null; // pushes already got their own line
        break;
      case "pushoff":
        words.victim = who(ev.id);
        if (ev.by === "ref") key = "refpushoff";
        else words.who = who(ev.by);
        break;
      case "win":
        key = ev.last ? "winlast" : "wintrack";
        break;
    }
    const list = SHOUTS[key];
    if (!list) return null;
    return pick(list, `${index}:${key}`)
      .replace(/\{(\w+)\}/g, (_, k) => words[k] ?? "")
      .replace(/(^|[.!?]\s+)([a-z])/g, (_, a, b) => a + b.toUpperCase()); // "the referee" starting a sentence
  }

  // ---------- sound for observers ----------
  //
  // Music, effects and the announcer's voice (sound.js). Browsers only play sound after a
  // tap, so it starts with the "Sound on" button; which parts are on is remembered.

  const SOUND_KEY = "sumo-sound";
  let soundPrefs = loadSoundPrefs();
  let soundOn = false; // "Sound on" was tapped on this page
  let heardUpTo = -1; // the last history line already played

  function loadSoundPrefs() {
    try {
      const s = JSON.parse(localStorage.getItem(SOUND_KEY));
      if (s && typeof s.voice === "boolean" && typeof s.music === "boolean") return s;
    } catch (e) {
      // Fall back to everything on.
    }
    return { voice: true, music: true };
  }

  function saveSoundPrefs() {
    try {
      localStorage.setItem(SOUND_KEY, JSON.stringify(soundPrefs));
    } catch (e) {
      // Not remembered; still applies now.
    }
  }

  // The most dramatic effect among new events: the win, a knockout, a push, a new round.
  function effectFor(events) {
    const has = (pred) => events.some(pred);
    if (has((e) => e.type === "win")) return "fanfare";
    if (has((e) => ["pushoff", "walkoff", "refoff"].includes(e.type))) return "gong";
    if (has((e) => e.type === "move" && e.pushed.length)) return "thump";
    if (has((e) => e.type === "planning")) return "roll";
    if (has((e) => e.type === "start" || e.type === "center")) return "ding";
    return null;
  }

  // Play what's new since last time: one effect and the newest lines of commentary.
  function playNew(c, items) {
    const last = c.v.log.length - 1;
    if (last < heardUpTo) heardUpTo = -1; // a new game started
    const events = c.v.log.slice(heardUpTo + 1).map((l) => l.ev).filter(Boolean);
    const fresh = items.filter((x) => x.i > heardUpTo);
    heardUpTo = last;
    SumoSound.music(soundPrefs.music && (c.phase === "planning" || c.phase === "acting"));
    const fx = effectFor(events);
    if (fx) SumoSound.effect(fx);
    if (soundPrefs.voice) fresh.slice(-2).forEach((x) => SumoSound.say(x.text));
  }

  function soundControls(items) {
    const row = el("div", { className: "sound-controls" });
    if (!soundOn) {
      row.append(
        button(
          "🔊 Sound on",
          "sound-btn",
          () => {
            SumoSound.unlock();
            soundOn = true;
            // Start with the latest line rather than the whole history.
            heardUpTo = items.length ? items[items.length - 1].i - 1 : -1;
            render();
          },
          { sound: "on" },
        ),
      );
      return row;
    }
    const toggle = (key, label) =>
      button(
        `${label}: ${soundPrefs[key] ? "on" : "off"}`,
        "sound-btn" + (soundPrefs[key] ? " on" : ""),
        () => {
          soundPrefs[key] = !soundPrefs[key];
          saveSoundPrefs();
          if (key === "voice" && !soundPrefs.voice && window.speechSynthesis) speechSynthesis.cancel();
          render();
        },
        { sound: key },
      );
    row.append(
      toggle("voice", "🎙 Voice"),
      toggle("music", "🥁 Music"),
      button(
        "🔇 Sound off",
        "sound-btn",
        () => {
          soundOn = false;
          SumoSound.stopAll();
          render();
        },
        { sound: "off" },
      ),
    );
    if (!SumoSound.canSpeak) row.append(el("span", { className: "sound-note", textContent: "(this browser can't speak)" }));
    return row;
  }

  // Watching rather than playing: a spectator device, or a game of bots on this device.
  function isObserver(c) {
    if (c.phase === "setup" || !c.v) return false;
    if (mode === "network") return Boolean(net && net.you.spectator);
    // One device: watching once every pawn still in the game is a bot.
    return c.v.players.every((p) => !p.alive || c.v.seats[p.id] === "bot");
  }

  function renderAnnouncer(c) {
    announcerEl.innerHTML = "";
    announcerEl.hidden = !isObserver(c);
    if (announcerEl.hidden) {
      // Players never hear it either (e.g. a spectator who has just picked a colour).
      if (window.SumoSound && SumoSound.unlocked) SumoSound.stopAll();
      return;
    }
    const items = [];
    c.v.log.forEach((l, i) => {
      if (!l.ev) return;
      const text = shout(c.v, l.ev, i);
      if (text) items.push({ i, text });
    });
    if (soundOn) playNew(c, items);
    const recent = items.slice(-5).reverse().map((x) => x.text);
    announcerEl.append(
      el("div", { className: "announcer-top" }, [el("p", { className: "announcer-label", textContent: "📣 The announcer" }), soundControls(items)]),
    );
    if (!recent.length) return;
    announcerEl.append(el("p", { className: "announcer-headline", textContent: recent[0] }));
    const older = el("ul", { className: "announcer-older" });
    recent.slice(1).forEach((t) => older.append(el("li", { textContent: t })));
    announcerEl.append(older);
  }

  function renderLog(c) {
    logEl.innerHTML = "";
    if (!c.v || !c.v.log) return;
    for (let i = c.v.log.length - 1; i >= 0; i--) {
      const l = c.v.log[i];
      logEl.append(el("li", { textContent: l.text, className: l.cls }));
    }
  }

  function renderPanel(c) {
    panelEl.innerHTML = "";
    joinTopEl.innerHTML = "";
    joinTopEl.hidden = true;
    if (mode === "network" && (!connected || errorText)) {
      const banner = el("p", {
        className: "net-banner",
        textContent: !connected
          ? link && link.kind === "guest"
            ? "Lost the connection to the host — reconnecting… (if the host closed the room, leave it)"
            : "Connection lost — reconnecting…"
          : errorText,
      });
      if (!connected && link && link.kind === "guest") {
        banner.append(" ", button("Leave room", "secondary small-btn", leaveRoom, { act: "leave-room" }));
      }
      panelEl.append(banner);
    }
    if (c.phase === "setup") {
      if (mode === "loading") panelEl.append(el("p", { className: "small", textContent: "Loading…" }));
      else if (mode === "network" && !net) panelEl.append(el("p", { className: "small", textContent: "Connecting to the game server…" }));
      else if (mode === "network") renderLobbyPanel(c);
      else renderSetupPanel();
    } else if (c.phase === "planning") {
      if (c.planner !== null) renderPlanningPanel(c);
      else if (mode === "local") renderHandoffPanel(c);
      else renderWaitingToPlanPanel(c);
    } else if (c.phase === "acting") {
      renderActingPanel(c);
    } else {
      renderOverPanel(c);
    }
  }

  // Local mode: play on this device, host an online room, or join one.
  function renderSetupPanel() {
    const tabs = el("div", { className: "setup-tabs" });
    for (const [tab, label] of [["device", "On this device"], ["host", "Host a room"], ["join", "Join a room"]]) {
      const b = button(
        label,
        "choice wide" + (setupTab === tab ? " selected" : ""),
        () => {
          setupTab = tab;
          peerStatus = "";
          render();
        },
        { tab },
      );
      b.setAttribute("aria-pressed", String(setupTab === tab));
      tabs.append(b);
    }
    panelEl.append(tabs);
    if (setupTab === "host") return renderHostPanel();
    if (setupTab === "join") return renderJoinPanel();
    renderDevicePanel();
  }

  function renderHostPanel() {
    const busy = Boolean(peerStatus) && !peerStatus.startsWith("Couldn't") && !peerStatus.startsWith("This browser");
    const b = button("Create a room", "primary", hostRoom, { act: "host" });
    b.disabled = busy;
    panelEl.append(
      el("p", {
        className: "small",
        textContent:
          "Everyone plays on their own phone, over the internet or the same Wi-Fi. This device hosts: the game runs in this browser, and you get a room code for the others to join with. Keep this page open while you play.",
      }),
      b,
      el("p", { className: "peer-status", textContent: peerStatus }),
      el("p", {
        className: "small",
        textContent: "Rooms use the free PeerJS service to connect the devices; the game itself then goes directly between them.",
      }),
    );
  }

  function renderJoinPanel() {
    const input = el("input", {
      type: "text",
      className: "code-input",
      value: joinCode,
      placeholder: "Room code",
      maxLength: 5,
      autocomplete: "off",
      autocapitalize: "characters",
      spellcheck: false,
    });
    input.setAttribute("aria-label", "Room code");
    input.addEventListener("input", () => {
      joinCode = input.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
      input.value = joinCode;
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") joinRoom(joinCode);
    });
    const go = button("Join", "primary", () => joinRoom(joinCode), { act: "join" });
    panelEl.append(
      el("p", { className: "small", textContent: "Enter the room code shown on the host's screen." }),
      el("div", { className: "act-buttons" }, [input, go]),
      el("p", { className: "peer-status", textContent: peerStatus }),
    );
  }

  // Local mode: each colour is a person or a bot.
  function renderDevicePanel() {
    const rows = el("div", { className: "setup" });
    NAMES.forEach((name, id) => {
      const row = el("div", { className: "setup-row" }, [tagEl(id, name, seats[id] === "bot" || !useAvatars ? null : avatars[id])]);
      for (const [value, label] of [["human", "Person"], ["bot", "Bot 🤖"]]) {
        const b = button(
          label,
          "choice wide" + (seats[id] === value ? " selected" : ""),
          () => {
            seats[id] = value;
            saveSeats();
            render();
          },
          { seat: `${id}-${value}` },
        );
        b.setAttribute("aria-pressed", String(seats[id] === value));
        row.append(b);
      }
      if (seats[id] === "human") {
        row.append(
          nameInput(id, names[id], (n) => {
            names[id] = n;
            saveNames();
          }),
        );
        row.append(
          autoBotsButton(id, autoBots[id], (on) => {
            autoBots[id] = on;
            saveAutoBots();
            render();
          }),
        );
      }
      rows.append(row);
      if (!useAvatars) return;
      if (seats[id] === "bot") {
        rows.append(el("p", { className: "small bot-note", textContent: "🤖 This bot gets a robot avatar at random." }));
      } else {
        const taken = avatars.filter((a, i) => i !== id && seats[i] !== "bot");
        rows.append(
          avatarPicker(id, avatars[id], taken, (a) => {
            avatars[id] = a;
            saveSeats();
            render();
          }),
        );
      }
    });

    const allBots = seats.every((x) => x === "bot");
    panelEl.append(
      el("p", {
        className: "small",
        textContent:
          (useAvatars
            ? "Set each colour to a person or a bot, and pick each person's avatar. The starting corners and the referee are drawn at random when the game starts."
            : "Set each colour to a person or a bot. The starting corners are drawn at random when the game starts.") +
          " Bots plan instantly; when a bot is to act or wait, press its button to let it choose.",
      }),
      avatarsSwitch(useAvatars, (on) => {
        useAvatars = on;
        saveUseAvatars();
        render();
      }),
      rows,
      button(allBots ? "Start game (watch the bots)" : "Start game", "primary", () => act({ type: "start" })),
    );
  }

  // Network mode: each device picks the colour(s) it plays; other colours can be bots.
  function renderLobbyPanel() {
    const rows = el("div", { className: "setup" });
    net.lobby.seats.forEach((s, id) => {
      const row = el("div", { className: "setup-row" }, [tagEl(id, NAMES[id], s.type === "bot" || !net.lobby.useAvatars ? null : s.avatar)]);
      // Only the host decides which colours are bots.
      const isHost = net.you.host;
      if (s.type === "bot") {
        row.append(el("span", { className: "seat-status", textContent: "Bot 🤖" }));
        if (isHost) {
          row.append(button("Play it", "choice wide", () => act({ type: "claim", seat: id }), { seat: `${id}-claim` }));
          row.append(button("Make open", "choice wide", () => act({ type: "setType", seat: id, value: "open" }), { seat: `${id}-open` }));
        }
      } else if (s.owner === "you") {
        row.append(el("span", { className: "seat-status you", textContent: "You ✓" }));
        row.append(button("Leave", "choice wide", () => act({ type: "release", seat: id }), { seat: `${id}-release` }));
      } else if (s.owner === "other") {
        row.append(el("span", { className: "seat-status", textContent: s.online ? "Taken" : "Taken (offline)" }));
        if (!s.online) row.append(button("Take over", "choice wide", () => act({ type: "claim", seat: id }), { seat: `${id}-claim` }));
      } else {
        row.append(el("span", { className: "seat-status", textContent: "Open" }));
        row.append(button("Play it", "choice wide", () => act({ type: "claim", seat: id }), { seat: `${id}-claim` }));
        if (isHost) row.append(button("Make bot", "choice wide", () => act({ type: "setType", seat: id, value: "bot" }), { seat: `${id}-bot` }));
      }
      // Each player types a short name for their own colour.
      if (s.owner === "you") {
        row.append(
          nameInput(id, s.name, (n, done) => {
            if (done && n !== s.name) act({ type: "name", seat: id, name: n });
          }),
        );
      } else if (s.name && s.type !== "bot") {
        row.append(el("span", { className: "seat-name", textContent: s.name }));
      }
      // Each player chooses whether bots wait for their press.
      if (s.type !== "bot") {
        const mine = s.owner === "you" || (!s.owner && mayVote());
        row.append(autoBotsButton(id, s.autoBots, mine ? (on) => act({ type: "autoBots", seat: id, value: on }) : null));
      }
      rows.append(row);
      if (!net.lobby.useAvatars) return;
      // People pick their own avatar; a colour nobody has taken yet can be set by any player.
      if (s.type !== "bot") {
        const mayPick = s.owner === "you" || (!s.owner && mayVote());
        if (mayPick) {
          const taken = net.lobby.seats.filter((o, i) => i !== id && o.type !== "bot").map((o) => o.avatar);
          rows.append(avatarPicker(id, s.avatar, taken, (a) => act({ type: "avatar", seat: id, avatar: a })));
        }
      } else {
        rows.append(el("p", { className: "small bot-note", textContent: "🤖 Gets a robot avatar at random." }));
      }
    });

    const ready = net.lobby.seats.every((s) => s.type === "bot" || s.owner);
    const start = pressButton("Start game", "start");
    if (!ready) start.disabled = true;
    const watching = net.you.spectator
      ? el("p", {
          className: "small",
          textContent: "You're watching: you'll see the game but no one's hidden plans. Pick a colour above to play instead.",
        })
      : el("span");
    const hostSeats = net.host.seats.map((i) => seatName(i)).join(" & ");
    const hostNote = el("p", {
      className: "small host-note",
      textContent: net.you.host
        ? "You're the host: you decide which colours are bots, and whether avatars are used."
        : `The host${hostSeats ? ` (${hostSeats})` : ""} decides which colours are bots, and whether avatars are used.`,
    });
    const spectators = net.lobby.spectators
      ? el("p", { className: "small", textContent: `Watching: ${net.lobby.spectators} device${net.lobby.spectators === 1 ? "" : "s"}.` })
      : el("span");

    // How others join (room code, link and QR code): at the top of the page, above the
    // board, so it's in view straight away.
    const info = net.lobby.join || { urls: [] };
    const joinText = el("div", { className: "join-text" }, [
      el("p", { className: "small", textContent: info.note || "" }),
      ...(info.code ? [el("p", { className: "room-code", textContent: info.code })] : []),
      ...info.urls.map((u) => el("p", { className: "join-url", textContent: u })),
    ]);
    joinTopEl.append(...info.urls.slice(0, 1).map(qrEl), joinText);
    joinTopEl.hidden = false;

    const join = el("div", { className: "join-info" });
    if (link && (link.kind === "host" || link.kind === "guest")) {
      join.append(
        button(link.kind === "host" ? "Close room" : "Leave room", "secondary", leaveRoom, { act: "leave-room" }),
        el("p", {
          className: "small",
          textContent:
            link.kind === "host"
              ? "The game runs in this browser: keep this page open (and the screen on) until you've finished playing."
              : "",
        }),
      );
    }

    panelEl.append(
      el("p", {
        className: "small",
        textContent:
          `Pick the colour you'll play on this device${net.lobby.useAvatars ? ", and your avatar" : ""}. Every colour needs a player or a bot before the game can start. The starting corners${net.lobby.useAvatars ? " and the referee" : ""} are drawn at random.`,
      }),
      hostNote,
      avatarsSwitch(net.lobby.useAvatars, net.you.host ? (on) => act({ type: "useAvatars", value: on }) : null),
      rows,
      start,
      ready ? pressesEl() : el("p", { className: "small", textContent: "Waiting for every open colour to be picked…" }),
      watching,
      spectators,
      join,
    );
  }

  // A QR code for a join link, so other phones can scan it from this screen.
  function qrEl(url) {
    const box = el("div", { className: "qr" });
    if (typeof window.qrcode !== "function") return box;
    try {
      const qr = window.qrcode(0, "M"); // size picked automatically, medium error correction
      qr.addData(url);
      qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
      box.setAttribute("role", "img");
      box.setAttribute("aria-label", `QR code for ${url}`);
      box.title = "Scan with a phone camera to join";
    } catch (e) {
      // Too long for a QR code: the link above still works.
    }
    return box;
  }

  // The priority tokens each other player had left when this round's planning began.
  // This is public: everyone can work it out from the priorities revealed so far.
  function othersTokensEl(v, me) {
    const box = el("div", { className: "others-tokens" }, [
      el("p", { className: "small", textContent: "Other players' tokens at the start of planning:" }),
    ]);
    for (const p of v.players) {
      if (!p.alive || p.id === me.id) continue;
      const left = v.publicTokens[p.id];
      const row = el("div", { className: "tokens-row" }, [tagEl(p.id, displayName(v, p.id), v.avatars[p.id])]);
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

  function renderPlanningPanel(c) {
    const { v } = c;
    const me = v.players[c.planner];

    const cmds = el("div", { className: "choice-row" }, [el("span", { className: "choice-label", textContent: "Command" })]);
    for (const [name, cm] of Object.entries(COMMANDS)) {
      cmds.append(
        button(`${cm.symbol} ${cm.label}`, "choice wide" + (draft.command === name ? " selected" : ""), () => chooseCommand(name), {
          command: name,
        }),
      );
    }

    const prios = el("div", { className: "choice-row" }, [el("span", { className: "choice-label", textContent: "Priority" })]);
    PRIORITIES.forEach((n) => {
      const b = button(String(n), "choice" + (draft.priority === n ? " selected" : ""), () => choosePriority(n), { priority: n });
      b.disabled = !me.tokens.includes(n);
      if (b.disabled) {
        b.title = n === me.lostToken ? "Lost for your first cycle (from your starting track position)" : "Already used — comes back once all are used";
        if (n === me.lostToken) b.classList.add("lost");
      }
      prios.append(b);
    });

    const info = [`Facing ${ARROWS[me.facing]} ${me.facing}.`];
    if (me.lostToken) info.push(`No token ${me.lostToken} this first cycle.`);
    if (draft.command && draft.command !== "stay") {
      const t = E.resolveCommand(me, draft.command);
      if (!E.inBounds(t.row, t.col)) info.push("⚠ From here this walks off the board!");
    }
    if (v.round === 1) info.push("Round 1: the player last in priority order does not move.");

    const lock = button("Lock in plan", "primary", lockIn);
    lock.disabled = draft.command === null || draft.priority === null;

    panelEl.append(
      cmds,
      prios,
      el("p", { className: "info", textContent: info.join(" ") }),
      othersTokensEl(v, me),
      el("p", {
        className: "small",
        textContent:
          "Keys: ↑ forward, ← left, → right, ↓/S stay, 1–4 priority, Enter to lock in." +
          (mode === "local" ? " Others: look away!" : ""),
      }),
      lock,
    );
  }

  // Local mode: after a plan is locked in, hide it and pass the device on.
  function renderHandoffPanel(c) {
    const next = c.v.waitingToPlan.find((id) => !isBotSeat(c.v, id));
    const last = next === undefined;
    panelEl.append(
      el("p", { className: "handoff", textContent: `${seatName(handoffFrom, c.v)}'s plan is locked in and hidden.` }),
      el("p", { textContent: last ? "All plans are locked in." : `Pass the device to ${seatName(next, c.v)}.` }),
    );
    const b = button(last ? "Reveal plans & act" : `I'm ${seatName(next, c.v)} — start planning`, "primary", () => act({ type: "continue" }));
    panelEl.append(b);
    b.focus({ preventScroll: true });
  }

  // Network mode: this device has planned (or has nobody to plan for) and waits for the rest.
  function renderWaitingToPlanPanel(c) {
    const { v } = c;
    const list = el("ul", { className: "plan-status" });
    for (const p of v.players) {
      if (!p.alive) continue;
      const li = el("li", {
        className: `p-text${p.id + 1}`,
        textContent: `${displayName(v, p.id)}: ${p.planned ? "plan locked in ✓" : "still planning…"}`,
      });
      if (!p.planned && canTakeOver(p.id)) {
        li.append(" ", button(`Take over ${NAMES[p.id]}`, "secondary small-btn", () => act({ type: "claim", seat: p.id }), { takeover: p.id }));
      }
      list.append(li);
    }
    const own = v.players.filter((p) => c.mine.has(p.id) && p.plan);
    panelEl.append(
      el("p", { className: "handoff", textContent: "Waiting for the other players to plan." }),
      list,
      ...own.map((p) =>
        el("p", { className: "small", textContent: `Your plan for ${p.name}: ${commandText(p.plan.command)}, priority ${p.plan.priority}.` }),
      ),
    );
  }

  function renderActingPanel(c) {
    const { v } = c;
    const current = v.queue.find((q) => q.id === v.offered);
    const list = el("ol", { className: "queue" });
    v.queue.forEach((q) => {
      let text = `${displayName(v, q.id)} — priority ${q.priority}: ${commandText(q.command)}`;
      if (q.done) text += ` (${q.outcome})`;
      else if (q.waiting) text += " (waiting)";
      const li = el("li", { className: `p-text${q.id + 1}` + (q.done ? " done" : "") + (q === current ? " current" : "") });
      if (v.avatars[q.id]) li.append(avatarEl(v.avatars[q.id], "mini-avatar"));
      li.append(text);
      list.append(li);
    });

    const rules = el("p", {
      className: "small",
      textContent:
        "Going round in priority order (ties: leftmost on the track), each player acts now or waits. If you wait, everyone else still to act chooses before you choose again. The player last in priority order among those still to act must act.",
    });

    // A bot's turn: one button lets the bot choose to act or wait (in network mode, once
    // every player has pressed it).
    if (isBotSeat(v, current.id)) {
      const parts = [rules, list];
      const autoHere = mode === "network" && net.you.auto;
      if (mayVote() && !autoHere) parts.push(el("div", { className: "act-buttons" }, [pressButton(`▶ Let ${displayName(v, current.id)} make its move`, "bot")]));
      if (autoHere) parts.push(el("p", { className: "handoff", textContent: "⚡ You let bots move automatically. Waiting for the other players to press…" }));
      if (mode === "network") parts.push(pressesEl());
      parts.push(
        el("p", {
          className: "small",
          textContent: v.mustAct ? "The bot is last still to act, so it will act." : "The bot will choose to act now or wait.",
        }),
      );
      const pressed = mode === "network" && net.votes && net.votes.youPressed;
      if (mayVote() && !pressed && !autoHere) parts[parts.length - 1].textContent += " Key: Enter.";
      panelEl.append(...parts);
      return;
    }

    // Someone on another device is choosing.
    if (!c.mine.has(current.id)) {
      const parts = [rules, list, el("p", { className: "handoff", textContent: `Waiting for ${seatName(current.id, v)} to act or wait…` })];
      if (canTakeOver(current.id)) {
        parts.push(
          el("div", { className: "act-buttons" }, [
            button(`Take over ${NAMES[current.id]} on this device`, "secondary", () => act({ type: "claim", seat: current.id }), {
              takeover: current.id,
            }),
          ]),
        );
      }
      panelEl.append(...parts);
      return;
    }

    const me = v.players[current.id];
    const staying = current.command === "stay";
    const actB = button(
      staying ? `keep facing ${ARROWS[me.facing]} ${me.facing}` : `Act now: ${commandText(current.command)}`,
      "primary",
      () => act({ type: "act", seat: current.id }),
      { act: "now" },
    );

    // Acting on "stay", the pawn may also turn to face another way: the keep-facing
    // button and the three turn buttons are the same size, in a 2×2 grid.
    let turnRow = null;
    if (staying) {
      turnRow = el("div", { className: "stay-options" }, [actB]);
      for (const f of FACINGS) {
        if (f === me.facing) continue;
        turnRow.append(button(`turn to face ${ARROWS[f]} ${f}`, "secondary", () => act({ type: "act", seat: current.id, facing: f }), { face: f }));
      }
    }
    const waitB = button("Wait", "secondary", () => act({ type: "wait", seat: current.id }), { act: "wait" });
    waitB.disabled = v.mustAct;
    if (waitB.disabled) waitB.title = "Last player still to act — must act now";

    panelEl.append(
      rules,
      list,
      ...(turnRow
        ? [el("p", { className: "handoff", textContent: "Act now: stay and…" }), turnRow, el("div", { className: "act-buttons" }, [waitB])]
        : [el("div", { className: "act-buttons" }, [actB, waitB])]),
      el("p", {
        className: "small",
        textContent: staying ? "Keys: Enter act now (keep facing), arrow keys stay and face that way, W wait." : "Keys: Enter act now, W wait.",
      }),
    );
  }

  function renderOverPanel(c) {
    const { v } = c;
    panelEl.append(el("p", { className: "handoff", textContent: `${displayName(v, v.winner)} wins — ${v.endReason}.` }));
    if (!mayManage()) {
      panelEl.append(el("p", { className: "small", textContent: "The players can start another game." }));
      return;
    }
    panelEl.append(
      el("div", { className: "act-buttons" }, [
        button("Play again", "primary", () => act({ type: "restart" }), { act: "restart" }),
        button(mode === "network" ? "Back to lobby" : "Change players", "secondary", () => act({ type: "lobby" }), { act: "lobby" }),
      ]),
    );
  }

  // ---------- input ----------

  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const c = context();
    if (c.phase === "acting") {
      const id = c.v.offered;
      if (isBotSeat(c.v, id)) {
        const pressed = mode === "network" && net.votes && net.votes.youPressed;
        if (e.key === "Enter" && e.target.tagName !== "BUTTON" && mayVote() && !pressed) act({ type: "bot" });
        return;
      }
      if (!c.mine.has(id)) return;
      const q = c.v.queue.find((x) => x.id === id);
      const arrowFacing = { ArrowUp: "up", ArrowRight: "right", ArrowDown: "down", ArrowLeft: "left" }[e.key];
      if (arrowFacing && q.command === "stay") {
        e.preventDefault();
        act({ type: "act", seat: id, facing: arrowFacing });
      } else if (e.key === "Enter" && e.target.tagName !== "BUTTON") act({ type: "act", seat: id });
      else if ((e.key === "w" || e.key === "W") && !c.v.mustAct) act({ type: "wait", seat: id });
      return;
    }
    if (c.phase !== "planning" || c.planner === null) return;
    const cmd = Object.entries(COMMANDS).find(([, cm]) => cm.key.includes(e.key));
    if (cmd) {
      e.preventDefault();
      chooseCommand(cmd[0]);
    } else if (["1", "2", "3", "4"].includes(e.key)) {
      choosePriority(Number(e.key));
    } else if (e.key === "Enter" && e.target.tagName !== "BUTTON") {
      lockIn();
    }
  });

  resetBtn.addEventListener("click", () => {
    if (mode === "network" && !confirm("Restart the game for everyone?")) return;
    act({ type: "restart" });
  });
  newGameBtn.addEventListener("click", () => {
    if (mode === "network" && !confirm("End this game and go back to the lobby for everyone?")) return;
    act({ type: "lobby" });
  });

  // ---------- start-up ----------

  function newClientId() {
    const bytes = new Uint8Array(12);
    (window.crypto || {}).getRandomValues ? crypto.getRandomValues(bytes) : bytes.forEach((_, i) => (bytes[i] = Math.random() * 256));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  // Each browser tab is one client; reloading the tab keeps its colours.
  function loadClientId() {
    try {
      let id = sessionStorage.getItem(CLIENT_KEY);
      if (!id) {
        id = newClientId();
        sessionStorage.setItem(CLIENT_KEY, id);
      }
      return id;
    } catch (e) {
      return newClientId();
    }
  }

  function startNetwork() {
    mode = "network";
    clientId = loadClientId();
    link = { kind: "server", send: serverSend, leave() {} };
    const events = new EventSource(`api/events?client=${encodeURIComponent(clientId)}`);
    events.onopen = () => {
      connected = true;
      render();
    };
    events.onmessage = (e) => {
      connected = true;
      net = JSON.parse(e.data);
      render();
    };
    events.onerror = () => {
      connected = false;
      render();
    };
  }

  // ---------- online rooms (PeerJS) ----------
  //
  // The host's browser runs the room (room.js, the same code as server.js). Guests connect
  // to it through PeerJS: the PeerJS service only introduces the devices, then messages go
  // directly between them. The host sends each device only what that device may see.

  const PEER_PREFIX = "sumo-game-room-";
  const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I to mix up

  let peerLib = null;
  function loadPeerLib() {
    if (window.Peer) return Promise.resolve();
    if (!peerLib) {
      peerLib = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "vendor/peerjs.min.js";
        s.onload = () => resolve();
        s.onerror = () => {
          peerLib = null;
          reject(new Error("load"));
        };
        document.head.append(s);
      });
    }
    return peerLib;
  }

  // Normally the free PeerJS service. For testing or a self-hosted PeerServer, the page
  // address can say otherwise: ?peerHost=…&peerPort=…&peerPath=…&peerSecure=0
  function peerOptions() {
    const q = new URLSearchParams(location.search);
    const o = { debug: 0 };
    if (q.get("peerHost")) o.host = q.get("peerHost");
    if (q.get("peerPort")) o.port = Number(q.get("peerPort"));
    if (q.get("peerPath")) o.path = q.get("peerPath");
    if (q.get("peerSecure")) o.secure = q.get("peerSecure") !== "0";
    return o;
  }

  function newRoomCode() {
    const bytes = new Uint8Array(5);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => CODE_LETTERS[b % CODE_LETTERS.length]).join("");
  }

  // A link that opens this page and joins the room (keeping any PeerServer settings).
  function roomLink(code) {
    const q = new URLSearchParams(location.search);
    q.delete("room");
    q.set("room", code);
    return `${location.origin}${location.pathname}?${q.toString()}`;
  }

  function peerErrorText(err) {
    const type = err && err.type;
    if (type === "browser-incompatible") return "This browser can't make direct connections (WebRTC).";
    if (["network", "server-error", "socket-error", "socket-closed"].includes(type)) {
      return "Couldn't reach the PeerJS service, which connects the devices. Check this device's internet connection.";
    }
    return `Couldn't connect (${type || "unknown problem"}).`;
  }

  function warnBeforeLeaving(e) {
    e.preventDefault();
    e.returnValue = "";
  }

  async function hostRoom() {
    peerStatus = "Creating a room…";
    render();
    try {
      await loadPeerLib();
    } catch (e) {
      peerStatus = "Couldn't load the connection library.";
      render();
      return;
    }
    clientId = loadClientId();
    const attempt = () => {
      const code = newRoomCode();
      const peer = new Peer(PEER_PREFIX + code, peerOptions());
      let opened = false;
      peer.on("open", () => {
        opened = true;
        startHosting(peer, code);
      });
      peer.on("error", (err) => {
        if (!opened) {
          peer.destroy();
          if (err.type === "unavailable-id") return attempt(); // code taken: pick another
          peerStatus = peerErrorText(err);
          render();
          return;
        }
        if (["network", "server-error", "socket-error", "socket-closed"].includes(err.type)) {
          errorText = "Lost contact with the PeerJS service: devices already here keep playing, but new ones can't join until it's back.";
          render();
        }
      });
      // Lost touch with the PeerJS service (not with the players): reconnect to it.
      peer.on("disconnected", () => {
        if (!peer.destroyed) setTimeout(() => !peer.destroyed && peer.reconnect(), 2000);
      });
    };
    attempt();
  }

  function startHosting(peer, code) {
    const conns = new Map(); // connection -> device id
    const room = SumoRoom.create({
      join: () => ({ note: "Others join with this room code, or by opening:", code, urls: [roomLink(code)] }),
      host: clientId,
    });
    room.connect(clientId);

    const broadcast = () => {
      for (const [conn, id] of conns) if (conn.open) conn.send({ type: "state", state: room.messageFor(id) });
      net = room.messageFor(clientId);
      render();
    };

    peer.on("connection", (conn) => {
      conn.on("open", () => {
        const id = conn.metadata && conn.metadata.client;
        if (!SumoRoom.validClient(id) || id === clientId) return conn.close();
        conns.set(conn, id);
        room.connect(id);
        broadcast();
      });
      conn.on("data", (a) => {
        const id = conns.get(conn);
        if (!id) return;
        let error;
        try {
          error = room.handle(id, a);
        } catch (e) {
          console.error(e);
          error = "Something went wrong in the room.";
        }
        if (error && conn.open) conn.send({ type: "error", error });
        broadcast();
      });
      const gone = () => {
        const id = conns.get(conn);
        if (!id) return;
        conns.delete(conn);
        room.disconnect(id);
        broadcast();
      };
      conn.on("close", gone);
      conn.on("error", gone);
    });

    link = {
      kind: "host",
      send(a) {
        const error = room.handle(clientId, a);
        if (error) errorText = error;
        broadcast();
      },
      leave() {
        peer.destroy();
      },
    };
    mode = "network";
    connected = true;
    peerStatus = "";
    window.addEventListener("beforeunload", warnBeforeLeaving);
    broadcast();
  }

  async function joinRoom(raw) {
    const code = String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    joinCode = code;
    setupTab = "join";
    if (!/^[A-Z0-9]{5}$/.test(code)) {
      peerStatus = "Room codes are 5 letters and digits.";
      render();
      return;
    }
    peerStatus = `Joining room ${code}… (this can take a few seconds)`;
    render();
    try {
      await loadPeerLib();
    } catch (e) {
      peerStatus = "Couldn't load the connection library.";
      render();
      return;
    }
    clientId = loadClientId();
    const peer = new Peer(undefined, peerOptions());
    let conn = null;
    let joined = false;
    let leaving = false;
    let retryTimer = null;

    const giveUp = (text) => {
      leaving = true;
      peer.destroy();
      link = null;
      peerStatus = text;
      render();
    };
    const retry = () => {
      if (leaving || retryTimer) return;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        connect();
      }, 2000);
    };
    const connect = () => {
      if (leaving || peer.destroyed) return;
      conn = peer.connect(PEER_PREFIX + code, { metadata: { client: clientId }, reliable: true, serialization: "json" });
      conn.on("open", () => {
        joined = true;
        connected = true;
        errorText = "";
        render();
      });
      conn.on("data", (m) => {
        if (m && m.type === "state") {
          net = m.state;
          mode = "network";
          connected = true;
          peerStatus = "";
        } else if (m && m.type === "error") {
          errorText = m.error;
        }
        render();
      });
      conn.on("close", () => {
        connected = false;
        render();
        retry();
      });
    };

    peer.on("open", connect);
    peer.on("error", (err) => {
      if (err.type === "peer-unavailable") {
        if (!joined) return giveUp(`No room found with code ${code}. Check the code, and that the host still has the game open.`);
        connected = false;
        render();
        return retry();
      }
      if (!joined) return giveUp(peerErrorText(err));
      connected = false;
      render();
    });
    peer.on("disconnected", () => {
      if (!leaving && !peer.destroyed) setTimeout(() => !peer.destroyed && peer.reconnect(), 2000);
    });

    link = {
      kind: "guest",
      send(a) {
        if (conn && conn.open) conn.send(a);
        else {
          errorText = "Not connected to the room right now.";
          render();
        }
      },
      leave() {
        leaving = true;
        clearTimeout(retryTimer);
        peer.destroy();
      },
    };
  }

  function leaveRoom() {
    if (!link) return;
    if (link.kind === "host" && !confirm("Close the room? The game ends for everyone.")) return;
    link.leave();
    window.removeEventListener("beforeunload", warnBeforeLeaving);
    link = null;
    net = null;
    mode = "local";
    connected = false;
    errorText = "";
    peerStatus = "";
    const q = new URLSearchParams(location.search);
    if (q.has("room")) {
      q.delete("room");
      history.replaceState(null, "", `${location.pathname}${q.toString() ? `?${q}` : ""}`);
    }
    render();
  }

  // Served by server.js? Then play across devices on this Wi-Fi. Otherwise play on this
  // device, or host or join an online room (a ?room=CODE link joins straight away).
  fetch("api/info", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((info) => {
      if (info && info.sumoServer) startNetwork();
      else {
        mode = "local";
        const room = new URLSearchParams(location.search).get("room");
        if (room) joinRoom(room);
      }
      render();
    });
  render();
})();
