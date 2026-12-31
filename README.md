# Sumo Game

A browser sumo game for 4 players on a 4×4 grid, played on one shared screen.

## Rules

At setup, each person can type a **short name** (up to 7 characters) for their colour;
on one device it's remembered, in multi-device play each player names their own colour
in the lobby. If a name is typed, it's written on the pawn instead of the number (with
avatars, on a label under the face), and the game uses it instead of the colour's name,
for example "Kostya, plan your action", and "Kostya (Red)" in the history. The announcer
keeps calling players by their colour or goofy avatar name.

Avatars are **off by default** (plain numbered pawns and a plain referee). The game's
host can switch them on: on one device in the setup screen, in multi-device play in the
lobby (only the host). With avatars on, each person picks an avatar (8 goofy faces,
female and male); each bot
gets one of 4 robot avatars at random (one is female), never the same as another bot's. When the game
starts, each colour is dealt a random corner, and one of 3 referees is picked at random.

Every pawn faces a direction, shown by its pointer. Each pawn starts facing the next
corner clockwise.

Each round has two phases.

**Planning.** One by one, each player secretly picks a command and a priority:

- the command is one of:
  - **forward:** move one square ahead;
  - **left** or **right:** turn 90° that way, then move one square;
  - **stay:** when you act on it, you may also turn your pawn to face any direction;
- the priority is a number from 1 to 4. Each number can be used once. After a player
  has used all of them, they get all four back.
- In the first cycle each player is missing one token, set by their random starting
  track position: the leftmost player loses 1 (the highest priority), the next loses
  2, then 3, then 4. So the first cycle is 3 rounds long.

While planning, you can see which priority tokens each other player had left when the
round's planning began (that's public: it follows from the priorities already revealed).
After locking in, the plan is hidden and the device is passed to the next player.

**Acting.** All plans are revealed. Players are taken in priority order (1 first;
ties go to whoever is further left on the **track**, which starts in a random order;
the order is fixed when the plans are revealed).

- Going round in priority order, each player still to act chooses to **act now** or
  **wait**, then the choice passes to the next player still to act. After the last
  one, it wraps back to the top.
- So if you wait, everyone else still to act chooses before you choose again.
- The player last in priority order among those still to act must act.
- In round 1 only, the player last in priority order does not move.
- If a pawn is pushed in the opposite direction to its planned move before it acts,
  its move is cancelled.
- Moving into a pawn pushes it, and any pawns lined up behind it, one square.
- A pawn that is pushed off the edge, or walks off it, is out.
- In a pushed line, each pawn that directly pushes the next piece moves on the
  track: one place left for pushing a pawn, one place right for pushing the referee.

**Referee.** A neutral piece that starts on the centre point between the 4 central
squares. The first pawn to enter a central square sends it to the diagonally opposite
central square (no track change). After that it is a normal piece that never acts on
its own and only moves when pushed. A pawn that pushes the referee off the board is
out, and the referee leaves the game.

**End.** The game ends after every player has used up their priority tokens 5 times
(19 rounds). The player furthest left on the track wins. If only one pawn is left
earlier, that pawn wins.

## Bots

Click **New game** to choose, for each colour, whether a person or a bot plays it (the
choice is remembered in the browser). Any mix works, including four bots to watch.
When it's a bot's turn to act or wait, the game pauses on a **Let … make its move**
button (or Enter); the bot chooses only when it's pressed. Bots plan instantly, since
plans are hidden anyway.

The bot (`bot.js`) works in two steps:

- **Planning:** it tries every plan it can make (command × token) against 40 sampled
  guesses of the other players' plans, solves the acting phase for each, and keeps the
  plan with the best average result. It only uses public information: positions, the
  track, and the tokens everyone has left at the start of the round.
- **Acting:** once plans are revealed, it searches every act/wait order and picks the
  choice that is best for itself, assuming every other player does the same. When it
  acts on a stay plan, it turns to whichever facing scores best.

Positions are scored by track place (worth more as the game nears its end), how many
opponents could push the pawn off next round, how many it could push off, how close
it is to the edge, and how many of its moves would keep it on the board.

To test the bot without a browser, run `node tools/selfplay.js [games] [seats]`, where
`seats` is 4 letters, `b` for the bot and `r` for a random player (default `brrr`).
Against three random players the bot wins about 85–90% of games.

## Controls

Click a highlighted square (or your own pawn to stay), or use the keys: **↑**
forward, **←** left, **→** right, **↓** or **S** stay. Pick a priority with the
buttons or keys **1–4**, then **Lock in plan** (or press Enter).

To play locally, open `index.html` in a browser; there's no build step.

## Playing on several devices

There are two ways to give each player their own phone. Both play the same way (see
"How it plays" below).

### Online room (nothing to install)

On the game's page, choose **Host a room** and **Create a room**. You get a 5-letter
room code and a link; the others choose **Join a room** and enter the code, or just open
the link. Devices can be on the same Wi-Fi or anywhere on the internet.

- The game runs in the host's browser, so the host must keep the page open (and the
  screen on) until the game is over. Closing it ends the game for everyone.
- The free [PeerJS](https://peerjs.com) service introduces the devices to each other;
  after that, the game goes directly between them (or through PeerJS's free relay on
  networks that block direct connections). All devices need internet access.
- The host's browser holds everyone's plans, so a host who knows their way around the
  browser's developer tools could peek. Fine between friends.
- The lobby shows each join link as a QR code too, so phones can join by scanning it.
- PeerJS 1.5.5 is included in `vendor/` (MIT licence), and so is the QR code generator
  (`qrcode-generator` 1.4.4, MIT licence). To use your own PeerServer
  instead of the free one, add `?peerHost=…&peerPort=…&peerPath=…&peerSecure=0` to the
  page address.

### Wi-Fi server (no internet needed)

Run the small game server on one device on the network:

```bash
node server.js
```

It needs only [Node.js](https://nodejs.org) 16 or newer (no packages to install). It
prints an address such as `http://192.168.1.23:8080/`. Open that address in the browser
on every device, including the one running the server if someone plays on it. To use
another port: `PORT=9000 node server.js`.

### How it plays

- **Lobby:** each device taps **Play it** next to its colour. Only the **host** decides
  which colours are bots: in an online room that's the device that created it; with the
  Wi-Fi server it's the first device to open the game (if it goes offline, the device
  connected longest takes over). The lobby shows who the host is. Once every colour has a player or a bot, the game starts when **every
  player's device** has pressed **Start game** (you can take a press back).
- **Planning:** everyone plans at the same time on their own device; other players'
  plans stay hidden until all plans are locked in.
- **Acting:** only the player whose turn it is gets the Act / Wait buttons. A bot moves
  once every player's device has pressed its **Let … make its move** button.
- **Spectators:** a device that doesn't pick a colour just watches. It sees only public
  information (during planning: who has locked in, but not their plans or tokens) and
  can't start, restart or move bots. It can pick an open colour to join as a player.
- **The announcer:** spectators (and anyone watching a game of only bots on one device)
  get bombastic live commentary on the action. Players don't see it. It's made from the
  public game history only, so it gives nothing away. Tap **🔊 Sound on** in the
  announcer's panel for taiko-drum music, sound effects (a gong for knockouts, a fanfare
  for the win) and the announcer reading the commentary aloud; voice and music can be
  switched off separately. It's all made in the browser (`sound.js`): the music and
  effects with Web Audio, the voice with the browser's built-in speech, which sounds
  different on different devices.
- Devices that are offline aren't waited for, so one dead phone can't freeze the game.
- **Dropped devices:** reloading the page keeps your colour. If a device drops out for
  good, another device can **Take over** its colour.
- One device can play more than one colour.

With the Wi-Fi server, the game lives on the server, so stopping it (Ctrl+C) ends the
game.

#### Running the server on an Android phone

1. Install **Termux** from [F-Droid](https://f-droid.org/packages/com.termux/) or its
   GitHub releases (the Play Store version is outdated).
2. In Termux, install Node.js and git, and get the game:
   ```bash
   pkg install nodejs git
   ```
   ```bash
   git clone https://github.com/Konstantin-Sheyretov/sumo-game.git
   ```
3. Start it:
   ```bash
   cd sumo-game && node server.js
   ```
4. Keep the phone awake while you play: pull down Termux's notification and tap
   **Acquire wakelock**, or keep the screen on. Android may otherwise pause the server.

**No Wi-Fi?** Turn on the hosting phone's **hotspot** and have the others join it. The
server and the game files are all on that phone, so no internet connection is needed.

iPhones can join a game in the browser like any other device, but can't run the server.

## Hosting on GitHub Pages

The game is plain files with no build step: `engine.js` holds the rules and game state,
`game.js` draws the page, `avatars.js` draws the avatars, `bot.js` is the computer
player, `room.js` runs a
multi-device room (lobby, presses, spectators), and `server.js` is the optional Wi-Fi
server.

The site is served by GitHub Pages straight from the `main` branch (Settings → Pages →
Deploy from a branch), at https://konstantin-sheyretov.github.io/sumo-game/.
