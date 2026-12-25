// Sound for observers: generated taiko-drum music, sound effects, and the announcer's voice.
//
// Everything is made in the browser: the music and effects with the Web Audio API (no audio
// files), the voice with the browser's built-in speech (Web Speech API). Browsers only allow
// sound after a tap, so the page calls SumoSound.unlock() from a button press first.
//
//   SumoSound.unlock();             // from a click/tap
//   SumoSound.music(true);          // start (or keep) the drum loop; false stops it
//   SumoSound.effect("gong");       // "gong" | "fanfare" | "thump" | "roll" | "ding"
//   SumoSound.say("WHAM! …");       // read a line aloud (the music dips while speaking)
//   SumoSound.stopAll();
(function (root) {
  "use strict";

  let ctx = null;
  let master, musicBus, fxBus;
  let noise = null;
  let musicOn = false;
  let timer = null;
  let nextTime = 0;
  let step = 0;

  const BPM = 100;
  const STEP = 60 / BPM / 4; // one sixteenth note
  const STEPS = 32; // two bars

  // Counters, so tests can check that sound is being made.
  const debug = { notes: 0, effects: {}, said: [] };

  function unlock() {
    const AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return false;
    if (!ctx) {
      ctx = new AC();
      const comp = ctx.createDynamicsCompressor();
      comp.connect(ctx.destination);
      master = ctx.createGain();
      master.gain.value = 0.8;
      master.connect(comp);
      musicBus = ctx.createGain();
      musicBus.gain.value = 0.55;
      musicBus.connect(master);
      fxBus = ctx.createGain();
      fxBus.gain.value = 0.9;
      fxBus.connect(master);
      // One second of white noise, reused by drums and effects.
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === "suspended") ctx.resume();
    // Some phones only start speech from a tap: say nothing once to get it going.
    if (root.speechSynthesis) {
      try {
        const u = new SpeechSynthesisUtterance(" ");
        u.volume = 0;
        speechSynthesis.speak(u);
      } catch (e) {
        // No speech on this browser.
      }
    }
    return true;
  }

  // ---------- instruments ----------

  function env(gainNode, t, peak, attack, decay) {
    const g = gainNode.gain;
    g.setValueAtTime(0.0001, t);
    g.exponentialRampToValueAtTime(peak, t + attack);
    g.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  function noiseBurst(t, dest, { type = "bandpass", freq = 1000, q = 1, peak = 0.5, decay = 0.1, rate = 1 }) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.playbackRate.value = rate;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    env(g, t, peak, 0.003, decay);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 0.5);
    src.stop(t + decay + 0.05);
  }

  // Big taiko drum: a falling low tone with a soft thud.
  function taiko(t, dest, loud = 1) {
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.25);
    const g = ctx.createGain();
    env(g, t, 0.9 * loud, 0.004, 0.45);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.5);
    noiseBurst(t, dest, { type: "lowpass", freq: 260, peak: 0.35 * loud, decay: 0.12 });
  }

  // Shime: the high, tight drum.
  function shime(t, dest, loud = 1) {
    noiseBurst(t, dest, { type: "bandpass", freq: 2400, q: 2, peak: 0.25 * loud, decay: 0.05 });
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(620, t);
    o.frequency.exponentialRampToValueAtTime(420, t + 0.05);
    const g = ctx.createGain();
    env(g, t, 0.15 * loud, 0.002, 0.06);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.1);
  }

  // Kane: a small bright bell.
  function kane(t, dest) {
    for (const f of [1760, 2640]) {
      const o = ctx.createOscillator();
      o.type = "square";
      o.frequency.value = f;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 1500;
      const g = ctx.createGain();
      env(g, t, 0.04, 0.002, 0.09);
      o.connect(hp).connect(g).connect(dest);
      o.start(t);
      o.stop(t + 0.12);
    }
  }

  // A breathy flute note with a little vibrato.
  function flute(t, dest, freq, dur) {
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.value = freq;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.5;
    const depth = ctx.createGain();
    depth.gain.value = freq * 0.012;
    lfo.connect(depth).connect(o.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.06);
    g.gain.setValueAtTime(0.12, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    lfo.start(t);
    o.stop(t + dur + 0.05);
    lfo.stop(t + dur + 0.05);
    noiseBurst(t, dest, { type: "bandpass", freq: freq * 2, q: 1, peak: 0.03, decay: dur * 0.5 });
  }

  // ---------- the music loop ----------

  // Two bars of sixteenths. D minor pentatonic for the flute (D F G A C).
  const TAIKO = { 0: 1, 6: 0.7, 8: 1, 11: 0.6, 16: 1, 20: 0.7, 24: 1, 26: 0.6, 28: 0.8, 30: 0.9 };
  const SHIME = [2, 4, 10, 12, 14, 18, 22, 27, 29, 31];
  const KANE = [4, 12, 20, 28];
  const D = 293.66;
  const MELODY = { 0: [D, 4], 4: [D * 1.189, 2], 6: [D * 1.335, 2], 8: [D * 1.498, 6], 16: [D * 1.782, 4], 20: [D * 1.498, 2], 22: [D * 1.335, 2], 24: [D, 8] };

  function scheduleStep(s, t) {
    if (TAIKO[s]) taiko(t, musicBus, TAIKO[s]);
    if (SHIME.includes(s)) shime(t, musicBus, 0.8);
    if (KANE.includes(s)) kane(t, musicBus);
    if (MELODY[s]) flute(t, musicBus, MELODY[s][0], MELODY[s][1] * STEP);
    debug.notes++;
  }

  function tick() {
    while (nextTime < ctx.currentTime + 0.15) {
      scheduleStep(step, nextTime);
      nextTime += STEP;
      step = (step + 1) % STEPS;
    }
  }

  function music(on) {
    if (!ctx) return;
    if (on && !musicOn) {
      musicOn = true;
      step = 0;
      nextTime = ctx.currentTime + 0.1;
      timer = setInterval(tick, 25);
    } else if (!on && musicOn) {
      musicOn = false;
      clearInterval(timer);
      timer = null;
    }
  }

  // ---------- effects ----------

  const EFFECTS = {
    // A knockout: a big gong with a slow shimmer.
    gong(t) {
      for (const [ratio, peak] of [
        [1, 0.5],
        [2.76, 0.25],
        [5.4, 0.12],
        [8.93, 0.06],
      ]) {
        const o = ctx.createOscillator();
        o.type = "sine";
        o.frequency.setValueAtTime(82 * ratio, t);
        o.frequency.linearRampToValueAtTime(82 * ratio * 0.985, t + 3);
        const g = ctx.createGain();
        env(g, t, peak, 0.01, 3.2);
        o.connect(g).connect(fxBus);
        o.start(t);
        o.stop(t + 3.4);
      }
      taiko(t, fxBus, 1.2);
    },
    // The win: a brassy fanfare.
    fanfare(t) {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((f, i) => {
        const dur = i === notes.length - 1 ? 1.2 : 0.16;
        for (const det of [-6, 6]) {
          const o = ctx.createOscillator();
          o.type = "sawtooth";
          o.frequency.value = f;
          o.detune.value = det;
          const lp = ctx.createBiquadFilter();
          lp.type = "lowpass";
          lp.frequency.value = 2400;
          const g = ctx.createGain();
          env(g, t + i * 0.15, 0.12, 0.02, dur);
          o.connect(lp).connect(g).connect(fxBus);
          o.start(t + i * 0.15);
          o.stop(t + i * 0.15 + dur + 0.1);
        }
      });
      [0, 0.15, 0.3, 0.45].forEach((d) => taiko(t + d, fxBus, 0.8));
    },
    // A push: a whoosh and a thump.
    thump(t) {
      noiseBurst(t, fxBus, { type: "highpass", freq: 900, peak: 0.25, decay: 0.25, rate: 0.6 });
      taiko(t + 0.05, fxBus, 1);
    },
    // A new round: a quick drum roll.
    roll(t) {
      for (let i = 0; i < 8; i++) shime(t + i * 0.055 * (1 - i * 0.05), fxBus, 0.5 + i * 0.06);
      taiko(t + 0.42, fxBus, 0.8);
    },
    // Something small: a bell.
    ding(t) {
      kane(t, fxBus);
      kane(t + 0.12, fxBus);
    },
  };

  function effect(name) {
    if (!ctx || !EFFECTS[name]) return;
    EFFECTS[name](ctx.currentTime + 0.02);
    debug.effects[name] = (debug.effects[name] || 0) + 1;
  }

  // ---------- the voice ----------

  let voice = null;
  function pickVoice() {
    if (!root.speechSynthesis) return;
    const voices = speechSynthesis.getVoices();
    const english = voices.filter((v) => /^en/i.test(v.lang));
    const liked = /Google UK English Male|Daniel|Arthur|Aaron|Alex|Fred|Male/i;
    voice = english.find((v) => liked.test(v.name)) || english[0] || voices[0] || null;
  }
  if (root.speechSynthesis) {
    pickVoice();
    speechSynthesis.addEventListener && speechSynthesis.addEventListener("voiceschanged", pickVoice);
  }

  let speaking = 0;
  function duck(on) {
    if (!ctx) return;
    musicBus.gain.setTargetAtTime(on ? 0.15 : 0.55, ctx.currentTime, 0.1);
  }

  // Speech engines spell out words in capitals, so shout in lower case; drop emoji.
  function speakable(text) {
    return text
      .replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu, "")
      .replace(/\b[A-Z][A-Z']*[A-Z]\b/g, (w) => w.toLowerCase())
      .replace(/\s*\(([A-Z][a-z]+)\)/g, ", $1,")
      .replace(/…/g, "... ")
      .trim();
  }

  // Read a line. If lines pile up, skip to the newest so the voice keeps up with the game.
  function say(text) {
    if (!root.speechSynthesis || !text) return;
    if (speaking > 1) {
      speechSynthesis.cancel();
      speaking = 0;
    }
    const u = new SpeechSynthesisUtterance(speakable(text));
    if (voice) u.voice = voice;
    u.rate = 1.1;
    u.pitch = 1.15;
    u.volume = 1;
    speaking++;
    u.onstart = () => duck(true);
    u.onend = u.onerror = () => {
      speaking = Math.max(0, speaking - 1);
      if (!speaking) duck(false);
    };
    speechSynthesis.speak(u);
    debug.said.push(text);
  }

  function stopAll() {
    music(false);
    if (root.speechSynthesis) speechSynthesis.cancel();
    speaking = 0;
    duck(false);
  }

  root.SumoSound = {
    unlock,
    music,
    effect,
    say,
    stopAll,
    get unlocked() {
      return Boolean(ctx);
    },
    get playing() {
      return musicOn;
    },
    canSpeak: Boolean(root.speechSynthesis),
    debug,
  };
})(typeof window !== "undefined" ? window : globalThis);
