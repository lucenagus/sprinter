/**
 * Interaction sounds, synthesized live by Cuelume (MIT, vendor/cuelume; no audio files).
 * It loads after the app is up, so it never delays the first screen.
 */
const KEY = 'sprinter.sound'; // per device, not part of backups
const TICK_GAP = 45; // ms: a fast flick ticks like a wheel instead of buzzing

const note = (frequency, offset, decay, peak, attack) => (
  { kind: 'tone', waveform: 'sine', frequency, offset, attack, decay, peak });
// The app's only three sounds, kept in slots Cuelume knows by name.
const SLOT = { pop: 'select', view: 'navigate', done: 'success' };
const VOICE = {
  // Any tap, and each sprint passing by: a single tiny pop, always the same.
  select: { masterGain: 0.45, layers: [note(494, 0, 0.045, 0.026, 0.003)] },
  // Opening or closing a sprint: one pure, round note that swells in and fades fast
  // (after Bencho's "Perk": a bare 330 Hz sine, down 60 dB in a quarter of a second).
  navigate: { masterGain: 0.5, layers: [note(330, 0, 0.245, 0.027, 0.03)] },
  // Checking a task off: a breath of air, then three notes climbing.
  success: {
    masterGain: 0.9,
    layers: [
      { kind: 'noise', filterType: 'lowpass', filterFrequency: 500, glideTo: 1100, glideTime: 0.14, filterQ: -3, attack: 0.09, decay: 0.1, peak: 0.018 },
      note(329.63, 0.06, 0.34, 0.028, 0.006),
      note(493.88, 0.15, 0.36, 0.025, 0.006),
      note(830.61, 0.24, 0.44, 0.02, 0.006),
      note(1661.22, 0.24, 0.2, 0.003, 0.006),
    ],
    room: 2,
  },
};

let engine = null;
let on = true;
try { on = localStorage.getItem(KEY) !== 'off'; } catch { /* ignore */ }

// iOS: play along with music instead of pausing it, and stay quiet in silent mode.
try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch { /* ignore */ }

Promise.all([import('./vendor/cuelume/audio/engine.js'), import('./vendor/cuelume/sounds/themes.js')]).then(([m, { THEMES }]) => {
  THEMES.sprinter = { ...THEMES.default, ...VOICE };
  m.setTheme('sprinter');
  engine = m;
  m.setEnabled(on);
  if (on) m.unlock();
}).catch(() => { /* the app works fine without sound */ });

let lastTick = 0;

/** @param {'pop' | 'view' | 'done'} name */
export function sound(name) {
  if (!on || !engine) return;
  if (name === 'pop') {
    const now = performance.now();
    if (now - lastTick < TICK_GAP) return;
    lastTick = now;
  }
  try { engine.play(SLOT[name]); } catch { /* sounds are a nice-to-have */ }
}

export const soundOn = () => on;

/** Call from a tap: that's when iOS lets audio start. */
export function setSound(value) {
  on = value;
  try { localStorage.setItem(KEY, value ? 'on' : 'off'); } catch { /* ignore */ }
  engine?.setEnabled(value);
  if (value) engine?.unlock();
}
