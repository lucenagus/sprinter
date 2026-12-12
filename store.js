// Sprinter — data model and sprint rules.
//
// Sprints are never "rolled over" by a background job. Every sprint is derived
// from the calendar and the task log, so an open task simply keeps occupying
// its row in each new sprint until it is done or given up.
//
// Rules (agreed with Gustavo):
// - Weekly sprints run Monday → Sunday; monthly sprints run 1st → last day.
// - Every sprint has `slots` rows. Done and given-up tasks keep their row until
//   the end of the sprint where they were closed; the row frees up in the next
//   sprint.
// - A task keeps its row while it is carried, so the line linking its circles
//   stays straight.
// - Tasks are never edited or deleted. They can only be completed (undo allowed
//   within the current sprint), carried over, or given up.
// - Settings (cadence, tasks per sprint) can change, but only from the next
//   sprint on: past sprints keep the settings they had. Each stretch of sprints
//   sharing settings is an "era".

// Demo mode keeps its own sample data under a separate key, so turning it on
// or off never touches the real sprints.
const MODE_KEY = 'sprinter.mode';
const DEMO_KEY = 'sprinter.demo';
export const isDemo = (() => { try { return localStorage.getItem(MODE_KEY) === 'demo'; } catch { return false; } })();
const KEY = isDemo ? DEMO_KEY : 'sprinter.v1';

/** Switch between the real data and the demo (reloads the app). Leaving the demo discards it. */
export function setDemo(on) {
  try {
    if (on) localStorage.setItem(MODE_KEY, 'demo');
    else { localStorage.removeItem(MODE_KEY); localStorage.removeItem(DEMO_KEY); }
  } catch { /* storage blocked */ }
  location.reload();
}
const THEME_KEY = 'sprinter.theme';
const DAY = 86_400_000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

// ---------- Dates (local time) ----------

export const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

export function sprintStart(date, cadence) {
  const d = startOfDay(date);
  if (cadence === 'monthly') return new Date(d.getFullYear(), d.getMonth(), 1);
  const fromMonday = (d.getDay() + 6) % 7;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - fromMonday);
}

export function addSprints(start, n, cadence) {
  return cadence === 'monthly'
    ? new Date(start.getFullYear(), start.getMonth() + n, 1)
    : new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7 * n);
}

const daysBetween = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / DAY);

/** Whole sprints between two sprint starts of the same cadence. */
const sprintsBetween = (a, b, cadence) => (cadence === 'monthly'
  ? (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth()
  : Math.round(daysBetween(a, b) / 7));

function isoWeek(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - yearStart) / DAY + 1) / 7);
}

const toKey = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fromKey = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const mon = (d) => MONTHS[d.getMonth()].slice(0, 3).toUpperCase();

// ---------- State ----------

const empty = () => ({ config: null, tasks: [], debugDays: 0, lastBackupAt: null });

/** Older saves kept one fixed config; turn it into a single era. */
function migrate(d) {
  const s = { ...empty(), ...d };
  if (s.config && !s.config.eras) {
    s.config = { eras: [{ from: 0, start: s.config.anchor, cadence: s.config.cadence, slots: s.config.slots }] };
  }
  delete s.debugOffset;
  return s;
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? migrate(JSON.parse(raw)) : empty();
  } catch {
    return empty();
  }
}

let state = load();
const listeners = new Set();

export const getState = () => state;

export function subscribe(fn) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function commit(next) {
  state = next;
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage full or blocked */ }
  listeners.forEach((fn) => fn());
}

/** Re-render without changing data (e.g. a new day started). */
export const refresh = () => listeners.forEach((fn) => fn());

// Ask Safari to keep our storage even under disk pressure.
navigator.storage?.persist?.().catch(() => {});

// ---------- Eras ----------

const erasOf = (s) => s.config.eras;

/** Settings in force for sprint `i`. */
export const eraAt = (i, s = state) => erasOf(s).filter((e) => e.from <= i).at(-1) ?? erasOf(s)[0];

/** Era in force on a given day. */
const eraOn = (date, s) => erasOf(s).filter((e) => fromKey(e.start) <= date).at(-1) ?? erasOf(s)[0];

// ---------- Derived ----------

/** "Now", shifted by the debug time travel. */
export function now(s = state) {
  const real = new Date();
  return s.debugDays ? new Date(real.getTime() + s.debugDays * DAY) : real;
}

export function currentSprint(s = state) {
  if (!s.config) return 0;
  const n = now(s);
  const e = eraOn(n, s);
  const base = sprintStart(fromKey(e.start), e.cadence);
  return e.from + Math.max(0, sprintsBetween(base, sprintStart(n, e.cadence), e.cadence));
}

/**
 * Dates of sprint `i`. The first sprint of an era may start mid-period (e.g. a
 * switch to monthly on Nov 9 gives a first sprint of Nov 9 – 30).
 */
export function interval(i, s = state) {
  const e = eraAt(i, s);
  const k = i - e.from;
  const base = sprintStart(fromKey(e.start), e.cadence);
  const start = k === 0 ? fromKey(e.start) : addSprints(base, k, e.cadence);
  const next = erasOf(s).find((x) => x.from === i + 1);
  return { start, end: next ? fromKey(next.start) : addSprints(base, k + 1, e.cadence) };
}

/** The sprint that would start if the user finished onboarding right now. */
export function firstInterval(cadence) {
  const start = sprintStart(new Date(), cadence);
  return { start, end: addSprints(start, 1, cadence) };
}

const closedSprint = (t) => t.done ?? t.gaveUp ?? null;

const activeIn = (i, s, cur) => s.tasks.filter((t) => i >= t.start && i <= (closedSprint(t) ?? cur));

/**
 * The rows of sprint `i`, each with its task (if any) and its state there.
 * Usually one row per slot; if the slot count went down while tasks were being
 * carried, those tasks keep their (higher) row until they close.
 * Empty rows past the slot count are `hidden`; empty rows of a full current
 * sprint are `blocked` (nothing can be added).
 */
export function slots(i, s = state) {
  const cur = currentSprint(s);
  const count = eraAt(i, s).slots;
  const active = activeIn(i, s, cur);
  const rows = Math.max(count, ...active.map((t) => t.row + 1));
  const full = active.length >= count;
  return Array.from({ length: rows }, (_, row) => {
    const t = active.find((x) => x.row === row);
    if (!t) {
      return { row, task: null, state: null, fromPrevious: false, toNext: false,
        hidden: row >= count, blocked: i === cur && full };
    }
    const st = t.done === i ? 'done' : t.gaveUp === i ? 'abandoned' : i < cur ? 'missed' : 'open';
    const end = closedSprint(t) ?? cur;
    // The carry arrow ends (arrowhead) in the last sprint before the task's own icon.
    const head = st === 'missed' && i + 1 === end;
    return { row, sprint: i, task: t, state: st, fromPrevious: i > t.start, toNext: i < end && !head, head };
  });
}

/** Rows to lay out so every sprint lines up: the most any sprint needs. */
export function maxRows(s = state) {
  const cur = currentSprint(s);
  return Math.max(...erasOf(s).filter((e) => e.from <= cur + 1).map((e) => e.slots), ...s.tasks.map((t) => t.row + 1));
}

export const doneCount = (i, s = state) => slots(i, s).filter((x) => x.state === 'done').length;

/** Open tasks right now (they'll be carried into the next sprint). */
export const openCount = (s = state) => slots(currentSprint(s), s).filter((x) => x.state === 'open').length;

// ---------- Labels ----------

export function shortLabel(i, s = state) {
  const { start } = interval(i, s);
  return eraAt(i, s).cadence === 'weekly' ? `W${isoWeek(start)}` : mon(start);
}

export function longLabel(i, s = state) {
  const { start } = interval(i, s);
  return eraAt(i, s).cadence === 'weekly'
    ? `Week ${isoWeek(start)}`
    : `${MONTHS[start.getMonth()]} ${start.getFullYear()}`;
}

export function rangeLabel({ start, end }, month = mon) {
  const last = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1);
  const tail = last.getMonth() === start.getMonth() ? `${last.getDate()}` : `${month(last)} ${last.getDate()}`;
  return `${month(start)} ${start.getDate()} – ${tail}`;
}

/** "Nov 2 – 8", for headings. */
export const rangeTitle = (range) => rangeLabel(range, (d) => MONTHS[d.getMonth()].slice(0, 3));

/** "Nov 9", for sentences. */
export const dayTitle = (d) => `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}`;

/** Whole days from today until `end` (the next sprint's first day). */
export const daysUntil = (end, s = state) => Math.max(0, daysBetween(now(s), end));

export function daysLeft(end, s = state) {
  const d = daysBetween(now(s), end);
  return d <= 1 ? 'Last day' : `${d} days left`;
}

/** "today", "yesterday", "3 days ago". */
export function ago(iso) {
  const d = daysBetween(new Date(iso), new Date());
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
}

// ---------- Statistics ----------

export function stats(s = state) {
  const cur = currentSprint(s);
  const done = s.tasks.filter((t) => t.done !== null).length;
  const gaveUp = s.tasks.filter((t) => t.gaveUp !== null).length;
  const open = s.tasks.length - done - gaveUp;

  // Finished sprints in a row (counting back from the last one) where every task got done:
  // nothing carried over, nothing given up.
  let streak = 0;
  for (let i = cur - 1; i >= 0; i--) {
    const rows = slots(i, s).filter((x) => x.task);
    if (!rows.length || rows.some((x) => x.state !== 'done')) break;
    streak++;
  }

  // The task that has been carried across the most sprints.
  let longest = null;
  for (const t of s.tasks) {
    const span = (closedSprint(t) ?? cur) - t.start + 1;
    if (span > 1 && (!longest || span > longest.span)) longest = { task: t, span };
  }

  const history = Array.from({ length: cur + 1 }, (_, i) => ({
    i, done: doneCount(i, s), slots: eraAt(i, s).slots, label: shortLabel(i, s), current: i === cur,
  }));

  return {
    total: s.tasks.length, done, gaveUp, open, streak, longest, history,
    rate: s.tasks.length ? Math.round((done / s.tasks.length) * 100) : null,
  };
}

// ---------- Mutations ----------

const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`;

/** icon: { drawing } (path data, see draw.js), or { emoji } for older tasks. */
const newTask = ({ drawing = null, emoji = null }, title, row, start) => ({
  id: uid(), drawing, emoji, title, row, start,
  createdAt: now().toISOString(), done: null, doneAt: null, gaveUp: null,
});

export function completeOnboarding(cadence, count, drafts) {
  commit({
    ...empty(),
    config: { eras: [{ from: 0, start: toKey(sprintStart(new Date(), cadence)), cadence, slots: count }] },
    tasks: drafts.slice(0, count).map((d, row) => newTask(d, d.title, row, 0)),
  });
}

export function addTask(drawing, title) {
  const cur = currentSprint();
  const free = slots(cur).find((x) => !x.task && !x.hidden && !x.blocked);
  if (!free) return;
  commit({ ...state, tasks: [...state.tasks, newTask({ drawing }, title, free.row, cur)] });
}

/** Rename and/or redraw a task (its state and history stay as they are). */
export function editTask(id, { title, drawing }) {
  commit({
    ...state,
    tasks: state.tasks.map((t) => (t.id === id ? { ...t, title, drawing, emoji: drawing ? null : t.emoji } : t)),
  });
}

/** Marks an open task as done, or undoes a check made in the current sprint. */
export function toggleDone(id) {
  const cur = currentSprint();
  commit({
    ...state,
    tasks: state.tasks.map((t) => {
      if (t.id !== id) return t;
      if (t.done === cur) return { ...t, done: null, doneAt: null };
      if (closedSprint(t) === null) return { ...t, done: cur, doneAt: now().toISOString() };
      return t;
    }),
  });
}

export function giveUp(id) {
  const cur = currentSprint();
  commit({
    ...state,
    tasks: state.tasks.map((t) => (t.id === id && closedSprint(t) === null ? { ...t, gaveUp: cur } : t)),
  });
}

/** Settings waiting for the next sprint, if any. */
export function pendingSettings(s = state) {
  return erasOf(s).find((e) => e.from === currentSprint(s) + 1) ?? null;
}

/**
 * Change cadence and/or tasks per sprint starting with the next sprint.
 * The next sprint begins when the current one ends, whatever the new cadence.
 */
export function scheduleSettings(cadence, count) {
  const cur = currentSprint();
  const kept = erasOf(state).filter((e) => e.from <= cur);
  const active = kept.at(-1);
  const eras = active.cadence === cadence && active.slots === count
    ? kept
    : [...kept, { from: cur + 1, start: toKey(interval(cur).end), cadence, slots: count }];
  commit({ ...state, config: { ...state.config, eras } });
}

export const reset = () => commit(empty());

// ---------- Backup ----------

export const exportJSON = () =>
  JSON.stringify({ app: 'sprinter', version: 2, exportedAt: new Date().toISOString(), ...state }, null, 2);

export const markBackup = () => commit({ ...state, lastBackupAt: new Date().toISOString() });

export function importJSON(text) {
  const d = JSON.parse(text);
  const c = d?.config;
  const valid = d && Array.isArray(d.tasks) && (c === null || (c && (Array.isArray(c.eras) || (c.anchor && c.slots))));
  if (!valid) throw new Error('Not a Sprinter backup');
  const { app, version, exportedAt, ...rest } = d;
  commit(migrate(rest));
}

// ---------- Appearance (per device, not part of backups) ----------

export function getTheme() {
  try { return localStorage.getItem(THEME_KEY) || 'auto'; } catch { return 'auto'; }
}

export function setTheme(theme) {
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* ignore */ }
  refresh();
}

// ---------- Developer tools ----------

/** Jump to the first day of the next sprint. */
export const advanceSprint = () =>
  commit({ ...state, debugDays: state.debugDays + daysUntil(interval(currentSprint()).end) });

/** Six weeks of sample history (demo mode only: it writes to the demo key). */
export function seedDemo() {
  if (!isDemo) return;
  const anchor = addSprints(sprintStart(new Date(), 'weekly'), -5, 'weekly');
  const at = (n) => addSprints(anchor, n, 'weekly').toISOString();
  const t = (drawing, title, row, start, done = null, gaveUp = null) =>
    ({ ...newTask({ drawing }, title, row, start), done, gaveUp, doneAt: done === null ? null : at(done) });
  commit({
    ...empty(),
    config: { eras: [{ from: 0, start: toKey(anchor), cadence: 'weekly', slots: 5 }] },
    tasks: [
      t('M15 72L19 44Q30 50 40 44L48 56Q70 58 85 66L85 76L15 76Z M28 50L33 46 M33 54L38 50', 'Run 10k', 0, 0, 1),
      t('M50 30Q35 22 15 25L15 75Q35 72 50 80Q65 72 85 75L85 25Q65 22 50 30L50 80', 'Read 2 chapters', 0, 2, 2),
      t('M25 28L75 28L75 64L25 64Z M14 75L86 75', 'Portfolio update', 0, 3),
      t('M30 18L70 18L70 82L30 82Z M40 18L40 82 M48 34L62 34', 'Finish Dune', 1, 0, 3),
      t('M42 22a8 8 0 1 0 16 0a8 8 0 1 0 -16 0 M50 32L50 56 M28 44L50 38L72 44 M22 72Q50 54 78 72', 'Meditate daily', 1, 4, 4),
      t('M30 72a10 8 0 1 0 20 0a10 8 0 1 0 -20 0 M50 72L50 22L76 16L76 58 M56 58a10 8 0 1 0 20 0a10 8 0 1 0 -20 0', 'Learn a new song', 1, 5),
      t('M25 15L75 15L75 85L25 85Z M30 72L44 52L54 63L62 55L70 72 M54 32a5 5 0 1 0 10 0a5 5 0 1 0 -10 0', 'Termoli poster', 2, 0, 0),
      t('M24 42L70 42L65 80L30 80Z M70 50Q86 50 80 63Q76 69 67 67 M40 32Q34 24 42 15 M54 32Q48 24 56 15', 'Coffee with Rafa', 2, 1, 1),
      t('M20 46L80 46L80 80L20 80Z M20 46L74 28L79 41 M34 42L39 31 M51 36L56 26', 'Edit motion reel', 2, 2, 3),
      t('M14 24L26 24L36 64L74 64L82 37L30 37 M38 78a4 4 0 1 0 8 0a4 4 0 1 0 -8 0 M64 78a4 4 0 1 0 8 0a4 4 0 1 0 -8 0', 'Big grocery run', 2, 4, 4),
      t('M18 50a22 22 0 1 0 44 0a22 22 0 1 0 -44 0 M62 50L88 50 M34 50a6 6 0 1 0 12 0a6 6 0 1 0 -12 0', 'Cook a new recipe', 2, 5, 5),
      t('M28 15L72 15L72 85L64 79L57 85L50 79L43 85L36 79L28 85Z M38 32L62 32 M38 45L62 45 M38 58L54 58', 'Pay taxes', 3, 0, null, 2),
      t('M30 25Q50 15 70 25Q78 40 70 55L64 82Q58 86 55 70L50 60L45 70Q42 86 36 82L30 55Q22 40 30 25', 'Book the dentist', 3, 3, 3),
      t('M24 76L29 60L68 21L79 32L40 71Z M60 29L71 40 M18 86L82 86', 'Write a blog post', 3, 4, 5),
      t('M18 24L82 24L82 62L46 62L30 78L32 62L18 62Z M32 38L68 38 M32 49L56 49', 'Italian lesson', 4, 0, 3),
      t('M30 18L42 18L48 34L40 42Q48 58 58 60L66 52L82 58L82 70Q80 82 68 82Q26 76 18 32Q18 20 30 18Z', 'Call grandma', 4, 4, 4),
      t('M30 60L70 60L65 86L35 86Z M50 60L50 34 M50 46Q34 46 31 30Q47 30 50 46 M50 40Q63 38 69 22Q54 22 50 40', 'Repot the plants', 4, 5),
    ],
  });
}
