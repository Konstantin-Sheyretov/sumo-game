// Sumo game room: the lobby, the seats, every-player presses and spectators, around one game.
//
// Used by server.js (Wi-Fi play through a small Node.js server) and by the browser of a
// player who hosts an online room (play through PeerJS). Devices are known by a random id;
// a device that plays no colour is a spectator and only ever gets the public view.
//
//   const room = SumoRoom.create({ join: () => ({ note, code, urls }), host: id });
//   room.connect(id);                 // a device's connection opened
//   const error = room.handle(id, { type: "claim", seat: 0 });
//   send(room.messageFor(id));        // what that device may see
//   room.disconnect(id);              // a device's connection closed
(function (root) {
  "use strict";

  const Engine = typeof module !== "undefined" && module.exports ? require("./engine.js") : root.SumoEngine;

  function validClient(id) {
    return typeof id === "string" && /^[a-zA-Z0-9_-]{6,64}$/.test(id);
  }

  // options.join(): how other devices join, shown in the lobby: { note, code, urls }.
  // options.host: the device that hosts the room (an online room's creator). Without it
  // (the Wi-Fi server), the first device to connect is the host; if the host goes offline,
  // the device connected longest takes over, so the lobby never gets stuck.
  function create(options = {}) {
    const join = options.join || (() => ({ note: "", code: null, urls: [] }));
    const fixedHost = options.host || null;
    let host = fixedHost;
    const firstSeen = []; // devices in the order they first connected

    // Each colour is "open" (for a person) or "bot"; `owner` is the device playing it, and
    // `avatar` the face its player picked (bots get a robot at random when the game starts).
    // `autoBots`: that colour's player lets bots move without pressing (on unless switched off).
    // `name`: the short name its player typed ("" for none).
    const seats = Engine.NAMES.map((_, i) => ({ type: "open", owner: null, avatar: `p${i}`, autoBots: true, name: "" }));
    let game = null; // null while in the lobby
    let useAvatars = false; // the host can switch avatars on in the lobby
    const online = new Map(); // device id -> number of open connections

    // Starting the game and letting a bot move need a press from every playing device.
    // `votes` holds the devices that have pressed for the action now waiting ("start" in the
    // lobby, "bot" on a bot's turn); it is cleared whenever the game or the seats change.
    const votes = new Set();

    function isOnline(id) {
      return online.has(id);
    }

    function seatsOf(id) {
      return seats.map((s, i) => (s.owner === id ? i : -1)).filter((i) => i >= 0);
    }

    // A colour still in play: any picked colour in the lobby; in a game, only if its pawn
    // is still on the board. A player whose colours are all out becomes an observer.
    function activeSeat(i) {
      return seats[i].type !== "bot" && (!game || game.isAlive(i));
    }

    function activeSeatsOf(id) {
      return seatsOf(id).filter(activeSeat);
    }

    // Devices with a colour still in play that are connected. Offline devices are not
    // waited for, so a phone that drops out can't freeze the game (its colour can be taken over).
    function playingDevices() {
      return [...new Set(seats.map((s, i) => (activeSeat(i) ? s.owner : null)).filter((id) => id && isOnline(id)))];
    }

    function isPlayer(id) {
      return activeSeatsOf(id).length > 0;
    }

    // Spectators (devices with no colour still in play) may only press when no player is
    // connected at all, e.g. in a game of bots.
    function mayVote(id) {
      return isPlayer(id) || playingDevices().length === 0;
    }

    // Restarting or ending the game: anyone who plays a colour (even one that is out).
    function mayManage(id) {
      return seatsOf(id).length > 0 || playingDevices().length === 0;
    }

    // A device that lets bots move by itself: all its colours still in play have auto on.
    function autoDevice(id) {
      const mine = activeSeatsOf(id);
      return mine.length > 0 && mine.every((i) => seats[i].autoBots);
    }

    // The action that is waiting for presses right now, if any.
    function voteKind() {
      if (!game) return seats.every((s) => s.type === "bot" || s.owner) ? "start" : null;
      return game.offeredId !== null && game.isBot(game.offeredId) ? "bot" : null;
    }

    // Once every playing device has pressed (or, with no player connected, anyone has), the
    // waiting action happens. For a bot's move, devices on auto count as having pressed, so
    // if every player is on auto the bots just play on. Checked after every request and when
    // a device disconnects.
    function completeIfReady() {
      for (let n = 0; n < 200; n++) {
        const kind = voteKind();
        if (!kind) return;
        const needed = playingDevices();
        const ready =
          kind === "bot" && needed.length
            ? needed.every((d) => votes.has(d) || autoDevice(d))
            : votes.size > 0 && needed.every((d) => votes.has(d));
        if (!ready) return;
        votes.clear();
        if (kind === "start") {
          startGame(seats.map((s) => (s.type === "bot" ? "bot" : "human")));
          return;
        }
        game.botStep();
        autoAct();
      }
    }

    function startGame(types) {
      game = Engine.create(types, { avatars: seats.map((s) => s.avatar), useAvatars, names: seats.map((s) => s.name) });
      game.start();
      autoAct();
    }

    // People's avatars are all different. A colour that turns back into a person's seat
    // keeps its avatar unless someone else has it by now; then it gets a free one.
    function avatarTaken(avatar, except) {
      return seats.some((s, i) => i !== except && s.type !== "bot" && s.avatar === avatar);
    }

    function freeAvatar(seat) {
      if (!avatarTaken(seats[seat].avatar, seat)) return;
      for (let n = 0; n < Engine.PLAYER_AVATARS; n++) {
        if (!avatarTaken(`p${n}`, seat)) {
          seats[seat].avatar = `p${n}`;
          return;
        }
      }
    }

    // When everyone has planned, the plans are revealed and acting starts.
    function autoAct() {
      if (game && game.phase === "planning" && game.allPlanned()) game.startActing();
    }

    function validSeat(seat) {
      return Number.isInteger(seat) && seat >= 0 && seat < seats.length;
    }

    // ---------- connections ----------

    function connect(id) {
      online.set(id, (online.get(id) || 0) + 1);
      if (!firstSeen.includes(id)) firstSeen.push(id);
      if (!host || (!fixedHost && !isOnline(host))) host = id;
    }

    function disconnect(id) {
      const n = (online.get(id) || 0) - 1;
      if (n > 0) online.set(id, n);
      else online.delete(id);
      if (!fixedHost && host === id && !isOnline(id)) host = firstSeen.find((d) => isOnline(d)) || null;
      completeIfReady();
    }

    // Only the host decides which colours are bots.
    function isHost(id) {
      return id === host;
    }

    // ---------- requests ----------

    // Carries out one device's request. Returns an error message, or null if it worked.
    function handle(id, a) {
      if (!a || typeof a !== "object") return "Bad request.";
      const owns = (seat) => validSeat(seat) && seats[seat].owner === id;
      const before = voteKind();
      const error = doAction(id, a, owns);
      // Any change other than a press clears the presses, so everyone confirms what they see.
      if (!error && a.type !== "start" && a.type !== "bot" && a.type !== "unpress") votes.clear();
      if (voteKind() !== before) votes.clear();
      // A person's move may hand the turn to a bot that everyone lets play on its own.
      if (!error && game) completeIfReady();
      return error;
    }

    function doAction(id, a, owns) {
      switch (a.type) {
        case "claim": {
          if (!validSeat(a.seat)) return "No such colour.";
          const s = seats[a.seat];
          if (s.type === "bot") {
            if (game) return "That colour is a bot in this game.";
            if (!isHost(id)) return "Only the host decides which colours are bots.";
            if (s.owner && s.owner !== id && isOnline(s.owner)) return "Someone else is playing that colour.";
            s.type = "open";
            freeAvatar(a.seat);
          }
          if (s.owner && s.owner !== id && isOnline(s.owner)) return "Someone else is playing that colour.";
          if (s.owner !== id && !game) s.name = ""; // a new player types their own name
          s.owner = id;
          return null;
        }
        case "release":
          if (!owns(a.seat)) return "That isn't your colour.";
          seats[a.seat].owner = null;
          if (!game) seats[a.seat].name = "";
          return null;
        case "setType": {
          if (game) return "Colours can only be changed in the lobby.";
          if (!validSeat(a.seat)) return "No such colour.";
          if (!isHost(id)) return "Only the host decides which colours are bots.";
          const s = seats[a.seat];
          if (a.value === "bot") {
            if (s.owner && s.owner !== id && isOnline(s.owner)) return "Someone is playing that colour.";
            s.type = "bot";
            s.owner = null;
          } else {
            s.type = "open";
            freeAvatar(a.seat);
          }
          return null;
        }
        case "useAvatars":
          if (game) return "Avatars can only be switched in the lobby.";
          if (!isHost(id)) return "Only the host decides whether avatars are used.";
          useAvatars = Boolean(a.value);
          return null;
        case "avatar": {
          if (game) return "Avatars can only be changed in the lobby.";
          if (!useAvatars) return "Avatars are switched off for this game.";
          if (!validSeat(a.seat)) return "No such colour.";
          const s = seats[a.seat];
          if (s.type === "bot") return "Bots get a robot avatar at random.";
          if (s.owner ? s.owner !== id : !mayVote(id)) return "You can only pick the avatar for your own colour.";
          if (!Engine.validPlayerAvatar(a.avatar)) return "No such avatar.";
          if (avatarTaken(a.avatar, a.seat)) return "Someone else has that avatar.";
          s.avatar = a.avatar;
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
        case "name":
          if (game) return "Names can only be changed before the game starts.";
          if (!owns(a.seat)) return "You can only name your own colour.";
          seats[a.seat].name = Engine.cleanName(a.name);
          return null;
        case "autoBots": {
          if (game) return "This can only be changed before the game starts.";
          if (!validSeat(a.seat)) return "No such colour.";
          const s = seats[a.seat];
          if (s.owner ? s.owner !== id : !mayVote(id)) return "You can only change this for your own colour.";
          s.autoBots = Boolean(a.value);
          return null;
        }
        case "restart":
          if (!game) return "No game is running.";
          if (!mayManage(id)) return "Only players can restart the game.";
          startGame(game.seats);
          return null;
        case "lobby":
          if (!mayManage(id)) return "Only players can end the game.";
          game = null;
          return null;
        default:
          return "Unknown request.";
      }
    }

    // ---------- what each device sees ----------

    // Its colours, the lobby, the presses so far, and its view of the game. A spectator's
    // view (no colours) shows only public information.
    function messageFor(id) {
      const kind = voteKind();
      return {
        you: {
          seats: seatsOf(id),
          spectator: !isPlayer(id),
          out: Boolean(game) && seatsOf(id).length > 0 && !isPlayer(id),
          mayVote: mayVote(id),
          mayManage: mayManage(id),
          auto: autoDevice(id),
          host: isHost(id),
        },
        host: { seats: host ? seatsOf(host) : [], online: Boolean(host && isOnline(host)) },
        lobby: {
          seats: seats.map((s) => ({
            type: s.type,
            avatar: s.avatar,
            autoBots: s.autoBots,
            name: s.type === "bot" ? "" : s.name,
            owner: s.owner === null ? null : s.owner === id ? "you" : "other",
            online: s.owner ? isOnline(s.owner) : false,
          })),
          spectators: [...online.keys()].filter((c) => !isPlayer(c)).length,
          useAvatars,
          join: join(),
        },
        votes: kind
          ? {
              kind,
              youPressed: votes.has(id),
              devices: playingDevices().map((d) => ({
                seats: activeSeatsOf(d),
                you: d === id,
                pressed: votes.has(d) || (kind === "bot" && autoDevice(d)),
                auto: kind === "bot" && autoDevice(d),
              })),
            }
          : null,
        game: game ? game.view(seatsOf(id)) : null,
      };
    }

    return { connect, disconnect, handle, messageFor, clients: () => [...online.keys()] };
  }

  const api = { create, validClient };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SumoRoom = api;
})(typeof window !== "undefined" ? window : globalThis);
