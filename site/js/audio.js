// Short 8-bit beeps (square waves). Can be switched off in the menu.
let ctx = null;
export const sound = { on: true };

export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) ctx = new AC();
  }
  if (ctx && ctx.state === "suspended") ctx.resume();
}

function tone(freq, start, dur, type = "square", vol = 0.08) {
  if (!ctx) return;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  const t = ctx.currentTime + start;
  g.gain.setValueAtTime(vol, t);
  g.gain.setValueAtTime(0, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t); o.stop(t + dur + 0.02);
}

export function beep(kind) {
  if (!sound.on) return;
  unlockAudio();
  switch (kind) {
    case "ping": tone(1320, 0, 0.07); tone(1320, 0.16, 0.07); break;     // a point appears
    case "lock": tone(660, 0, 0.06); tone(990, 0.07, 0.06); tone(1320, 0.14, 0.1); break; // decoded
    case "cross": tone(1760, 0, 0.05); tone(1760, 0.1, 0.05); tone(1760, 0.2, 0.05); break; // crossing
    case "bad": tone(140, 0, 0.18, "sawtooth", 0.06); tone(110, 0.2, 0.25, "sawtooth", 0.06); break;
    case "blip": tone(1760, 0, 0.045); break;                              // close to a box
    case "tick": tone(2400, 0, 0.012, "square", 0.03); break;
    case "found": [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, 0.08)); break;
    default: tone(880, 0, 0.05);
  }
}
