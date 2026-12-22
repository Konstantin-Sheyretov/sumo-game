# Sumo Game

A browser sumo game for 4 players on a 4×4 grid, played on one shared screen.

## Rules

Every pawn faces a direction, shown by its pointer. Each pawn starts facing the next
pawn clockwise.

Each round has two phases.

**Planning.** One by one, each player secretly picks a command and a priority:

- the command is one of:
  - **forward:** move one square ahead;
  - **left** or **right:** turn 90° that way, then move one square;
  - **stay:** when you act on it, you may also turn your pawn to face any direction;
- the priority is a number from 1 to 4. Each number can be used once.
- Every time tokens are handed out (at the start, and after a player has used all of
  theirs), each player gets all four except the one matching their place on the track at
  that moment: the leftmost player loses 1 (the highest priority), the next loses 2,
  then 3, then 4. So every cycle is 3 rounds long.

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
(15 rounds). The player furthest left on the track wins. If only one pawn is left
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

## Hosting on GitHub Pages

The site is served by GitHub Pages straight from the `main` branch (Settings → Pages →
Deploy from a branch), at https://konstantin-sheyretov.github.io/sumo-game/.
