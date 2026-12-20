// Avatars: goofy faces drawn as small inline SVG pictures (no image files).
//
// - PLAYERS: 8 faces people pick from before the game (female and male options).
// - BOTS:    4 robots (one female), only for bot players; each bot gets a different one at random.
// - REFEREES: 3 referees; each game uses one at random.
//
// Each picture is drawn in a 100×100 box. The page puts player and bot faces inside the
// pawn's coloured ring, and referee faces on the striped referee piece.
(function (root) {
  "use strict";

  const INK = "#2b2b2b";
  const OUT = `stroke="${INK}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"`;
  const THIN = `stroke="${INK}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"`;

  const face = (skin, cx = 50, cy = 55, rx = 34, ry = 33) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${skin}" ${OUT}/>`;
  // An eye: white, with the pupil nudged by (px, py) for goofy looks.
  const eye = (x, y, r = 7, px = 0, py = 0) =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" ${OUT}/><circle cx="${x + px}" cy="${y + py}" r="${(r * 0.45).toFixed(1)}" fill="${INK}"/>`;
  const blush = (x, y) => `<ellipse cx="${x}" cy="${y}" rx="6" ry="3.5" fill="#ff7a8a" opacity="0.55"/>`;
  const dots = (pts, color = "#7a4a2a") => pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.4" fill="${color}"/>`).join("");
  function star(cx, cy, r) {
    const p = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 ? r * 0.48 : r;
      p.push(`${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`);
    }
    return p.join(" ");
  }

  const PLAYERS = [
    {
      name: "Big Bertha",
      female: true,
      svg:
        `<ellipse cx="50" cy="19" rx="13" ry="10" fill="#1d1d1d" ${OUT}/>` +
        `<circle cx="63" cy="13" r="5" fill="#ff8fc7" ${THIN}/><circle cx="63" cy="13" r="1.8" fill="#ffd23f"/>` +
        face("#f2c6a0", 50, 56, 37, 33) +
        `<path d="M14 52 Q16 24 50 24 Q84 24 86 52 Q70 36 50 36 Q30 36 14 52Z" fill="#1d1d1d"/>` +
        eye(38, 53, 6.5, 1, 1) +
        eye(62, 53, 6.5, -1, 1) +
        `<path d="M31 47 l-4 -3 M34 46 l-2 -4 M66 46 l2 -4 M69 47 l4 -3" fill="none" ${THIN}/>` +
        blush(28, 66) +
        blush(72, 66) +
        `<path d="M34 67 Q50 86 66 67 Z" fill="#8a2234" ${OUT}/><path d="M37 68 H63 L61 72 H39Z" fill="#fff"/>`,
    },
    {
      name: "Chonky Chuck",
      female: false,
      svg:
        `<ellipse cx="50" cy="17" rx="7" ry="9" fill="#1d1d1d" ${OUT}/>` +
        face("#e8b48a", 50, 57, 39, 33) +
        `<path d="M13 52 Q16 26 50 25 Q84 26 87 52 Q68 37 50 37 Q32 37 13 52Z" fill="#1d1d1d"/>` +
        `<path d="M27 40 L44 44 M57 43 L72 37" stroke="#1d1d1d" stroke-width="4.5" stroke-linecap="round"/>` +
        eye(37, 52, 9, 3, 4) +
        eye(64, 50, 6, -2, -2) +
        `<path d="M37 69 Q50 75 63 69" fill="none" ${OUT}/>` +
        `<rect x="44" y="70" width="6" height="8" rx="1" fill="#fff" ${THIN}/><rect x="50" y="70" width="6" height="8" rx="1" fill="#fff" ${THIN}/>` +
        `<path d="M38 86 Q50 92 62 86" fill="none" ${THIN}/>`,
    },
    {
      name: "Granny Gertie",
      female: true,
      svg:
        [
          [22, 44],
          [24, 30],
          [35, 21],
          [50, 17],
          [65, 21],
          [76, 30],
          [78, 44],
        ]
          .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="10" fill="#d4d4dc" ${OUT}/>`)
          .join("") +
        face("#f5d3b8", 50, 57, 33, 31) +
        `<circle cx="16" cy="64" r="3.5" fill="#fff" ${THIN}/><circle cx="84" cy="64" r="3.5" fill="#fff" ${THIN}/>` +
        `<circle cx="37" cy="53" r="12" fill="#e8f6ff" stroke="#7b3fa0" stroke-width="3"/><circle cx="63" cy="53" r="12" fill="#e8f6ff" stroke="#7b3fa0" stroke-width="3"/>` +
        `<path d="M49 52 H51" stroke="#7b3fa0" stroke-width="3"/>` +
        eye(37, 53, 7.5, 0, 1.5) +
        eye(63, 53, 7.5, 0, 1.5) +
        blush(26, 70) +
        blush(74, 70) +
        `<path d="M41 72 Q50 77 59 72" fill="none" ${OUT}/><path d="M46 74 Q50 88 54 74 Z" fill="#ff6b81" ${OUT}/>`,
    },
    {
      name: "Pigtail Pip",
      female: true,
      svg:
        `<circle cx="15" cy="42" r="12" fill="#2b1a12" ${OUT}/><circle cx="85" cy="42" r="12" fill="#2b1a12" ${OUT}/>` +
        `<path d="M5 24 L15 30 L5 36Z M25 24 L15 30 L25 36Z" fill="#ffd23f" ${THIN}/><path d="M75 24 L85 30 L75 36Z M95 24 L85 30 L95 36Z" fill="#ffd23f" ${THIN}/>` +
        face("#8d5a3b", 50, 56, 33, 32) +
        `<path d="M17 48 Q20 23 50 23 Q80 23 83 48 Q66 33 50 35 Q34 33 17 48Z" fill="#2b1a12"/>` +
        eye(38, 52, 7.5, 0, -1) +
        eye(62, 52, 7.5, 0, -1) +
        `<path d="M31 45 l-3 -3 M69 45 l3 -3" fill="none" ${THIN}/>` +
        dots(
          [
            [28, 62],
            [32, 65],
            [26, 66],
            [72, 62],
            [68, 65],
            [74, 66],
          ],
          "#3a2215",
        ) +
        `<path d="M35 66 Q50 82 65 66 Z" fill="#8a2234" ${OUT}/><path d="M39 67 H48 V72 H40Z M52 67 H61 L60 72 H52Z" fill="#fff"/>`,
    },
    {
      name: "Mighty Mo",
      female: false,
      svg:
        face("#c68642", 50, 52, 36, 38) +
        `<ellipse cx="37" cy="25" rx="9" ry="4" fill="#fff" opacity="0.55" transform="rotate(-22 37 25)"/>` +
        `<path d="M27 42 Q50 33 73 42" stroke="#1d1d1d" stroke-width="5" fill="none" stroke-linecap="round"/>` +
        eye(39, 50, 5.5, 1, 0) +
        eye(61, 50, 5.5, -1, 0) +
        `<ellipse cx="50" cy="60" rx="6.5" ry="5.5" fill="#a8692f" ${OUT}/>` +
        `<path d="M50 66 C41 60 27 63 16 74 C23 71 30 72 35 76 C41 71 46 70 50 71 C54 70 59 71 65 76 C70 72 77 71 84 74 C73 63 59 60 50 66Z" fill="#1d1d1d" ${THIN}/>` +
        `<path d="M44 81 Q50 85 56 81" fill="none" ${OUT}/>`,
    },
    {
      name: "Diva Dee",
      female: true,
      svg:
        `<circle cx="50" cy="40" r="38" fill="#1f120b" ${OUT}/>` +
        face("#6b4226", 50, 57, 31, 31) +
        `<circle cx="18" cy="67" r="6" fill="none" stroke="#ffd23f" stroke-width="3"/><circle cx="82" cy="67" r="6" fill="none" stroke="#ffd23f" stroke-width="3"/>` +
        `<polygon points="${star(38, 52, 11)}" fill="#ff4fa3" ${OUT}/><polygon points="${star(62, 52, 11)}" fill="#ff4fa3" ${OUT}/>` +
        `<path d="M47 51 H53" stroke="${INK}" stroke-width="2.5"/>` +
        `<circle cx="66" cy="66" r="1.5" fill="${INK}"/>` +
        `<path d="M38 73 Q44 66 50 70 Q56 66 62 73 Q50 84 38 73Z" fill="#e0245e" ${OUT}/>`,
    },
    {
      name: "Sleepy Sid",
      female: false,
      svg:
        face("#f0c8a0", 50, 58, 34, 31) +
        `<path d="M18 42 Q36 4 72 12 Q90 17 90 40 Q84 26 70 27 Q58 30 80 42 Z" fill="#4a7bd1" ${OUT}/>` +
        `<path d="M40 17 L48 34 M58 14 L62 32" stroke="#fff" stroke-width="3"/>` +
        `<circle cx="88" cy="44" r="6" fill="#fff" ${OUT}/>` +
        `<rect x="15" y="36" width="70" height="10" rx="5" fill="#fff" ${OUT}/>` +
        `<path d="M30 56 Q37 61 44 56 M56 56 Q63 61 70 56" fill="none" ${OUT}/>` +
        `<path d="M31 63 Q37 66 43 63 M57 63 Q63 66 69 63" fill="none" stroke="#c99" stroke-width="1.8"/>` +
        `<ellipse cx="50" cy="75" rx="6" ry="7" fill="#8a2234" ${OUT}/>` +
        `<path d="M56 78 Q60 87 56 91 Q52 87 56 78Z" fill="#9fd8ff" ${THIN}/>` +
        `<path d="M76 60 h7 l-7 7 h7" fill="none" stroke="#4a7bd1" stroke-width="2.5" stroke-linejoin="round"/>`,
    },
    {
      name: "Wild Wanda",
      female: true,
      svg:
        `<path d="M13 52 L6 31 L21 35 L19 14 L33 25 L40 5 L50 22 L60 5 L67 25 L81 14 L79 35 L94 31 L87 52 Z" fill="#ff7a1a" ${OUT}/>` +
        face("#ffd5b8", 50, 57, 33, 31) +
        eye(38, 52, 8.5, 3.5, 1) +
        eye(62, 52, 8.5, -3.5, 1) +
        `<path d="M29 45 l-4 -3 M71 45 l4 -3" fill="none" ${THIN}/>` +
        dots(
          [
            [30, 64],
            [34, 66],
            [70, 64],
            [66, 66],
          ],
          "#c46a3a",
        ) +
        `<path d="M37 70 Q50 78 63 68" fill="none" ${OUT}/>` +
        `<path d="M55 72 Q65 81 60 86 Q54 84 53 74Z" fill="#ff6b81" ${OUT}/>`,
    },
  ];

  const BOTS = [
    {
      name: "Clanky",
      svg:
        `<path d="M50 20 V8" ${OUT}/><circle cx="50" cy="7" r="5" fill="#ff4d4d" ${OUT}/>` +
        `<rect x="16" y="20" width="68" height="66" rx="8" fill="#b8c0cc" ${OUT}/>` +
        `<rect x="9" y="42" width="8" height="18" rx="2" fill="#8a93a0" ${OUT}/><rect x="83" y="42" width="8" height="18" rx="2" fill="#8a93a0" ${OUT}/>` +
        `<circle cx="23" cy="27" r="2" fill="${INK}"/><circle cx="77" cy="27" r="2" fill="${INK}"/><circle cx="23" cy="79" r="2" fill="${INK}"/><circle cx="77" cy="79" r="2" fill="${INK}"/>` +
        `<rect x="26" y="38" width="18" height="12" rx="3" fill="#7dfc6e" ${OUT}/><rect x="56" y="36" width="18" height="16" rx="3" fill="#7dfc6e" ${OUT}/>` +
        `<rect x="31" y="42" width="5" height="5" fill="${INK}"/><rect x="62" y="42" width="5" height="5" fill="${INK}"/>` +
        `<rect x="30" y="62" width="40" height="14" rx="3" fill="#5c6470" ${OUT}/>` +
        `<path d="M38 62 V76 M46 62 V76 M54 62 V76 M62 62 V76" stroke="#cfd5dd" stroke-width="2"/>`,
    },
    {
      name: "Beep-Boop",
      svg:
        `<path d="M32 22 Q28 16 32 12 Q36 8 32 4 M68 22 Q72 16 68 12 Q64 8 68 4" fill="none" ${OUT}/>` +
        `<circle cx="32" cy="4" r="3" fill="#ffd23f" ${THIN}/><circle cx="68" cy="4" r="3" fill="#ffd23f" ${THIN}/>` +
        `<path d="M14 62 Q14 20 50 20 Q86 20 86 62 V78 Q86 88 76 88 H24 Q14 88 14 78 Z" fill="#3fc1c9" ${OUT}/>` +
        `<path d="M24 34 Q34 26 44 28" fill="none" stroke="#fff" stroke-width="3" opacity="0.6"/>` +
        `<circle cx="50" cy="50" r="17" fill="#fff" ${OUT}/><circle cx="50" cy="50" r="11" fill="#ff4fa3" ${THIN}/><circle cx="53" cy="47" r="5" fill="${INK}"/><circle cx="55" cy="45" r="1.8" fill="#fff"/>` +
        `<path d="M30 76 L37 70 L44 76 L51 70 L58 76 L65 70 L72 76" fill="none" ${OUT}/>`,
    },
    {
      name: "Rusty",
      svg:
        `<path d="M72 22 Q82 14 76 8 Q70 4 78 0" fill="none" ${OUT}/>` +
        `<path d="M22 20 H78 L88 84 H12 Z" fill="#c8743a" ${OUT}/>` +
        `<path d="M66 28 Q70 34 64 38" fill="none" stroke="#8a4a20" stroke-width="2.5"/>` +
        `<circle cx="27" cy="70" r="3" fill="#8a4a20"/><circle cx="74" cy="30" r="2.5" fill="#8a4a20"/>` +
        `<circle cx="36" cy="44" r="11" fill="#ffd23f" ${OUT}/><circle cx="38" cy="46" r="4" fill="${INK}"/>` +
        `<path d="M58 39 L68 49 M68 39 L58 49" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/>` +
        `<rect x="32" y="60" width="36" height="16" rx="8" fill="#3a3a3a" ${OUT}/>` +
        `<path d="M38 64 V72 M44 64 V72 M50 64 V72 M56 64 V72 M62 64 V72" stroke="#888" stroke-width="2"/>` +
        `<rect x="44" y="72" width="7" height="8" rx="1" fill="#fff" ${THIN}/>`,
    },
    {
      name: "Gizma",
      female: true,
      svg:
        `<path d="M50 22 V12" ${OUT}/>` +
        `<path d="M50 13 C44 8 41 2 46 0 C48 -1 50 1 50 3 C50 1 52 -1 54 0 C59 2 56 8 50 13Z" fill="#ff4f8b" ${THIN}/>` +
        `<rect x="15" y="22" width="70" height="64" rx="20" fill="#c9a7f5" ${OUT}/>` +
        `<path d="M64 24 L76 14 L78 28 Z M88 20 L76 14 L82 30 Z" fill="#ff4fa3" ${OUT}/><circle cx="77" cy="21" r="3.5" fill="#ff8fc7" ${THIN}/>` +
        `<rect x="8" y="44" width="8" height="16" rx="3" fill="#a983e0" ${OUT}/><rect x="84" y="44" width="8" height="16" rx="3" fill="#a983e0" ${OUT}/>` +
        `<circle cx="12" cy="66" r="3.5" fill="#ffd23f" ${THIN}/><circle cx="88" cy="66" r="3.5" fill="#ffd23f" ${THIN}/>` +
        `<circle cx="36" cy="48" r="10" fill="#e9fbff" ${OUT}/><circle cx="64" cy="48" r="10" fill="#e9fbff" ${OUT}/>` +
        `<circle cx="38" cy="50" r="4.5" fill="${INK}"/><circle cx="62" cy="50" r="4.5" fill="${INK}"/><circle cx="39.5" cy="48.5" r="1.5" fill="#fff"/><circle cx="63.5" cy="48.5" r="1.5" fill="#fff"/>` +
        `<path d="M27 40 l-4 -4 M31 37 l-2 -5 M36 36 v-5 M64 36 v-5 M69 37 l2 -5 M73 40 l4 -4" fill="none" ${THIN}/>` +
        `<circle cx="26" cy="64" r="5" fill="#ff7ab0" opacity="0.75"/><circle cx="74" cy="64" r="5" fill="#ff7ab0" opacity="0.75"/>` +
        `<path d="M36 70 Q43 63 50 67 Q57 63 64 70 Q50 82 36 70Z" fill="#e0245e" ${OUT}/>` +
        `<path d="M42 70 H58 M44 73.5 H56" stroke="#ff9cc0" stroke-width="1.8" stroke-linecap="round"/>`,
    },
  ];

  // Referee faces sit on the striped referee piece, so they're a little smaller.
  const REFEREES = [
    {
      name: "Whistle Walt",
      female: false,
      svg:
        face("#f1c27d", 50, 56, 30, 29) +
        `<path d="M22 42 Q50 4 78 42 Z" fill="#1d1d1d" ${OUT}/><path d="M18 42 H86 Q84 48 78 48 H22 Z" fill="#1d1d1d"/>` +
        `<path d="M33 50 L44 54 M56 54 L67 50" stroke="#1d1d1d" stroke-width="3.5" stroke-linecap="round"/>` +
        eye(39, 58, 5, 0, -1) +
        eye(61, 58, 5, 0, -1) +
        `<circle cx="30" cy="70" r="7" fill="#ff6b6b" opacity="0.7"/><circle cx="70" cy="70" r="7" fill="#ff6b6b" opacity="0.7"/>` +
        `<rect x="43" y="67" width="20" height="10" rx="4" fill="#c0c4cc" ${OUT}/><circle cx="63" cy="72" r="5" fill="#c0c4cc" ${OUT}/>`,
    },
    {
      name: "Ref Rosie",
      female: true,
      svg:
        `<path d="M70 34 Q98 40 90 76 Q84 54 72 48 Z" fill="#ffd23f" ${OUT}/>` +
        face("#ffd5b8", 50, 56, 29, 29) +
        `<path d="M21 52 Q22 26 50 25 Q76 26 79 48 Q62 38 44 40 Q30 42 21 52Z" fill="#ffd23f" ${OUT}/>` +
        `<path d="M33 47 L43 49 M56 46 Q62 40 68 45" stroke="#a8781a" stroke-width="3" fill="none" stroke-linecap="round"/>` +
        eye(39, 56, 5.5, 1, 0) +
        eye(61, 55, 6.5, -1, 0) +
        `<path d="M33 52 l-3 -2 M67 50 l3 -2" fill="none" ${THIN}/>` +
        `<ellipse cx="50" cy="72" rx="6" ry="4.5" fill="#e0245e" ${OUT}/>` +
        `<path d="M30 82 Q50 96 70 82" fill="none" stroke="#e0245e" stroke-width="2"/><rect x="58" y="84" width="10" height="6" rx="2" fill="#c0c4cc" ${THIN}/>`,
    },
    {
      name: "Eagle-Eye Ed",
      female: false,
      svg:
        face("#f5d0b5", 50, 55, 30, 31) +
        `<path d="M28 34 Q50 20 74 34 M27 39 Q50 25 75 38 M30 44 Q50 31 73 42" fill="none" stroke="#1d1d1d" stroke-width="2"/>` +
        eye(38, 54, 11, 3, 0) +
        `<circle cx="38" cy="54" r="13" fill="none" stroke="#c9a227" stroke-width="3"/><path d="M26 60 Q18 76 26 88" fill="none" stroke="#c9a227" stroke-width="1.8"/>` +
        `<path d="M57 54 H68" stroke="${INK}" stroke-width="3" stroke-linecap="round"/><path d="M56 47 L69 50" stroke="#1d1d1d" stroke-width="3" stroke-linecap="round"/>` +
        `<path d="M50 56 Q62 68 48 70" fill="#f0a080" ${OUT}/>` +
        `<path d="M40 78 Q50 73 60 78" fill="none" ${OUT}/>`,
    },
  ];

  // Referees get a white disc behind the face so it stands out from the stripes.
  const REF_BACK = `<circle cx="50" cy="54" r="42" fill="#fff" ${OUT}/>`;

  function svg(item, label) {
    const back = REFEREES.includes(item) ? REF_BACK : "";
    return `<svg viewBox="0 0 100 100" role="img" aria-label="${label || item.name}" xmlns="http://www.w3.org/2000/svg"><title>${item.name}</title>${back}${item.svg}</svg>`;
  }

  const api = {
    PLAYERS,
    BOTS,
    REFEREES,
    // Avatar ids: "p0".."p7" (people), "b0".."b2" (bots), "r0".."r2" (referees).
    find(id) {
      const n = Number(String(id).slice(1));
      const list = { p: PLAYERS, b: BOTS, r: REFEREES }[String(id)[0]];
      return list && list[n] ? list[n] : PLAYERS[0];
    },
    svg(id) {
      return svg(api.find(id));
    },
  };
  root.SumoAvatars = api;
})(typeof window !== "undefined" ? window : globalThis);
