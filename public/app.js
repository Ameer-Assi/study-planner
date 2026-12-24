import {
  COURSES, TRACKED, DAY_NAMES, DEFAULT_PLAN, DEFAULT_SETTINGS, nowLocal, addDays, weekOf, fmtShortDate, guessCourse, dowOf,
  migratePlan, renameCourses, ensureWeek, pruneGoals, weekGoals, repeatOf, sortedParts, goalDone, partDone, dayParts, lateParts,
  unplacedGoals, planningLeft, usualDays, usualSlots, copyWeek, canMove, lastDay, moveGoal,
  DAY_START, DAY_END, toMin, fmtMin, fmtSpan, classMins, partMins, hasTime,
  TASKS, taskGoalId, qKey, allTasks, findTask, taskDone, taskGoals, taskProgress, openTasks, dueLabel, tasksToPlan, taskWarnings,
  MAX_QUESTIONS, daysBetween, qsLabel, partNote, fullTitle, bareTitle, hasDue, dueBy, taskEnd, diffPlan, applyPatch,
  hasOpens, notOpen, opensBy, firstDay, opensLabel, instanceId, nextNames, likelyQuestions, spreadQuestions,
} from './shared.js';

const VERSION = '3.3.0';
// Preview mode: runs without a server and keeps everything on this device.
const DEMO = !!globalThis.PLANNER_DEMO;
const PRE = DEMO ? 'spd-' : 'sp-';

// ---------- Storage ----------
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const store = {
  key: DEMO ? 'preview' : LS.get('sp-key', null),
  state: LS.get(PRE + 'state', null),
  outbox: DEMO ? [] : LS.get('sp-outbox', []),
  // Changes made in the last minute, so a pull that crosses one in flight doesn't lose it.
  recent: [],
};
const ui = {
  view: 'today', which: null, sheet: null, confirm: null,
  add: null, // the add sheet's form (see newAdd)
  schedDay: null, classForm: null, scrollTarget: null, doneOpen: false,
  // Today shows a list or a timeline; Plan shows day cards or a week grid. Remembered per device.
  todayView: LS.get('sp-today-view', 'list'), planView: LS.get('sp-plan-view', 'list'), planDay: null, goalsOpen: false,
  looseOpen: LS.get('sp-grid-loose', true), behindOpen: false, classesOpen: false, earlierOpen: false,
  sync: DEMO ? 'demo' : 'idle', push: null, msgs: {}, pendingRender: false, lastDate: null,
};
const save = () => { LS.set(PRE + 'state', store.state); if (!DEMO) LS.set('sp-outbox', store.outbox); };

// ---------- Helpers ----------
const $app = document.getElementById('app');
const $nav = document.getElementById('nav');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cname = (k) => COURSES[k]?.name || 'General';
const sw = (k) => (COURSES[k] ? `<span class="sw" style="--c:var(--${esc(k)})"></span>` : '<span class="sw dash"></span>');
const uid = () => 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const clock = () => { const L = nowLocal(); return { today: L.date, dow: L.dow, week: weekOf(L.date), hm: L.hm }; };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const short = (d) => DAY_NAMES[d].slice(0, 3);
// Day labels on buttons and in grids: "Su Mo Tu We Th Fr Sa".
const two = (d) => DAY_NAMES[d].slice(0, 2);
const lenLabel = (m) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`);
const lenOptions = (cur, list) => [...new Set([...list, cur])].sort((a, b) => a - b).map((m) => `<option value="${m}"${m === cur ? ' selected' : ''}>${lenLabel(m)}</option>`).join('');
const PART_LENS = [15, 30, 45, 60, 75, 90, 105, 120, 150, 180, 240];
const CLASS_LENS = [30, 45, 60, 90, 120, 150, 180, 210, 240];
const andList = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const ICON_WARN = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5 2.5 20h19L12 3.5Z"/><path d="M12 10v4.5M12 17.5v.01"/></svg>';
const ICON_FLAG = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>';
const ICON_REPEAT = '<svg class="ico rep" viewBox="0 0 24 24" role="img" aria-label="Repeats every week"><path d="M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19M16 3l3 3-3 3M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H5M8 21l-3-3 3-3"/></svg>';
const ICON_LIST = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h14"/></svg>';
const ICON_GRID = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M4 10h16M10 4v16"/></svg>';
const ICON_CLOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>';
const ICON_DOWN = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
const ICON_TICK = '<svg class="ck" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.5 5 9.5 10 3"/></svg>';
const GRIP = '<span class="grip" aria-hidden="true"><svg viewBox="0 0 12 20"><circle cx="3" cy="4" r="1.5"/><circle cx="9" cy="4" r="1.5"/><circle cx="3" cy="10" r="1.5"/><circle cx="9" cy="10" r="1.5"/><circle cx="3" cy="16" r="1.5"/><circle cx="9" cy="16" r="1.5"/></svg></span>';

function b64u(buf) {
  const u = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64uToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
  const bin = atob(s); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

let toastTimer;
// `action` adds a button: { label, act, ...data } (data-* values for the click handler).
function toast(text, action) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div'); t.className = `toast${action ? ' has-act' : ''}`; t.setAttribute('role', 'status');
  const span = document.createElement('span'); span.textContent = text; t.appendChild(span);
  if (action) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'toast-btn'; b.textContent = action.label;
    for (const [k, v] of Object.entries(action)) if (k !== 'label') b.dataset[k] = v;
    t.appendChild(b);
  }
  document.body.appendChild(t);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), action ? 8000 : 2600);
}

// The week the Plan screen shows. On Saturday it opens on next week, since that's planning day.
const planWhich = () => ui.which || (clock().dow === 6 ? 'next' : 'this');
const planWeek = () => (planWhich() === 'next' ? addDays(clock().week, 7) : clock().week);
const weekRange = (w) => `${fmtShortDate(w)} – ${fmtShortDate(addDays(w, 6))}`;

// ---------- Server ----------
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { Authorization: `Bearer ${store.key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Server error ${res.status}`); e.status = res.status; throw e; }
  return data;
}

function fromServer(d) {
  const ticks = {};
  for (const t of d.ticks) (ticks[t.week] ||= {})[t.item] = { done: t.done, updated: t.updated };
  return { plan: d.plan, planUpdated: d.planUpdated, settings: d.settings, settingsUpdated: d.settingsUpdated, ticks, vapidPublic: d.vapidPublic };
}

// Brings a state up to date: converts an old plan, and fills in this week's and
// next week's repeating goals. Nothing is sent to the server for this.
function prepare(s) {
  s.plan = migratePlan(s.plan).plan;
  renameCourses(s.plan);
  s.ticks ||= {};
  const { week } = clock();
  ensureWeek(s.plan, week, s.ticks[TASKS]); ensureWeek(s.plan, addDays(week, 7), s.ticks[TASKS]);
  return s;
}

function applyOp(s, op) {
  if (op.type === 'tick') (s.ticks[op.week] ||= {})[op.item] = { done: op.done, updated: op.updated };
  else if (op.type === 'plan') { s.plan = op.plan; s.planUpdated = op.updated; }
  else if (op.type === 'plan-patch') { s.plan = applyPatch(s.plan, op.patch); s.planUpdated = Math.max(s.planUpdated || 0, op.updated); }
  else if (op.type === 'settings') { s.settings = op.settings; s.settingsUpdated = op.updated; }
}

function setSync(state) { ui.sync = DEMO ? 'demo' : state; const el = document.querySelector('.sync'); if (el) el.outerHTML = syncHTML(); }

let flushing = false;
async function flush() {
  if (DEMO) { store.outbox = []; return; }
  if (flushing || !store.key || !store.outbox.length) return;
  if (!navigator.onLine) { setSync('offline'); return; }
  flushing = true;
  try {
    while (store.outbox.length) {
      const batch = store.outbox.slice(0, 200);
      await api('/api/sync', { method: 'POST', body: { ops: batch } });
      store.outbox.splice(0, batch.length);
      save();
    }
    setSync('ok');
  } catch (e) {
    setSync(e.status === 401 ? 'auth' : navigator.onLine ? 'error' : 'offline');
    // The server was busy saving another device's change: try again shortly.
    if (e.status === 503) setTimeout(flush, 1500);
  } finally { flushing = false; }
}

async function pull() {
  if (!store.key) return;
  if (DEMO) {
    store.state = prepare(store.state || { plan: structuredClone(DEFAULT_PLAN), settings: structuredClone(DEFAULT_SETTINGS), ticks: {}, vapidPublic: null });
    save(); render(); return;
  }
  if (!navigator.onLine) { setSync('offline'); render(); return; }
  if (!store.state) setSync('loading');
  try {
    await flush();
    const since = Date.now();
    const d = await api('/api/state?weeks=8');
    const s = fromServer(d);
    // A change made while this was loading may already be sent (so it's out of the outbox)
    // but not in what the server read. Applying it again is harmless.
    for (const op of store.recent) if (op.updated >= since && !store.outbox.includes(op)) applyOp(s, op);
    for (const op of store.outbox) applyOp(s, op);
    store.state = prepare(s); save();
    setSync(store.outbox.length ? 'pending' : 'ok');
  } catch (e) {
    setSync(e.status === 401 ? 'auth' : navigator.onLine ? 'error' : 'offline');
    ui.msgs.sync = e.message;
  }
  render();
}

function commit(...ops) {
  const now = Date.now();
  store.recent = store.recent.filter((op) => op.updated > now - 60000);
  for (const op of ops) {
    op.updated = now;
    applyOp(store.state, op);
    if (!DEMO) store.outbox.push(op);
    store.recent.push(op);
  }
  save();
  if (ui.sync === 'ok') ui.sync = 'pending';
  render();
  flush();
}

function commitPlan(mutator) {
  const plan = structuredClone(store.state.plan);
  mutator(plan);
  const { week } = clock();
  ensureWeek(plan, week, tticks()); ensureWeek(plan, addDays(week, 7), tticks());
  pruneGoals(plan, week, tticks());
  // Only what changed is sent, and the server merges it into its copy (see diffPlan).
  const patch = diffPlan(store.state.plan, plan);
  if (patch) commit({ type: 'plan-patch', patch });
}
function commitSettings(mutator) {
  const settings = structuredClone(store.state.settings);
  mutator(settings);
  commit({ type: 'settings', settings });
}
const tickOp = (week, item, done) => ({ type: 'tick', week, item, done, effort: null });
const findGoal = (plan, id) => plan.goals.find((g) => g.id === id);
const findPart = (plan, id) => { for (const g of plan.goals) { const p = g.parts.find((x) => x.id === id); if (p) return { g, p }; } return null; };

// ---------- Goal actions ----------
// A day's order is the order of its parts' `at` values. Reordering numbers them 1, 2, 3…,
// so anything placed later (at = now) still lands at the end.
const dayOrder = (week, d) => dayParts(store.state.plan, week, d).map((x) => x.part.id);
function withInserted(week, d, id, before) {
  const ids = dayOrder(week, d).filter((x) => x !== id);
  const at = before ? ids.indexOf(before) : -1;
  ids.splice(at >= 0 ? at : ids.length, 0, id);
  return ids;
}
function orderDay(plan, ids) { ids.forEach((id, i) => { const f = findPart(plan, id); if (f) f.p.at = i + 1; }); }

// Homework that isn't open yet can't go on a day before it opens. Says so and returns true.
function beforeOpen(taskId, week, d) {
  const t = findTask(store.state.plan, taskId);
  if (!t || d >= firstDay(t, week)) return false;
  toast(`${fullTitle(t)} opens ${DAY_NAMES[dowOf(t.opens)]} ${fmtShortDate(t.opens)}`);
  return true;
}

// `before`: the part to go in front of, null for the end of the day, undefined when no position was picked.
function placeGoal(goalId, d, quiet, before) {
  const g = findGoal(store.state.plan, goalId);
  if (!g || beforeOpen(g.taskId, g.week, d)) return;
  if (g.parts.some((p) => p.day === d)) { toast(`Already on ${DAY_NAMES[d]}`); return; }
  const id = uid();
  const order = before === undefined ? null : withInserted(g.week, d, id, before);
  commitPlan((p) => { findGoal(p, goalId).parts.push({ id, day: d, note: '', at: Date.now() }); if (order) orderDay(p, order); });
  const days = sortedParts(findGoal(store.state.plan, goalId)).map((p) => short(p.day));
  if (!quiet) toast(days.length > 1 ? `${fullTitle(g)}: split over ${andList(days)}` : `${fullTitle(g)}: ${DAY_NAMES[d]}`);
}
function movePart(partId, d, before) {
  const f = findPart(store.state.plan, partId);
  if (!f || beforeOpen(f.g.taskId, f.g.week, d)) return;
  const same = f.p.day === d;
  // The goal is already on that day: the two parts become one.
  if (!same && f.g.parts.some((p) => p.day === d)) {
    const wt = store.state.ticks[f.g.week] || {};
    const there0 = f.g.parts.find((q) => q.day === d);
    commitPlan((p) => {
      const { g, p: x } = findPart(p, partId);
      const there = g.parts.find((q) => q.day === d);
      if (x.note && x.note !== there.note) there.note = there.note ? `${there.note} · ${x.note}`.slice(0, 120) : x.note;
      const qs = [...new Set([...(there.qs || []), ...(x.qs || [])])].sort((a, b) => a - b);
      if (qs.length) there.qs = qs;
      g.parts = g.parts.filter((q) => q.id !== partId);
    });
    // The joined day is done only if both were: work moved onto a ticked day isn't done yet.
    if (wt[there0.id]?.done && !partDone(wt, f.g, f.p) && !wt[f.g.id]?.done) commit(tickOp(f.g.week, there0.id, false));
    toast(`Joined with its ${DAY_NAMES[d]} part`);
    return;
  }
  let order = null;
  if (same || before !== undefined) {
    order = withInserted(f.g.week, d, partId, before ?? null);
    if (same && order.join() === dayOrder(f.g.week, d).join()) return; // dropped where it was
  }
  commitPlan((p) => { const x = findPart(p, partId).p; x.day = d; x.at = Date.now(); if (order) orderDay(p, order); });
  if (!same) toast(`Moved to ${DAY_NAMES[d]}`);
}
function removePart(partId, quiet) {
  const f = findPart(store.state.plan, partId);
  if (!f) return;
  commitPlan((p) => { const g = findPart(p, partId).g; g.parts = g.parts.filter((x) => x.id !== partId); });
  if (!quiet) toast(`Taken off ${DAY_NAMES[f.p.day]}`);
}

// Gives a part a time of day (or takes it away with start = null), moving it to day `d` if needed.
function setPartTime(partId, d, start) {
  const f = findPart(store.state.plan, partId);
  if (!f || beforeOpen(f.g.taskId, f.g.week, d)) return;
  if (f.p.day !== d && f.g.parts.some((p) => p.day === d)) { toast(`${fullTitle(f.g)} is already on ${DAY_NAMES[d]}`); return; }
  if (f.p.day === d && (hasTime(f.p) ? f.p.start : null) === start) return;
  commitPlan((p) => {
    const x = findPart(p, partId).p;
    if (x.day !== d) { x.day = d; x.at = Date.now(); }
    if (start == null) delete x.start; else x.start = start;
  });
  toast(start == null ? `${fullTitle(f.g)}: no time` : `${fullTitle(f.g)}: ${short(d)} ${fmtSpan(start, start + partMins(f.p))}`);
}
// A goal dropped straight onto an hour: it goes on that day at that time.
function placeGoalAt(goalId, d, start) {
  const g = findGoal(store.state.plan, goalId);
  if (!g || beforeOpen(g.taskId, g.week, d)) return;
  const there = g.parts.find((p) => p.day === d);
  if (there) { setPartTime(there.id, d, start); return; }
  commitPlan((p) => { findGoal(p, goalId).parts.push({ id: uid(), day: d, note: '', at: Date.now(), start }); });
  toast(`${fullTitle(g)}: ${short(d)} ${fmtSpan(start, start + 60)}`);
}

// Homework dropped on a day of the week being planned: it joins that week (if it isn't in it
// yet) and goes on that day, at `start` when dropped on an hour.
function placeTask(taskId, d, before, start) {
  const t = findTask(store.state.plan, taskId);
  if (!t) return;
  const w = planWeek();
  if (beforeOpen(t.id, w, d)) return;
  const gid = taskGoalId(t.id, w);
  const pid = uid();
  const order = before === undefined ? null : withInserted(w, d, pid, before);
  commitPlan((p) => {
    let g = findGoal(p, gid);
    if (!g) { g = { id: gid, title: t.title, course: t.course, week: w, taskId: t.id, parts: [] }; p.goals.push(g); }
    delete g.deleted; delete g.byHandIn;
    const there = g.parts.find((x) => x.day === d);
    if (there) { if (start != null) there.start = start; return; }
    g.parts.push({ id: pid, day: d, note: '', at: Date.now(), ...(start != null ? { start } : {}) });
    if (order) orderDay(p, order);
  });
  toast(`${fullTitle(t)}: ${DAY_NAMES[d]}${start != null ? ` ${fmtSpan(start, start + 60)}` : ''}. Tap it to pick its questions.`);
}

// The days the last homework of the same course was put on (with their times and lengths),
// over every week it was worked on. Only days in week `w` that are still ahead and on or
// before this homework's due date are kept.
function lastLayout(t, w) {
  const plan = store.state.plan;
  if (!t.course) return null;
  let prev = null, latest = '';
  for (const g of plan.goals) {
    if (!g.taskId || g.taskId === t.id || g.deleted || !g.parts.length) continue;
    if ((findTask(plan, g.taskId)?.course ?? g.course) !== t.course) continue;
    if (g.week > latest) { latest = g.week; prev = g.taskId; }
  }
  if (!prev) return null;
  const { today } = clock();
  const seen = new Map();
  for (const g of plan.goals.filter((x) => x.taskId === prev && !x.deleted).sort((a, b) => (a.week < b.week ? -1 : 1))) {
    for (const p of sortedParts(g)) if (!seen.has(p.day)) seen.set(p.day, { day: p.day, ...(hasTime(p) ? { start: p.start, mins: partMins(p) } : {}) });
  }
  const slots = [...seen.values()].sort((a, b) => a.day - b.day).filter((x) => { const d = addDays(w, x.day); return d >= today && d <= dueBy(t) && !notOpen(t, d); });
  const pt = findTask(plan, prev) || plan.goals.find((g) => g.taskId === prev);
  const from = pt ? fullTitle(pt) : 'last time';
  return slots.length ? { slots, from } : null;
}
function sameDaysBtn(t, w, g) {
  if (taskDone(tticks(), t) || (g && g.parts.length)) return '';
  const l = lastLayout(t, w);
  if (!l) return '';
  const days = l.slots.map((x) => short(x.day));
  return `<button type="button" class="btn small-btn" data-act="task-layout" data-id="${esc(t.id)}" data-week="${esc(w)}" aria-label="Put on ${esc(andList(days))}, like ${esc(l.from)}">${esc(days.join(' + '))}</button>`;
}
// Puts homework on the same days as the last one from its course, and spreads its questions.
function placeLayout(taskId, w) {
  const t = findTask(store.state.plan, taskId);
  const l = t && lastLayout(t, w);
  if (!l) return;
  const gid = taskGoalId(t.id, w);
  const now = Date.now();
  commitPlan((p) => {
    let g = findGoal(p, gid);
    if (!g) { g = { id: gid, title: t.title, course: t.course, week: w, taskId: t.id, parts: [] }; p.goals.push(g); }
    delete g.deleted; delete g.byHandIn;
    l.slots.forEach((x, i) => {
      if (g.parts.some((q) => q.day === x.day)) return;
      g.parts.push({ id: uid() + i, day: x.day, note: '', at: now + i, ...(x.start != null ? { start: x.start, mins: x.mins } : {}) });
    });
    if (t.questions) splitQuestions(p, gid);
  });
  toast(`${fullTitle(t)}: ${andList(l.slots.map((x) => short(x.day)))}, like ${l.from}`);
}

// Spreads the questions not done yet over the homework's days in this week, in day order.
function splitQuestions(p, goalId) {
  const g = findGoal(p, goalId); const t = g && findTask(p, g.taskId);
  if (!t || !g.parts.length) return;
  const tt = tticks();
  const left = taskProgress(tt, t).of ? Array.from({ length: t.questions }, (_, i) => i + 1).filter((i) => !tt[qKey(t, i)]?.done) : [];
  const parts = sortedParts(g);
  const per = Math.ceil(left.length / parts.length);
  parts.forEach((x, i) => { x.qs = left.slice(i * per, (i + 1) * per); });
}

// ---------- Adding ----------
// One sheet for goals and homework, opened by the + button. Its form is ui.add:
//   mode 'goal' | 'hw'; course: a key, '' for general, null for not picked yet; auto: still guessed from the name
//   title, sug: the name came from a suggestion; due, noDue, later, opens, qs, qsSet: the count was picked by hand
//   cal: which date the calendar is picking ('due' | 'opens' | ''), calAt: how many pages ahead it is
//   week: the week the day buttons show; dates: { 'YYYY-MM-DD': { start?, mins? } }, the days it goes on
const newAdd = (mode, week) => ({
  mode, week, course: null, auto: true, title: '', sug: false, due: '', noDue: false, later: false, opens: '',
  qs: 0, qsSet: false, cal: '', calAt: 0, dates: {}, repeat: false,
});
function openAdd() {
  const { week, dow } = clock();
  ui.add = newAdd(ui.view === 'homework' ? 'hw' : 'goal', ui.view === 'plan' ? planWeek() : dow === 6 ? addDays(week, 7) : week);
  ui.sheet = { add: true }; ui.confirm = null;
  document.querySelector('.toast')?.remove();
  render();
}
// The homework as it would be saved, for the rules that work on homework.
const addTask = (f) => ({ id: '', title: f.title.trim(), course: f.course || '', due: f.noDue ? '' : f.due, ...(f.later && f.opens ? { opens: f.opens } : {}) });
// Can it go on this date? Not before today, before it opens or after it's due.
function addCan(f, date) {
  if (date < clock().today) return false;
  if (f.mode !== 'hw') return true;
  const t = addTask(f);
  return date <= dueBy(t) && !notOpen(t, date);
}
const addDates = (f) => Object.keys(f.dates).filter((d) => addCan(f, d)).sort();
// What's still missing, as the text of the add button, and what tapping it then does.
function addMissing(f) {
  if (!f.title.trim()) return { text: 'Name it first', field: 'title' };
  if (f.mode !== 'hw') return null;
  if (f.course == null) return { text: 'Pick a course', field: 'course' };
  if (f.later && !f.opens) return { text: 'Pick the day it opens', field: 'opens' };
  if (!f.noDue && !f.due) return { text: 'Pick a due date', field: 'due' };
  return null;
}
// The question count of the last homework with the same kind of name, until one is picked by hand.
function addGuessQs(f) { if (!f.qsSet) f.qs = f.title.trim() ? likelyQuestions(store.state.plan, f.course, f.title) : 0; }
function addSetCourse(f, k) {
  // A suggested name belongs to the course it was suggested for.
  if (f.course !== k && f.sug) { f.title = ''; f.sug = false; }
  f.course = k; f.auto = false;
  addGuessQs(f);
}
// The last homework's days for this course, when some aren't picked yet.
function addLayout(f) {
  if (f.mode !== 'hw' || !f.course) return null;
  const l = lastLayout(addTask(f), f.week);
  return l && l.slots.some((x) => !f.dates[addDays(f.week, x.day)]) ? l : null;
}

function saveAdd(another) {
  const f = ui.add; if (!f) return;
  const miss = addMissing(f);
  if (miss) {
    if (miss.field === 'title') { document.getElementById('a-title')?.focus(); return; }
    if (miss.field === 'course') { document.querySelector('.add-body').scrollTop = 0; toast('Pick its course, or Other'); return; }
    f.cal = miss.field; f.calAt = 0; render(); return;
  }
  const title = f.title.trim().slice(0, 120);
  const course = f.course || '';
  const { today, week: thisWeek } = clock();
  const dates = addDates(f);
  const weeks = [...new Set(dates.map(weekOf))];
  const hw = f.mode === 'hw';
  const now = Date.now();
  const split = hw ? spreadQuestions(f.qs, dates.length) : [];
  const partsIn = (w) => dates.map((d, i) => ({ d, i })).filter((x) => weekOf(x.d) === w).map(({ d, i }) => ({
    id: uid() + i, day: dowOf(d), note: '', at: now + i,
    ...(f.dates[d].start != null ? { start: f.dates[d].start, ...(f.dates[d].mins ? { mins: f.dates[d].mins } : {}) } : {}),
    ...(split[i]?.length ? { qs: split[i] } : {}),
  }));
  const task = hw ? {
    id: uid(), title, course, due: f.noDue ? '' : f.due, questions: Math.max(0, Math.min(MAX_QUESTIONS, f.qs)), created: today,
    ...(f.later && f.opens > today ? { opens: f.opens } : {}),
  } : null;
  const at = weeks[0] || f.week;

  // The sheet closes (or starts over) first, so the update below draws the right screen.
  document.activeElement?.blur();
  if (another) ui.add = newAdd(f.mode, f.week); else { ui.add = null; ui.sheet = null; }
  // On Plan, show the week it went into.
  if (ui.view === 'plan' && !another && (!hw || dates.length)) ui.which = at === thisWeek ? 'this' : 'next';
  commitPlan((p) => {
    if (hw) {
      (p.tasks ||= []).push(task);
      for (const w of weeks) p.goals.push({ id: taskGoalId(task.id, w), title, course, week: w, taskId: task.id, parts: partsIn(w) });
    } else if (f.repeat) {
      const id = uid();
      p.repeats.push({ id, title, course, since: at, usual: [...new Set(dates.filter((d) => weekOf(d) === at).map(dowOf))] });
      for (const w of weeks) p.goals.push({ id: instanceId(id, w), title, course, week: w, repeatId: id, parts: partsIn(w) });
    } else for (const w of weeks.length ? weeks : [at]) p.goals.push({ id: uid(), title, course, week: w, parts: partsIn(w) });
  });

  const name = fullTitle({ title, course });
  const on = dates.length ? andList(dates.map((d) => short(dowOf(d)))) : '';
  toast(on ? `${name} added: ${on}${!hw && f.repeat ? ', every week' : ''}`
    : hw ? (hasOpens(task) ? `${name}: ${opensLabel(task, today)}. It joins that week’s goals then.` : `${name} added. It waits in Homework.`)
      : f.repeat ? `${name} added. It comes back every week.` : `${name} added. ${ui.view === 'today' ? 'Put it on a day in Plan.' : 'Drag it to a day.'}`);
  // Go where it landed when this screen doesn't show it. Today stays put.
  if (!another && ui.view === 'plan' && hw && !on) location.hash = '#homework';
  else if (!another && ui.view === 'homework' && !hw) { ui.which = at === thisWeek ? 'this' : 'next'; location.hash = '#plan'; }
}

const ICON_X = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const FAB = '<button type="button" class="fab" data-act="add-open" aria-label="Add a goal or homework"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>';
const dayDate = (d) => `${short(dowOf(d))} ${fmtShortDate(d)}`;
const CAL_DAYS = 28;
const addStyle = (k) => (COURSES[k] ? cstyle(k) : '--c:var(--muted)');

function addCoursesHTML(f) {
  const label = (k) => (COURSES[k].name.length <= 8 ? COURSES[k].name : COURSES[k].short);
  return [...TRACKED, ''].map((k) => `<button type="button" class="add-c" style="${addStyle(k)}" data-act="add-course" data-k="${k}" aria-pressed="${f.course === k}"${k ? ` aria-label="${esc(COURSES[k].name)}"` : ''}><i></i>${k ? esc(label(k)) : 'Other'}</button>`).join('');
}
function addSugsHTML(f) {
  if (f.cal || !f.course) return '';
  const names = nextNames(store.state.plan, f.course, f.mode).filter((n) => n !== bareTitle({ title: f.title.trim(), course: f.course }));
  return names.length ? `<span class="small muted">Next up</span>${names.map((n) => `<button type="button" class="add-pill" data-act="add-name" data-v="${esc(n)}">${esc(n)}</button>`).join('')}` : '';
}
function addCalHTML(f) {
  const { today, week } = clock();
  const from = addDays(week, f.calAt * CAL_DAYS);
  const opens = f.cal === 'opens';
  const open = openTasks(store.state.plan, tticks()).filter(hasDue);
  const cell = (d) => {
    const sel = d === (opens ? f.opens : f.due);
    const off = opens ? d <= today || (!f.noDue && f.due && d > f.due) : d < today || (f.later && f.opens && d < f.opens);
    const due = open.filter((t) => t.due === d);
    return `<button type="button" class="cal-d${d === today ? ' today' : ''}" data-act="add-date" data-d="${d}" aria-pressed="${sel}"${off ? ' disabled' : ''} aria-label="${esc(dayDate(d))}${due.length ? `, ${esc(due.map(fullTitle).join(', '))} due` : ''}">${+d.slice(8)}<span>${due.slice(0, 4).map((t) => `<i style="${cstyle(t.course)}"></i>`).join('')}</span></button>`;
  };
  return `<div class="cal"><div class="cal-top"><button type="button" class="btn ghost" data-act="add-cal-page" data-by="-1" aria-label="Earlier weeks"${f.calAt ? '' : ' disabled'}>‹</button>
      <b>${opens ? 'Opens' : 'Due'} · ${esc(fmtShortDate(from))} – ${esc(fmtShortDate(addDays(from, CAL_DAYS - 1)))}</b>
      <button type="button" class="btn ghost" data-act="add-cal-page" data-by="1" aria-label="Later weeks">›</button></div>
    <div class="cal-grid">${DAY_NAMES.map((n, i) => `<span class="cal-w">${short(i)}</span>`).join('')}${Array.from({ length: CAL_DAYS }, (_, i) => cell(addDays(from, i))).join('')}</div>
    ${open.length ? '<p class="small muted">Dots are homework you already have due.</p>' : ''}</div>`;
}
function addDaysHTML(f) {
  const { today, week } = clock();
  const hw = f.mode === 'hw';
  const dates = addDates(f);
  const split = hw ? spreadQuestions(f.qs, dates.length) : [];
  const l = addLayout(f);
  const any = DAY_NAMES.some((_, i) => addCan(f, addDays(f.week, i)));
  const hint = hw && f.later && f.opens > addDays(week, 13) ? `It opens ${fmtShortDate(f.opens)}, so it waits under Upcoming until then.`
    : !any ? `No day left in ${weekName(f.week).toLowerCase()} ${hw && !f.noDue && f.due ? 'before it’s due' : 'to pick'}.`
      : dates.length ? 'The time is optional.' : hw ? 'Skip this and it waits in Homework.' : 'Skip this and it waits in your goals list.';
  return `<div class="add-days" style="${addStyle(f.course)}"><div class="row between"><span><b>${hw ? 'Work on it' : 'Days'}</b> <span class="small muted">optional</span></span>
      <button type="button" class="add-week" data-act="add-week">${f.week === week ? 'This week' : 'Next week'} ⇄</button></div>
    <div class="add-dg" role="group" aria-label="Days">${DAY_NAMES.map((n, i) => {
      const d = addDays(f.week, i);
      return `<button type="button" class="add-d${d === today ? ' today' : ''}" data-act="add-day" data-d="${d}" aria-pressed="${dates.includes(d)}"${addCan(f, d) ? '' : ' disabled'} aria-label="${n} ${esc(fmtShortDate(d))}"><span>${short(i)}</span><b>${+d.slice(8)}</b></button>`;
    }).join('')}</div>
    ${l ? `<button type="button" class="add-pill" data-act="add-last">Same as ${esc(bareTitle({ title: l.from, course: f.course }))}: ${esc(andList(l.slots.map((x) => short(x.day))))}</button>` : ''}
    ${dates.map((d, i) => `<div class="add-row"><span><b>${esc(dayDate(d))}</b> <span class="muted small">${esc(qsLabel(split[i]))}</span></span>
      <input type="time" id="at-${d}" data-act="add-time" data-d="${d}" aria-label="Start time on ${esc(dayDate(d))}" value="${f.dates[d].start != null ? esc(padTime(fmtMin(f.dates[d].start))) : ''}"></div>`).join('')}
    <p class="small muted">${esc(hint)}</p></div>`;
}
// Everything under the name.
function addRestHTML(f) {
  const { today } = clock();
  let h = '';
  if (f.mode === 'hw') {
    const n = f.due ? daysBetween(today, f.due) : 0;
    const date = (k, val, text) => `<button type="button" class="add-date${val ? '' : ' none'}" data-act="add-cal" data-k="${k}" aria-expanded="${f.cal === k}" aria-label="${k === 'due' ? 'Due' : 'Opens'}: ${esc(text)}">${esc(text)}</button>`;
    h += `<div class="add-hw"><div class="add-two">
        <div class="field"><span>Due</span>${date('due', f.noDue || f.due, f.noDue ? 'No due date' : f.due ? `${dayDate(f.due)} · ${n ? plural(n, 'day') : 'today'}` : 'Pick a date')}</div>
        <div class="field add-q"><span>Questions</span><div class="stepper"><button type="button" data-act="add-q" data-by="-1" aria-label="Fewer questions"${f.qs ? '' : ' disabled'}>−</button><b class="num" aria-live="polite">${f.qs || 'None'}</b><button type="button" data-act="add-q" data-by="1" aria-label="More questions"${f.qs < MAX_QUESTIONS ? '' : ' disabled'}>+</button></div></div></div>
      ${f.later ? `<div class="field"><span>Opens</span>${date('opens', f.opens, f.opens ? dayDate(f.opens) : 'Pick a date')}</div>` : ''}
      ${f.cal ? addCalHTML(f) : ''}
      <div class="row"><button type="button" class="add-pill" data-act="add-nodue" aria-pressed="${f.noDue}">No due date</button><button type="button" class="add-pill" data-act="add-later" aria-pressed="${f.later}">Opens later</button></div></div>`;
  }
  if (!f.cal) h += addDaysHTML(f);
  if (f.mode !== 'hw') h += `<label class="add-rep"><span><b>Every week</b><span class="small muted">Comes back each week, ready to place</span></span><input type="checkbox" class="check" id="a-rep" data-act="add-repeat"${f.repeat ? ' checked' : ''}></label>`;
  return h;
}
function addFootHTML(f) {
  const miss = addMissing(f);
  return `<button type="button" class="btn" data-act="add-more">+ Another</button>
    <button type="button" class="btn add-go${miss ? ' miss' : ' primary'}" data-act="add-save"><span>${esc(miss ? miss.text : `Add ${f.title.trim()}`)}</span></button>`;
}
function addSheetHTML() {
  const f = ui.add;
  if (!f) { ui.sheet = null; return ''; }
  const hw = f.mode === 'hw';
  return `<div class="scrim" data-act="sheet-close"></div>
  <section class="sheet add" role="dialog" aria-modal="true" aria-label="${hw ? 'Add homework' : 'Add a goal'}">
    <div class="add-top"><div class="switch" role="group" aria-label="What to add">
      <button type="button" data-act="add-mode" data-m="goal" aria-pressed="${!hw}">Goal</button>
      <button type="button" data-act="add-mode" data-m="hw" aria-pressed="${hw}">Homework</button></div>
      <button type="button" class="btn ghost" data-act="sheet-close" aria-label="Cancel">${ICON_X}</button></div>
    <div class="add-body">
      <div class="add-cs" role="group" aria-label="Course">${addCoursesHTML(f)}</div>
      <div class="add-name"><input type="text" id="a-title" value="${esc(f.title)}" aria-label="Name" placeholder="${hw ? 'Name, like HW 9' : 'Name, like Tutorial 9'}" maxlength="120" enterkeyhint="done" autocomplete="off">
        <div class="add-sugs">${addSugsHTML(f)}</div></div>
      <div class="add-rest">${addRestHTML(f)}</div>
    </div>
    <div class="add-foot">${addFootHTML(f)}</div>
  </section>`;
}
// While the name is being typed the screen isn't rebuilt (the field would lose the keyboard),
// so the parts that depend on it are updated around it.
function addTyped(value) {
  const f = ui.add; if (!f) return;
  f.title = value; f.sug = false;
  if (f.auto) f.course = guessCourse(value) || null;
  addGuessQs(f);
  const put = (sel, html) => { const el = document.querySelector(`.sheet.add ${sel}`); if (el) el.innerHTML = html; };
  put('.add-cs', addCoursesHTML(f)); put('.add-sugs', addSugsHTML(f)); put('.add-rest', addRestHTML(f)); put('.add-foot', addFootHTML(f));
}

// The drag help, until it's dismissed on this device.
function tipHTML(grid) {
  if (LS.get(PRE + 'tip-drag', false)) return '';
  return `<div class="tip" role="note"><p class="small">${grid ? 'Hold a goal and drag it onto an hour in the grid, or onto a day in the strip at the bottom.' : 'Hold a goal or homework and drag it to a day. Drag it again to split it over more days, then tap it to give each day its questions.'}</p>
    <button type="button" class="btn ghost" data-act="tip-hide" aria-label="Got it, hide this tip">Got it</button></div>`;
}

// Homework with a due date is "handed in"; homework with none is just "finished".
const doneWord = (t) => (hasDue(t) ? 'handed in' : 'finished');
// Handed in (or finished): this week's session counts as done, and later weeks' sessions go.
function handIn(t, auto) {
  const s = store.state; const { week } = clock();
  // Handed in means every question is done.
  const ops = [tickOp(TASKS, t.id, true), ...qOps(t, qsLeft(t), true)];
  for (const g of taskGoals(s.plan, t)) if (g.week === week && !goalDone(s.ticks[g.week], g)) ops.push(tickOp(g.week, g.id, true));
  commit(...ops);
  // Later weeks' days are hidden, not deleted, so "Not handed in yet" can bring them back.
  if (taskGoals(store.state.plan, t).some((g) => g.week > week)) commitPlan((p) => { for (const g of p.goals) if (g.taskId === t.id && g.week > week && !g.deleted) { g.deleted = true; g.byHandIn = true; } });
  toast(auto ? `${fullTitle(t)}: all questions done, so it’s finished` : `${fullTitle(t)}: ${doneWord(t)}`);
}
// After ticking questions, once every question is done: homework with no due date is finished.
// Homework with a due date stays open until you mark it handed in, and says so.
function maybeHandIn(t) {
  const tt = tticks();
  const pr = taskProgress(tt, t);
  if (!pr.of || pr.left || taskDone(tt, t)) return false;
  if (!hasDue(t)) { handIn(t, true); return true; }
  toast(`${fullTitle(t)}: all questions done. Mark it handed in once it’s sent.`);
  return true;
}
// Ticks (or unticks) these questions of a homework.
const qOps = (t, qs, on) => (qs || []).filter((q) => q >= 1 && q <= Math.min(MAX_QUESTIONS, t.questions || 0)).map((q) => tickOp(TASKS, qKey(t, q), on));
// Questions not ticked yet.
const qsLeft = (t, tt = tticks()) => Array.from({ length: taskProgress(tt, t).of }, (_, i) => i + 1).filter((q) => !tt[qKey(t, q)]?.done);
// Every day the homework was put on is ticked and it's due before next week, but some
// questions are still open (on no day, or given to a day after it was ticked). Asks whether
// they're done, with a button, rather than guessing. False when there's nothing to ask.
function askLeftQs(t) {
  const s = store.state; const tt = tticks();
  if (!t.questions || taskDone(tt, t) || !hasDue(t) || t.due >= addDays(clock().week, 7)) return false;
  const parts = taskGoals(s.plan, t).flatMap((g) => g.parts.map((p) => partDone(s.ticks[g.week], g, p)));
  if (!parts.length || !parts.every(Boolean)) return false;
  const left = qsLeft(t, tt);
  if (!left.length) return false;
  toast(`${fullTitle(t)}: every day is ticked, but ${qsLabel(left)} ${left.length > 1 ? 'are' : 'is'} still open.`, { label: 'Mark done', act: 'qs-finish', id: t.id, qs: left.join(',') });
  return true;
}
// The questions a day's tick ticked along with it: same time stamp as that day's tick (or the
// whole goal's). Unticking the day unticks only those, not ones ticked on their own.
function qsTickedWith(wt, g, p, t) {
  const tt = tticks();
  const stamps = new Set([wt[p.id]?.done && wt[p.id].updated, wt[g.id]?.done && wt[g.id].updated].filter(Boolean));
  return (p.qs || []).filter((q) => tt[qKey(t, q)]?.done && stamps.has(tt[qKey(t, q)].updated));
}
// A "Handed in" (or "Finished") button for homework that looks done: every question, or
// every day it was on, is ticked.
function handInBtn(t) {
  const s = store.state;
  const tt = tticks();
  if (taskDone(tt, t)) return '';
  const pr = taskProgress(tt, t);
  const parts = taskGoals(s.plan, t).flatMap((g) => g.parts.map((p) => partDone(s.ticks[g.week], g, p)));
  if (!(pr.of && !pr.left) && (!parts.length || !parts.every(Boolean))) return '';
  return `<button type="button" class="btn small-btn${hasDue(t) ? ' primary' : ''}" data-act="task-done" data-id="${esc(t.id)}">${hasDue(t) ? 'Handed in' : 'Finished'}</button>`;
}

// ---------- Rendering ----------
function syncHTML() {
  const map = {
    ok: 'Synced', pending: `Saving ${store.outbox.length}`, offline: 'Offline', error: 'Sync failed',
    auth: 'Key rejected', loading: 'Loading', idle: '', demo: 'Preview',
  };
  const cls = ui.sync === 'ok' ? '' : ui.sync === 'pending' || ui.sync === 'loading' || ui.sync === 'demo' ? 'pending' : ui.sync === 'offline' ? 'offline' : 'error';
  return `<span class="sync ${cls}" role="status"><i></i>${map[ui.sync] ?? ''}</span>`;
}

// `side`: controls shown on the right, next to the sync status.
function headerHTML(title, sub, side = '') {
  return `<header class="top"><div class="top-l"><h1>${esc(title)}</h1>${sub ? `<p class="sub">${esc(sub)}</p>` : ''}</div><div class="top-r">${syncHTML()}${side}</div></header>`;
}

// Seven day marks for a goal: outlined where it's placed, filled once that day is ticked.
// The whole row is one button that opens the goal's day picker.
function dotsHTML(g, wt) {
  const on = new Map(g.parts.map((p) => [p.day, p]));
  const days = sortedParts(g).map((p) => DAY_NAMES[p.day]);
  return `<button type="button" class="dots" data-act="open-goal" data-id="${esc(g.id)}" data-focus="days" style="--c:var(--${COURSES[g.course] ? esc(g.course) : 'fg'})" aria-label="${days.length ? `On ${esc(andList(days))}` : 'Not on any day'}. Pick days">${DAY_NAMES.map((n, d) => {
    const p = on.get(d);
    return `<i class="${p ? (partDone(wt, g, p) ? 'done' : 'on') : ''}" aria-hidden="true">${two(d)}</i>`;
  }).join('')}</button>`;
}

// ---------- Names ----------
// A goal's course and what it's about are shown apart: a course-colored strip, then the
// content ("HW 4", or that day's note such as "Q1–3"), then a muted line with the course and
// details. When the note takes the first line, the second names the goal in full, so it still
// says which homework it is.
const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
function nameOf(g, p) {
  const c = COURSES[g.course];
  const note = p ? partNote(p) : '';
  if (note) return { main: note, lead: fullTitle(g) };
  return { main: c ? cap(bareTitle(g)) : g.title, lead: c ? c.name : '' };
}
const SEP = '<span class="sep" aria-hidden="true">·</span>';
// `extra`: more for the second line, as HTML. `icon` goes after the first line.
function nameHTML(g, p, extra = [], icon = '') {
  const n = nameOf(g, p);
  const sub = [n.lead ? `<span>${esc(n.lead)}</span>` : '', ...extra].filter(Boolean);
  return `<span class="nm"><span class="nm-t"><span>${esc(n.main)}</span>${icon}</span>${sub.length ? `<span class="nm-s">${sub.map((x, i) => (i && !/^<span class="(tag|prog)/.test(x) ? SEP : '') + x).join('')}</span>` : ''}</span>`;
}
const cstyle = (k) => `--c:${COURSES[k] ? `var(--${k})` : 'var(--any)'}`;
const timeHTML = (p) => (hasTime(p) ? `<span class="mono">${fmtSpan(p.start, p.start + partMins(p))}</span>` : '');
const fracHTML = (x) => (x.of > 1 ? `<span class="num">${x.n}/${x.of}</span>` : '');

// One goal on one day: a tick box, the goal, and that day's note.
function partHTML(x, week, opts = {}) {
  const { goal: g, part: p } = x;
  const wt = store.state.ticks[week] || {};
  const done = partDone(wt, g, p);
  const task = findTask(store.state.plan, g.taskId);
  const soon = task && hasDue(task) && !taskDone(tticks(), task) && daysBetween(clock().today, task.due) <= 6;
  const extra = [fracHTML(x), timeHTML(p), opts.late && !done ? `<span class="tag late">${opts.from != null ? esc(short(opts.from)) : 'late'}</span>` : '', soon ? dueInTag(task) : ''];
  return `<li class="part${done ? ' done' : ''}" style="${cstyle(g.course)}"${opts.drag ? ` data-drag="part" data-id="${esc(p.id)}"` : ''}>
    ${opts.drag ? GRIP : ''}
    <input type="checkbox" class="check" id="chk-${esc(p.id)}" data-act="tick" data-week="${esc(week)}" data-item="${esc(p.id)}" data-goal="${esc(g.id)}"${done ? ' checked' : ''} aria-label="${esc(fullTitle(g))}${partNote(p) ? ', ' + esc(partNote(p)) : ''}">
    <button type="button" class="part-body" data-act="open-goal" data-id="${esc(g.id)}" data-part="${esc(p.id)}">
      ${nameHTML(g, p, extra)}
    </button>
    ${opts.move && !done ? `<button type="button" class="btn small-btn" data-act="part-today" data-id="${esc(p.id)}">To today</button>` : ''}
  </li>`;
}

function goalHTML(g, week, opts = {}) {
  const s = store.state;
  const wt = s.ticks[week] || {};
  const done = goalDone(wt, g);
  const loose = !g.parts.length && !done;
  const task = findTask(s.plan, g.taskId);
  const closed = task && notOpen(task, clock().today);
  const extra = [done ? '<span class="tag ok">done</span>' : closed ? `<span class="tag opens">${esc(opensLabel(task, clock().today))}</span>` : loose ? '<span class="tag warn">no day yet</span>' : '', task && !taskDone(tticks(), task) ? (hasDue(task) ? dueInTag(task) : '') + progHTML(task) : ''];
  return `<li class="goal${done ? ' done' : ''}${loose ? ' loose' : ''}" style="${cstyle(g.course)}"${opts.drag ? ` data-drag="goal" data-id="${esc(g.id)}"` : ''}>
    ${opts.drag ? GRIP : ''}
    <div class="goal-main">
      <button type="button" class="goal-body" data-act="open-goal" data-id="${esc(g.id)}">
        ${nameHTML(g, null, extra, repeatOf(s.plan, g) ? ICON_REPEAT : '')}
      </button>
      ${dotsHTML(g, wt)}
    </div>
    ${task && opts.drag ? sameDaysBtn(task, week, g) || handInBtn(task) : ''}
  </li>`;
}

// On next week: copy this week's plan across, same days, times and lengths, nothing ticked.
function copyWeekHTML(next) {
  const s = store.state;
  const from = addDays(next, -7);
  // Homework that's handed in, or due before next week, doesn't come across.
  const src = weekGoals(s.plan, from).filter((g) => { const t = findTask(s.plan, g.taskId); return !g.taskId || (t && dueBy(t) >= next && !taskDone(tticks(), t)); });
  if (!src.length) return '';
  const placed = weekGoals(s.plan, next).filter((g) => g.parts.length).length;
  if (ui.confirm === 'copy-week') {
    return `<section class="card callout"><h2>Copy this week’s plan?</h2>
      <p class="small">${plural(placed, 'goal')} already ${placed === 1 ? 'has' : 'have'} days next week. Goals that are in both weeks get this week’s days and times instead. Goals only in next week stay as they are.</p>
      <div class="row"><button type="button" class="btn primary" data-act="copy-week-go">Copy and replace</button><button type="button" class="btn ghost" data-act="cancel-confirm">Cancel</button></div></section>`;
  }
  return `<section class="card copyrow"><div class="grow"><h2>Same as this week?</h2>
      <p class="small muted">Copies ${plural(src.length, 'goal')} with the same days, times and lengths. Nothing comes across ticked.</p></div>
    <button type="button" class="btn" data-act="${placed ? 'confirm' : 'copy-week-go'}" data-key="copy-week">Copy this week</button></section>`;
}

// Goals from last week that weren't finished: move what's left into this week, or drop it.
function leftoversHTML() {
  const s = store.state;
  const { week } = clock();
  const prev = addDays(week, -7);
  const left = weekGoals(s.plan, prev).filter((g) => !g.taskId && !goalDone(s.ticks[prev], g));
  if (!left.length) return '';
  return `<section class="card alert"><div class="card-head"><h2>${ICON_FLAG}Left from last week</h2><span class="small muted">${plural(left.length, 'goal')}</span></div>
    <ul class="list">${left.map((g) => {
      const n = g.parts.filter((p) => partDone(s.ticks[prev], g, p)).length;
      return `<li class="named" style="${cstyle(g.course)}"><div class="grow">${nameHTML(g, null, [`<span>${g.parts.length ? `${n} of ${plural(g.parts.length, 'day')} done` : 'never placed on a day'}</span>`])}</div>
        <div class="row tight"><button type="button" class="btn small-btn" data-act="goal-carry" data-id="${esc(g.id)}">Move to this week</button>
        <button type="button" class="btn ghost" data-act="goal-drop" data-id="${esc(g.id)}">Drop</button></div></li>`;
    }).join('')}</ul></section>`;
}

// ---------- Homework ----------
// Homework lives outside the weeks until it's handed in. Each week it's worked on, it's
// added to that week as a goal and put on days like any other.
const tticks = () => store.state.ticks[TASKS] || {};
const qOptions = (cur) => Array.from({ length: MAX_QUESTIONS + 1 }, (_, n) => `<option value="${n}"${n === cur ? ' selected' : ''}>${n ? plural(n, 'question') : 'No checklist'}</option>`).join('');
const weekName = (w) => { const { week } = clock(); return w === week ? 'This week' : w === addDays(week, 7) ? 'Next week' : `Week of ${fmtShortDate(w)}`; };

function dueTag(t) {
  if (!hasDue(t)) return '<span class="tag">no due date</span>';
  const { today } = clock();
  const n = daysBetween(today, t.due);
  return `<span class="tag due${n < 0 ? ' late' : n <= 2 ? ' warn' : ''}">${esc(dueLabel(t.due, today))}</span>`;
}
function progHTML(t) {
  const pr = taskProgress(tticks(), t);
  if (!pr.of) return '';
  return `<span class="prog" role="img" aria-label="${pr.done} of ${pr.of} questions done"><i style="width:${Math.round(pr.done / pr.of * 100)}%"></i></span><span class="num small muted">${pr.done}/${pr.of}</span>`;
}
const warnsHTML = (warns) => (warns.length ? `<span class="warns">${warns.map((w) => `<span class="warn-text small">${ICON_WARN}${esc(w.text)}</span>`).join('')}</span>` : '');

// "due in 3 days", "due tomorrow", "due today", "2 days late", "no due date".
function dueIn(t) {
  if (!hasDue(t)) return 'no due date';
  const n = daysBetween(clock().today, t.due);
  if (n < 0) return n === -1 ? '1 day late' : `${-n} days late`;
  if (n === 0) return 'due today';
  if (n === 1) return 'due tomorrow';
  return n <= 20 ? `due in ${n} days` : `due ${fmtShortDate(t.due)}`;
}
function dueInTag(t) {
  if (!hasDue(t)) return '<span class="tag">no due date</span>';
  const n = daysBetween(clock().today, t.due);
  return `<span class="tag due${n < 0 ? ' late' : n <= 2 ? ' warn' : ''}">${esc(dueIn(t))}</span>`;
}

// "opens in 12 days", "opens tomorrow".
function opensIn(t) {
  const n = daysBetween(clock().today, t.opens);
  return n === 1 ? 'opens tomorrow' : n <= 6 ? opensLabel(t, clock().today) : `opens ${fmtShortDate(t.opens)} (in ${n} days)`;
}

// The weeks a homework is in, with the days it's on: "This week · Su Th".
function hwWeeksHTML(t) {
  const s = store.state;
  const gs = taskGoals(s.plan, t).sort((a, b) => (a.week < b.week ? -1 : 1));
  if (!gs.length) return '<span class="hw-weeks muted">Not in a week yet</span>';
  return `<span class="hw-weeks">${gs.map((g) => {
    const wt = s.ticks[g.week] || {};
    const days = sortedParts(g).map((p) => `<span class="${partDone(wt, g, p) ? 'd-done' : ''}">${two(p.day)}</span>`).join(' ');
    return `<span class="wkchip"><b>${esc(weekName(g.week))}</b>${days ? ` ${days}` : ' <span class="muted">no days</span>'}</span>`;
  }).join('')}</span>`;
}

// One homework card: course strip, title, when it's due, questions done, the weeks it's in,
// and what to do next (hand in, add to the week, or put it on last time's days).
function hwCardHTML(t) {
  const s = store.state;
  const tt = tticks();
  const done = taskDone(tt, t);
  const pr = taskProgress(tt, t);
  const warns = done ? [] : taskWarnings(s.plan, s.ticks, t, clock().today);
  const w = planWeek();
  const g = s.plan.goals.find((x) => x.id === taskGoalId(t.id, w) && !x.deleted);
  const closed = !done && notOpen(t, clock().today);
  let act = '';
  if (!done) {
    act = handInBtn(t);
    if (!act && !g && dueBy(t) >= w && opensBy(t, w)) act = `${sameDaysBtn(t, w)}<button type="button" class="btn small-btn" data-act="task-week" data-id="${esc(t.id)}" data-week="${esc(w)}">Add to ${esc(weekName(w).toLowerCase())}</button>`;
    else if (!act && g && !g.parts.length) act = sameDaysBtn(t, w, g) || `<button type="button" class="btn small-btn" data-act="open-goal" data-id="${esc(g.id)}" data-focus="days">Pick days</button>`;
  }
  return `<li class="hwcard${done ? ' done' : ''}${closed ? ' upcoming' : ''}" style="${cstyle(t.course)}">
    <button type="button" class="hw-body" data-act="open-task" data-id="${esc(t.id)}">
      ${nameHTML(t, null, [done ? `<span class="tag ok">${doneWord(t)}</span>` : closed ? `<span class="tag opens">${esc(opensIn(t))}</span>${hasDue(t) ? dueInTag(t) : ''}` : dueInTag(t)])}
      ${pr.of ? `<span class="hw-prog"><span class="prog" aria-hidden="true"><i style="width:${Math.round(pr.done / pr.of * 100)}%"></i></span><span class="num">${pr.done}/${pr.of}</span><span class="muted">questions done</span></span>` : ''}
      ${hwWeeksHTML(t)}
      ${warnsHTML(warns)}
    </button>
    ${act ? `<div class="hw-act row">${act}</div>` : ''}
  </li>`;
}

// "Move to next week", for a goal of this week that isn't done. Homework due before next week
// can't move, and says why. Homework due during next week says where its later days go.
function moveHTML(g) {
  const s = store.state;
  const { week, today } = clock();
  if (g.week !== week || goalDone(s.ticks[week], g)) return '';
  const next = addDays(week, 7);
  const t = findTask(s.plan, g.taskId);
  if (t && taskDone(tticks(), t)) return '';
  const on = t && hasDue(t) ? `${DAY_NAMES[dowOf(t.due)]} ${fmtShortDate(t.due)}` : '';
  if (!canMove(s.plan, g, next)) {
    return on && t.due < next ? `<p class="small muted">${t.due < today ? `It was due ${esc(on)}` : `It’s due ${esc(on)}`}, so it can’t move to next week. If the deadline changed, edit the due date${ui.sheet?.taskId ? '' : ' in Homework'} first.</p>` : '';
  }
  const wt = s.ticks[week] || {};
  const last = lastDay(t, next);
  const late = g.parts.filter((p) => !partDone(wt, g, p) && p.day > last).sort((a, b) => a.day - b.day);
  return `<div class="field"><button type="button" class="btn" data-act="goal-next" data-id="${esc(g.id)}">Move to next week</button>
    ${late.length ? `<p class="small muted">It’s due ${esc(on)}, so ${esc(andList(late.map((p) => DAY_NAMES[p.day])))} will go on ${DAY_NAMES[last]} instead.</p>` : ''}</div>`;
}

// On Today: homework due within two weeks, or needing attention. All of it is in the Homework tab.
function dueSoonHTML() {
  const s = store.state;
  const { today } = clock();
  const open = openTasks(s.plan, tticks()).filter((t) => !notOpen(t, today) && ((hasDue(t) && daysBetween(today, t.due) <= 14) || taskWarnings(s.plan, s.ticks, t, today).length));
  if (!open.length) return '';
  const warned = open.filter((t) => taskWarnings(s.plan, s.ticks, t, today).length).length;
  return `<section class="card"><div class="card-head"><h2>Homework due soon</h2><span class="small ${warned ? 'warn-text' : 'muted'}">${warned ? `${warned} need${warned === 1 ? 's' : ''} attention` : `${open.length} open`}</span></div>
    <ul class="hwlist">${open.map(hwCardHTML).join('')}</ul>
    <div class="row"><a class="btn ghost" href="#homework">All homework</a></div>
  </section>`;
}

// The Homework tab: open homework by due date (none last), then the handed in, folded.
function viewHomework() {
  const s = store.state;
  const { today } = clock();
  const tt = tticks();
  const all = openTasks(s.plan, tt);
  // Not open yet: on its own shelf, soonest to open first.
  const upcoming = all.filter((t) => notOpen(t, today)).sort((a, b) => (a.opens < b.opens ? -1 : a.opens > b.opens ? 1 : 0));
  const open = all.filter((t) => !notOpen(t, today));
  const done = allTasks(s.plan).filter((t) => taskDone(tt, t)).sort((a, b) => (taskEnd(s.plan, a) < taskEnd(s.plan, b) ? 1 : -1));
  const warned = open.filter((t) => taskWarnings(s.plan, s.ticks, t, today).length).length;
  let h = headerHTML('Homework', open.length ? `${open.length} open${warned ? ` · ${warned} need${warned === 1 ? 's' : ''} attention` : ''}${upcoming.length ? ` · ${upcoming.length} upcoming` : ''}` : upcoming.length ? `Nothing open · ${upcoming.length} upcoming` : 'Nothing open');
  h += open.length ? `<ul class="hwlist cards">${open.map(hwCardHTML).join('')}</ul>`
    : upcoming.length ? '' : '<section class="card"><p class="small muted">Tap + to add homework when it’s published, with its due date. It stays here until you hand it in. Add it to each week you work on it, then put it on days in Plan.</p></section>';
  if (upcoming.length) {
    h += `<div class="shelf-head"><h2>Upcoming</h2><span class="small muted">joins the week it opens</span></div>
      <ul class="hwlist cards">${upcoming.map(hwCardHTML).join('')}</ul>`;
  }
  if (done.length) {
    const fold = ui.doneOpen;
    h += `<section class="card fold${fold ? ' open' : ''}"><div class="bar-row">
      <button type="button" class="bar-hit" data-act="done-toggle" aria-expanded="${fold}" aria-label="Handed in, ${done.length}. ${fold ? 'Hide' : 'Show'}"></button>
      <span class="bar-t"><span><b>Handed in</b> <span class="muted num">${done.length}</span></span></span>
      <span class="chev">${ICON_DOWN}</span></div></section>`;
    if (fold) h += `<ul class="hwlist cards">${done.map(hwCardHTML).join('')}</ul>`;
  }
  return h;
}

// Q1, Q2… buttons. Shown in the homework sheet and in the sheet of each week's goal for it.
function questionsHTML(t) {
  const tt = tticks();
  const pr = taskProgress(tt, t);
  if (!pr.of) return '';
  return `<div class="field"><span>Questions · ${pr.done} of ${pr.of} done</span><div class="qgrid" role="group" aria-label="Questions">${Array.from({ length: pr.of }, (_, i) => {
    const on = !!tt[qKey(t, i + 1)]?.done;
    return `<button type="button" class="seg" data-act="task-q" data-id="${esc(t.id)}" data-q="${i + 1}" aria-pressed="${on}" aria-label="Question ${i + 1}${on ? ', done' : ''}">Q${i + 1}</button>`;
  }).join('')}</div></div>`;
}

function taskSheetHTML(t) {
  const s = store.state;
  const { today, week } = clock();
  const tt = tticks();
  const done = taskDone(tt, t);
  const id = esc(t.id);
  const pr = taskProgress(tt, t);
  const warns = done ? [] : taskWarnings(s.plan, s.ticks, t, today);
  const sessions = taskGoals(s.plan, t).sort((a, b) => (a.week < b.week ? -1 : 1));
  const adds = done ? [] : [week, addDays(week, 7)].filter((w) => dueBy(t) >= w && opensBy(t, w) && !sessions.some((g) => g.week === w));
  const del = ui.confirm === 'del-task'
    ? `<button type="button" class="btn danger" data-act="task-delete" data-id="${id}">Delete homework</button><button type="button" class="btn ghost" data-act="cancel-confirm">Keep</button>`
    : '<button type="button" class="btn ghost danger" data-act="confirm" data-key="del-task">Delete</button>';
  return `<div class="scrim" data-act="sheet-close"></div>
  <section class="sheet" role="dialog" aria-modal="true" aria-label="Homework">
    <div class="card-head"><p class="label">Homework · ${esc(done ? doneWord(t) : notOpen(t, today) ? opensLabel(t, today) : dueLabel(t.due, today))}</p><button type="button" class="btn primary" data-act="sheet-close">Done</button></div>
    <label class="field"><span>Homework</span><input type="text" id="ts-title" data-act="task-title" data-id="${id}" value="${esc(t.title)}" autocomplete="off"></label>
    <div class="row">
      <label class="field"><span>Due</span>${hasDue(t) ? `<input type="date" id="ts-due" data-act="task-due" data-id="${id}" value="${esc(t.due)}">` : '<div class="nodue">No due date</div>'}</label>
      <label class="field"><span>Questions</span><select id="ts-q" data-act="task-qn" data-id="${id}">${qOptions(pr.of)}</select></label>
    </div>
    ${done ? '' : `<label class="toggle"><input type="checkbox" id="ts-nodue" data-act="task-nodue" data-id="${id}"${hasDue(t) ? '' : ' checked'}> No due date</label>`}
    ${done ? '' : notOpen(t, today) ? `<div class="row between"><label class="field"><span>Opens on</span><input type="date" id="ts-opens" data-act="task-opens" data-id="${id}" value="${esc(t.opens)}"></label>
      <button type="button" class="btn ghost" data-act="task-open-now" data-id="${id}">It’s open now</button></div>`
      : sessions.length ? '' : `<button type="button" class="btn ghost" data-act="task-later" data-id="${id}">Opens later?</button>`}
    <label class="field"><span>Course</span><select id="ts-course" data-act="task-course" data-id="${id}">
      <option value="">General</option>${TRACKED.map((k) => `<option value="${k}"${k === t.course ? ' selected' : ''}>${esc(COURSES[k].name)}</option>`).join('')}</select></label>
    ${warnsHTML(warns)}
    ${questionsHTML(t)}
    <div class="field"><span>Worked on</span>
      ${sessions.length ? `<ul class="list">${sessions.map((g) => {
        const wt = s.ticks[g.week] || {};
        const days = sortedParts(g).map((p) => `${short(p.day)}${partDone(wt, g, p) ? ' ✓' : ''}`);
        return `<li style="align-items:center"><div class="grow"><b class="small">${esc(weekName(g.week))}</b><div class="small muted">${days.length ? esc(days.join(', ')) : 'not on a day yet'}</div></div>
          ${g.week >= week ? `<button type="button" class="btn ghost" data-act="open-goal" data-id="${esc(g.id)}">Days</button>` : ''}</li>`;
      }).join('')}</ul>` : '<p class="small muted">Not in any week yet.</p>'}
      ${adds.length ? `<div class="row">${adds.map((w) => `<button type="button" class="btn" data-act="task-week" data-id="${id}" data-week="${esc(w)}">${sessions.some((g) => g.week === week) ? 'Also add to' : 'Add to'} ${esc(weekName(w).toLowerCase())}</button>`).join('')}</div>` : ''}
    </div>
    ${sessions.filter((g) => g.week === week).map(moveHTML).join('')}
    <div class="row between">
      <button type="button" class="btn${!done && pr.of && !pr.left ? ' primary' : ''}" data-act="task-done" data-id="${id}">${hasDue(t) ? (done ? 'Not handed in yet' : 'Mark handed in') : (done ? 'Not finished yet' : 'Mark finished')}</button>
      <div class="row tight">${del}</div>
    </div>
  </section>`;
}

function viewToday() {
  const s = store.state;
  const { today, dow, week } = clock();
  const wt = s.ticks[week] || {};
  const goals = weekGoals(s.plan, week);
  const timeline = ui.todayView === 'time';
  let h = headerHTML(DAY_NAMES[dow], fmtShortDate(today), `<div class="switch icons" role="group" aria-label="View">
    <button type="button" aria-pressed="${!timeline}" aria-label="List" data-act="today-view" data-v="list">${ICON_LIST}</button>
    <button type="button" aria-pressed="${timeline}" aria-label="Timeline" data-act="today-view" data-v="time">${ICON_CLOCK}</button></div>`);
  h += weekProgHTML(week, 'this week');
  if (ui.sync === 'auth') h += `<section class="card alert bad"><h2>${ICON_WARN}App key rejected</h2><p class="small">The server didn’t accept this device’s key. Check APP_KEY in Cloudflare, or sign out in Settings and enter it again.</p></section>`;

  // Today's parts come first, then what's behind, then the day's classes.
  const parts = dayParts(s.plan, week, dow);
  const done = parts.filter((x) => partDone(wt, x.goal, x.part)).length;
  const d = s.plan.days[dow];
  if (timeline) h += dayTimelineHTML(week, dow, 'Today');
  else h += `<section class="card" data-drop="day" data-day="${dow}"><div class="card-head"><h2>Today</h2><span class="num small muted">${parts.length ? `${done}/${parts.length}` : esc(d.hours)}</span></div>
    ${parts.length ? `<ul class="parts">${parts.map((x) => partHTML(x, week, { drag: parts.length > 1 })).join('')}</ul>`
      : `<p class="small muted">${goals.length ? 'Nothing is placed on today.' : 'No goals for this week yet.'}</p>
         <div class="row"><button type="button" class="btn" data-act="plan-open" data-which="this">${goals.length ? 'Open the plan' : 'Plan this week'}</button></div>`}
  </section>`;

  h += behindHTML(week, dow);
  if (!timeline) h += classesHTML(d);

  if (dow === 6) {
    const next = addDays(week, 7);
    const left = planningLeft(s.plan, s.ticks[next], next);
    const toPlan = tasksToPlan(s.plan, tticks(), next);
    if (left.unplaced || !left.goals || toPlan.length) {
      const lines = [];
      if (left.unplaced) lines.push(`${plural(left.unplaced, 'goal')} for ${weekRange(next)} ${left.unplaced === 1 ? 'isn’t' : 'aren’t'} on a day yet.`);
      else if (!left.goals) lines.push(`No goals for ${weekRange(next)} yet.`);
      if (toPlan.length) lines.push(`Due soon and not in next week: ${andList(toPlan.map((t) => `${fullTitle(t)} (${dueLabel(t.due, today)})`))}.`);
      h += `<section class="card callout"><h2>Plan next week</h2>
        <p class="small">${esc(lines.join(' '))}</p>
        <div class="row"><button type="button" class="btn primary" data-act="plan-open" data-which="next">Plan next week</button></div></section>`;
    }
  }

  h += leftoversHTML();

  const loose = unplacedGoals(s.plan, wt, week);
  if (loose.length) {
    h += `<section class="card alert"><div class="card-head"><h2>${ICON_WARN}Not on any day</h2><span class="small muted">${plural(loose.length, 'goal')}</span></div>
      <p class="small">${esc(andList(loose.map((g) => fullTitle(g))))}</p>
      <div class="row"><button type="button" class="btn" data-act="plan-open" data-which="this">Put ${loose.length === 1 ? 'it' : 'them'} on a day</button></div></section>`;
  }

  h += dueSoonHTML();
  return h;
}

// A thin bar under the header: "5 of 14 parts done this week".
function weekProgHTML(w, label) {
  const s = store.state;
  const wt = s.ticks[w] || {};
  let n = 0, done = 0;
  for (const g of weekGoals(s.plan, w)) for (const p of g.parts) { n++; if (partDone(wt, g, p)) done++; }
  if (!n) return '';
  const text = `${done} of ${plural(n, 'part')} done ${label}`;
  return `<div class="wkprog"><div class="wkprog-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${n}" aria-valuenow="${done}" aria-label="${esc(text)}"><i style="width:${(done / n * 100).toFixed(1)}%"></i></div><span class="num">${esc(text)}</span></div>`;
}

// Unticked parts from earlier days, folded into one bar. "Move all to today" moves every one.
function behindHTML(week, dow) {
  const late = lateParts(store.state.plan, store.state.ticks[week] || {}, week, dow);
  if (!late.length) return '';
  const open = ui.behindOpen;
  return `<section class="card alert behind${open ? ' open' : ''}">
    <div class="bar-row">
      <button type="button" class="bar-hit" data-act="behind-toggle" aria-expanded="${open}" aria-label="${late.length} behind from earlier days. ${open ? 'Hide' : 'Show'} them"></button>
      <span class="bar-t" aria-hidden="true">${ICON_WARN}<span><b>${late.length} behind</b> from earlier days</span></span>
      <button type="button" class="btn small-btn" data-act="move-all-today">Move all to today</button>
      <span class="chev" aria-hidden="true">${ICON_DOWN}</span>
    </div>
    ${open ? `<ul class="parts">${late.map((x) => partHTML(x, week, { late: true, from: x.part.day, move: true })).join('')}</ul>` : ''}
  </section>`;
}

// Today's classes: the first two, then "+ N more".
function classesHTML(d) {
  if (!d.classes.length) return '';
  const all = ui.classesOpen || d.classes.length <= 2;
  const shown = all ? d.classes : d.classes.slice(0, 2);
  return `<section class="card classes-card"><div class="card-head"><h2>Classes</h2><button type="button" class="btn ghost" data-act="edit-classes">Edit</button></div>
    <ul class="classes">${shown.map((c) => `<li style="${cstyle(c.course)}"><span class="ct">${esc(classSpan(c))}</span>${sw(c.course)}<span>${esc(c.label)}</span></li>`).join('')}</ul>
    ${d.classes.length > 2 ? `<button type="button" class="btn ghost more" data-act="classes-more" aria-expanded="${all}">${all ? 'Show fewer' : `+ ${d.classes.length - 2} more`}</button>` : ''}
  </section>`;
}

// Every part behind from earlier days goes on today, in one change. A goal already on today
// gets its parts joined into today's (like dragging it there), and a ticked day that gains
// work isn't done any more.
function moveAllToday() {
  const s = store.state;
  const { week, dow } = clock();
  const wt = s.ticks[week] || {};
  const late = lateParts(s.plan, wt, week, dow);
  if (!late.length) return;
  const untick = new Set();
  const now = Date.now();
  commitPlan((p) => {
    late.forEach((x, i) => {
      const f = findPart(p, x.part.id);
      if (!f) return;
      const { g, p: part } = f;
      const there = g.parts.find((q) => q.day === dow && q.id !== part.id);
      if (!there) { part.day = dow; part.at = now + i; return; }
      if (part.note && part.note !== there.note) there.note = there.note ? `${there.note} · ${part.note}`.slice(0, 120) : part.note;
      const qs = [...new Set([...(there.qs || []), ...(part.qs || [])])].sort((a, b) => a - b);
      if (qs.length) there.qs = qs;
      g.parts = g.parts.filter((q) => q.id !== part.id);
      if (wt[there.id]?.done) untick.add(there.id);
    });
  });
  if (untick.size) commit(...[...untick].map((id) => tickOp(week, id, false)));
  ui.behindOpen = false;
  toast(`${plural(late.length, 'part')} moved to today`);
}

function viewPlan() {
  const s = store.state;
  const { today, dow, week } = clock();
  const which = planWhich();
  const w = planWeek();
  const wt = s.ticks[w] || {};
  const goals = weekGoals(s.plan, w);
  const usual = goals.filter((g) => !g.parts.length && !goalDone(wt, g) && usualDays(s.plan, g).length);
  const loose = unplacedGoals(s.plan, wt, w).length;

  const grid = ui.planView === 'grid';
  let h = headerHTML('Plan', weekRange(w));
  h += weekProgHTML(w, which === 'this' ? 'this week' : 'next week');
  h += `<div class="row viewrow"><div class="switch" role="tablist" aria-label="Week">
    <button type="button" role="tab" aria-selected="${which === 'this'}" data-act="which" data-which="this">This week</button>
    <button type="button" role="tab" aria-selected="${which === 'next'}" data-act="which" data-which="next">Next week</button></div>
    <div class="switch icons" role="group" aria-label="View">
    <button type="button" aria-pressed="${!grid}" aria-label="Day cards" data-act="plan-view" data-v="list">${ICON_LIST}</button>
    <button type="button" aria-pressed="${grid}" aria-label="Week grid" data-act="plan-view" data-v="grid">${ICON_GRID}</button></div></div>`;
  if (which === 'this') h += leftoversHTML();
  else h += copyWeekHTML(w);

  // The week's goals, homework first, ready to drag onto days. The homework list itself lives
  // in the Homework tab; a line points there when some due by then isn't in this week.
  const tt = tticks();
  const ordered = [...goals.filter((g) => g.taskId), ...goals.filter((g) => !g.taskId)];
  const outside = openTasks(s.plan, tt).filter((t) => dueBy(t) >= w && opensBy(t, w) && !goals.some((g) => g.taskId === t.id)).length;
  const headStatus = loose ? `${loose} without a day` : goals.length ? 'all on a day' : '';
  const tray = `<section class="card tray" data-drop="tray">
    <div class="card-head"><h2>Goals</h2><span class="small ${loose ? 'warn-text' : 'muted'}">${esc(headStatus)}</span></div>
    ${ordered.length ? `<ul class="goals">${ordered.map((g) => goalHTML(g, w, { drag: true })).join('')}</ul>` : ''}
    ${outside ? `<a class="hwlink" href="#homework"><span>${plural(outside, 'homework')} not in ${which === 'this' ? 'this' : 'next'} week</span><span class="hwlink-go">Homework ›</span></a>` : ''}
    ${goals.length ? tipHTML(grid) : '<p class="small muted">Tap + to add what you want done this week, and pick its days there or drag it to them later.</p>'}
    ${usual.length ? `<div class="row"><button type="button" class="btn" data-act="usual">Put ${usual.length === 1 ? 'the repeating goal' : `${usual.length} repeating goals`} on ${usual.length === 1 ? 'its' : 'their'} usual days</button></div>` : ''}
    ${grid ? '<div class="row end"><button type="button" class="btn ghost" data-act="goals-toggle">Hide goals</button></div>' : ''}
  </section>`;

  if (grid) {
    // The week grid needs the room, so the goals fold into one line until asked for.
    const untimed = goals.reduce((n, g) => n + g.parts.filter((p) => !hasTime(p) && !partDone(wt, g, p)).length, 0);
    const status = !goals.length ? 'none yet' : loose ? `${loose} without a day` : untimed ? `${untimed} without a time` : 'all have a time';
    h += ui.goalsOpen || !goals.length ? tray
      : `<button type="button" class="card goalsbar" data-act="goals-toggle" aria-expanded="false"><span class="gb-t"><b>Goals</b><span class="small ${loose ? 'warn-text' : 'muted'}">${goals.length} this week · ${status}</span></span>${ICON_DOWN}</button>`;
    if (ui.planDay != null) {
      const d = ui.planDay;
      h += `<div class="row between"><button type="button" class="btn" data-act="plan-day-back">‹ Week</button>
        <div class="row tight"><button type="button" class="btn" data-act="plan-day" data-day="${(d + 6) % 7}" aria-label="Previous day"${d === 0 ? ' disabled' : ''}>‹</button>
        <button type="button" class="btn" data-act="plan-day" data-day="${(d + 1) % 7}" aria-label="Next day"${d === 6 ? ' disabled' : ''}>›</button></div></div>`;
      h += dayTimelineHTML(w, d, `${DAY_NAMES[d]} <span class="small muted">${esc(fmtShortDate(addDays(w, d)))}</span>${addDays(w, d) === today ? ' <span class="tag now">today</span>' : ''}`);
    } else h += weekGridHTML(w);
  } else {
    h += tray;
    const dayCard = (d, i) => {
      const date = addDays(w, i);
      const parts = dayParts(s.plan, w, i);
      const isToday = date === today;
      const past = which === 'this' && i < dow;
      const name = `${DAY_NAMES[i]} <span class="day-date">${esc(fmtShortDate(date))}</span>${isToday ? ' <span class="tag now">today</span>' : ''}`;
      // A free day is one slim line. It still takes drops.
      if (!parts.length) return `<section class="card day free${isToday ? ' today' : ''}" data-drop="day" data-day="${i}" aria-label="${DAY_NAMES[i]}, free"><p><b>${name}</b> <span class="muted">· free</span></p></section>`;
      return `<section class="card day${isToday ? ' today' : ''}" data-drop="day" data-day="${i}" aria-label="${DAY_NAMES[i]}">
        <div class="card-head"><h2>${name}</h2><span class="small muted">${esc(d.hours)}</span></div>
        <ul class="parts">${parts.map((x) => partHTML(x, w, { drag: true, late: past })).join('')}</ul>
      </section>`;
    };
    // On this week, the days before today fold into one row.
    const fold = which === 'this' ? dow : 0;
    if (fold) {
      const late = lateParts(s.plan, wt, w, dow).length;
      const open = ui.earlierOpen;
      h += `<section class="card fold${open ? ' open' : ''}"><div class="bar-row">
        <button type="button" class="bar-hit" data-act="earlier-toggle" aria-expanded="${open}" aria-label="Earlier this week, ${fold > 1 ? `${DAY_NAMES[0]} to ${DAY_NAMES[fold - 1]}` : DAY_NAMES[0]}${late ? `, ${late} late` : ''}. ${open ? 'Hide' : 'Show'}"></button>
        <span class="bar-t"><span><b>Earlier this week</b> <span class="muted">(${fold > 1 ? `${short(0)}–${short(fold - 1)}` : short(0)})</span></span></span>
        ${late ? `<span class="tag late">${late} late</span>` : ''}
        <span class="chev">${ICON_DOWN}</span></div></section>`;
      if (open) h += s.plan.days.slice(0, fold).map(dayCard).join('');
    }
    h += s.plan.days.map((d, i) => (i < fold ? '' : dayCard(d, i))).join('');
  }

  // Shown only while dragging: a strip of days pinned to the bottom, so any day is one move away.
  h += `<div class="dock" aria-hidden="true">
    <div class="dock-off" data-drop="tray">Take it off this day</div>
    <div class="dock-days">${s.plan.days.map((d, i) => {
      const n = dayParts(s.plan, w, i).length;
      return `<div class="dock-day${addDays(w, i) === today ? ' today' : ''}" data-drop="day" data-day="${i}"><b>${two(i)}</b><span>${n || ''}</span></div>`;
    }).join('')}</div></div>`;
  return h;
}

// ---------- Timetable ----------
// Classes and the goal parts that have a time, drawn by the hour. One day (Today, or a day
// opened from the week grid) or the whole week side by side.
const SNAP = 15;                 // dragging and resizing move in quarter hours
const PM_DAY = 56 / 60;          // pixels per minute in a day's timeline
const PM_WEEK = 40 / 60;         // and in the week grid
const codeOf = (g) => COURSES[g.course]?.short || g.title.trim().slice(0, 4);
// Course code on the first line, what the goal is (and its questions) under it.
// Class kinds are shortened so they fit a phone-width column: "lecture" -> "Lec".
const CLASS_ABBR = { lecture: 'Lec', lectures: 'Lec', tutorial: 'Tut', tutorials: 'Tut', session: 'Sess', recitation: 'Rec', workshop: 'Wksp', laboratory: 'Lab', lab: 'Lab', seminar: 'Sem', exam: 'Exam', quiz: 'Quiz', homework: 'HW', assignment: 'HW' };
const abbr = (t) => t.replace(/[A-Za-z]+/g, (w) => CLASS_ABBR[w.toLowerCase()] || w);
function gridLabel(g, p, isClass) {
  const name = abbr(isClass ? bareTitle(g) : nameOf(g, p).main);
  return `${COURSES[g.course] ? `<span class="ev-code">${esc(codeOf(g))}</span>` : ''}<span class="ev-name">${esc(name)}</span>`;
}
const cvar = (k) => (COURSES[k] ? `var(--${k})` : 'var(--any)');

// Everything with a time on one day, with a lane for each so overlapping things sit side by side.
function dayEvents(week, d) {
  const s = store.state;
  const wt = s.ticks[week] || {};
  const { week: thisWeek, dow } = clock();
  const ev = [];
  for (const c of s.plan.days[d].classes) {
    const a = toMin(c.time);
    if (Number.isFinite(a)) ev.push({ kind: 'class', a, end: Math.min(1440, a + classMins(c)), c });
  }
  for (const x of dayParts(s.plan, week, d)) {
    if (!hasTime(x.part)) continue;
    const done = partDone(wt, x.goal, x.part);
    ev.push({ kind: 'goal', a: x.part.start, end: Math.min(1440, x.part.start + partMins(x.part)), x, done, late: !done && week === thisWeek && d < dow });
  }
  // A very short goal is still drawn tall enough to hold its tick box.
  for (const e of ev) e.b = e.kind === 'goal' ? Math.max(e.end, e.a + 30) : e.end;
  ev.sort((p, q) => p.a - q.a || q.b - p.b);
  let group = [], lanes = [], end = -1;
  const close = () => { for (const e of group) e.of = lanes.length; group = []; lanes = []; };
  for (const e of ev) {
    if (e.a >= end) close();
    let i = lanes.findIndex((t) => t <= e.a);
    if (i < 0) i = lanes.length;
    lanes[i] = e.b; e.lane = i; group.push(e); end = Math.max(end, e.b);
  }
  close();
  return ev;
}

// A day's hours: 8:00 to 20:00, stretched to fit anything outside that, to the hour.
function spanOf(lists) {
  let a = DAY_START, b = DAY_END;
  for (const ev of lists) for (const e of ev) { a = Math.min(a, e.a); b = Math.max(b, e.b); }
  return [Math.floor(a / 60) * 60, Math.min(1440, Math.ceil(b / 60) * 60)];
}

const gutterHTML = (t0, t1, pm) => {
  let h = '';
  for (let m = t0; m < t1; m += 60) h += `<span style="top:${((m - t0) * pm).toFixed(1)}px">${fmtMin(m)}</span>`;
  return `<div class="tl-gutter" style="height:${((t1 - t0) * pm).toFixed(1)}px" aria-hidden="true">${h}</div>`;
};

// One day's column. `mini` is the narrow version used in the week grid.
function colHTML(week, d, ev, t0, t1, pm, mini) {
  const { week: thisWeek, dow } = clock();
  let h = '';
  for (const e of ev) {
    const pos = `top:${((e.a - t0) * pm).toFixed(1)}px;--h:${((e.b - e.a) * pm).toFixed(1)}px;left:${(e.lane / e.of * 100).toFixed(2)}%;--w:${(100 / e.of).toFixed(2)}%`;
    const size = `${e.b - e.a < 45 ? ' short' : ''}${e.of > 1 ? ' narrow' : ''}`;
    if (e.kind === 'class') {
      const c = e.c;
      h += mini
        ? `<div class="ev cls mini${e.of > 1 ? ' narrow' : ''}" style="${pos};--c:${cvar(c.course)}" aria-label="${esc(c.label)}, ${fmtSpan(e.a, e.end)}">${gridLabel({ title: c.label, course: c.course }, null, true)}</div>`
        : `<div class="ev cls${size}${(e.b - e.a) * pm >= 84 ? ' tall' : ''}" style="${pos};--c:${cvar(c.course)}"><span class="ev-t">${esc(c.label)}</span><span class="ev-h">${fmtSpan(e.a, e.end)}</span></div>`;
      continue;
    }
    const { goal: g, part: p } = e.x;
    const state = `${e.done ? ' done' : ''}${e.late ? ' late' : ''}`;
    const said = `${esc(fullTitle(g))}, ${DAY_NAMES[d]} ${fmtSpan(e.a, e.end)}${e.done ? ', done' : e.late ? ', late' : ''}`;
    if (mini) {
      h += `<div class="ev goal mini${state}${e.of > 1 ? ' narrow' : ''}" data-drag="part" data-id="${esc(p.id)}" style="${pos};--c:${cvar(g.course)}">
        <button type="button" class="ev-body" data-act="open-goal" data-id="${esc(g.id)}" data-part="${esc(p.id)}" aria-label="${said}">${e.done ? ICON_TICK : ''}${gridLabel(g, p)}${e.late ? '<span class="ev-late">late</span>' : ''}</button></div>`;
      continue;
    }
    const nm = nameOf(g, p);
    const sub = [nm.lead, e.x.of > 1 ? `${e.x.n}/${e.x.of}` : '', e.late ? 'late' : ''].filter(Boolean).join(' · ');
    h += `<div class="ev goal${state}${size}" data-drag="part" data-id="${esc(p.id)}" style="${pos};--c:${cvar(g.course)}">
      <input type="checkbox" class="check" data-act="tick" data-week="${esc(week)}" data-item="${esc(p.id)}" data-goal="${esc(g.id)}"${e.done ? ' checked' : ''} aria-label="${said}">
      <button type="button" class="ev-body" data-act="open-goal" data-id="${esc(g.id)}" data-part="${esc(p.id)}">
        <span class="ev-t">${esc(nm.main)}</span>${sub ? `<span class="ev-s">${esc(sub)}</span>` : ''}
      </button>
      <span class="ev-h">${fmtSpan(e.a, e.end)}</span>
      <span class="ev-size" data-resize="${esc(p.id)}" aria-hidden="true"></span>
    </div>`;
  }
  if (week === thisWeek && d === dow) {
    const now = nowLocal().minutes;
    if (now >= t0 && now <= t1) h += `<div class="tl-now" style="top:${((now - t0) * pm).toFixed(1)}px"></div>`;
  }
  return `<div class="tl-col${mini ? ' wk-col' : ''}${week === thisWeek && d === dow ? ' today' : ''}" data-drop="time" data-day="${d}" data-t0="${t0}" data-t1="${t1}" data-pm="${pm}" style="height:${((t1 - t0) * pm).toFixed(1)}px;--hour:${(60 * pm).toFixed(2)}px">${h}</div>`;
}

// The line for "now" creeps down while the app is open.
function moveNowLines() {
  const now = nowLocal().minutes;
  for (const el of document.querySelectorAll('.tl-now')) {
    const col = el.parentElement;
    el.style.top = `${((now - +col.dataset.t0) * +col.dataset.pm).toFixed(1)}px`;
  }
}

// One day by the hour. Parts with no time wait above it, ready to be dragged into a gap.
function dayTimelineHTML(week, d, title) {
  const s = store.state;
  const wt = s.ticks[week] || {};
  const { week: thisWeek, dow } = clock();
  const parts = dayParts(s.plan, week, d);
  const loose = parts.filter((x) => !hasTime(x.part));
  const done = parts.filter((x) => partDone(wt, x.goal, x.part)).length;
  const ev = dayEvents(week, d);
  const [t0, t1] = spanOf([ev]);
  const day = s.plan.days[d];
  return `<section class="card loose" data-drop="untime" data-day="${d}" aria-label="No time yet">
      <div class="card-head"><p class="label">No time yet</p>${loose.length ? '<span class="small muted">Hold and drag into a gap</span>' : ''}</div>
      ${loose.length ? `<ul class="chips">${loose.map((x) => {
        const { goal: g, part: p } = x;
        const isDone = partDone(wt, g, p);
        const late = !isDone && week === thisWeek && d < dow;
        return `<li class="chip${isDone ? ' done' : ''}" style="${cstyle(g.course)}" data-drag="part" data-id="${esc(p.id)}">
          <input type="checkbox" class="check" data-act="tick" data-week="${esc(week)}" data-item="${esc(p.id)}" data-goal="${esc(g.id)}"${isDone ? ' checked' : ''} aria-label="${esc(fullTitle(g))}${partNote(p) ? ', ' + esc(partNote(p)) : ''}">
          <button type="button" class="chip-body" data-act="open-goal" data-id="${esc(g.id)}" data-part="${esc(p.id)}">${nameHTML(g, p, [fracHTML(x), late ? '<span class="tag late">late</span>' : ''])}</button>
        </li>`;
      }).join('')}</ul>`
        : `<p class="small muted">${parts.length ? 'Everything on this day has a time. Drag one back here to take its time off.' : 'No goals on this day yet. Put one here from the Plan screen.'}</p>`}
    </section>
    <section class="card tl-card" aria-label="${DAY_NAMES[d]} by the hour">
      <div class="card-head"><h2>${title}</h2><span class="num small muted">${parts.length ? `${done}/${parts.length}` : ''}</span></div>
      <div class="tl">${gutterHTML(t0, t1, PM_DAY)}${colHTML(week, d, ev, t0, t1, PM_DAY, false)}</div>
      <div class="row between"><span class="small muted">${esc(day.hours)}</span><button type="button" class="btn ghost" data-act="edit-classes" data-day="${d}">Edit classes</button></div>
    </section>`;
}

// The whole week side by side. Tap a day to open it; drag a goal to another hour or day.
function weekGridHTML(w) {
  const s = store.state;
  const wt = s.ticks[w] || {};
  const { today, week: thisWeek, dow } = clock();
  const lists = s.plan.days.map((_, i) => dayEvents(w, i));
  const [t0, t1] = weekSpan(lists);
  const head = s.plan.days.map((_, i) => {
    const date = addDays(w, i);
    return `<button type="button" class="wk-day${date === today ? ' today' : ''}" data-act="plan-day" data-day="${i}" aria-label="${DAY_NAMES[i]} ${esc(fmtShortDate(date))}${date === today ? ', today' : ''}. Open the day"><span>${two(i)}</span><b>${+date.slice(8)}</b></button>`;
  }).join('');
  // Parts with no time: one compact strip per day, a short chip each ("Sig 1/3"), filled in
  // the course color. Late ones get an amber outline, done ones a tick and faded color.
  const untimed = s.plan.days.map((_, i) => dayParts(s.plan, w, i).filter((x) => !hasTime(x.part)));
  const count = untimed.reduce((n, l) => n + l.length, 0);
  const open = ui.looseOpen;
  const loose = untimed.map((list, i) => `<div class="wk-loose" data-drop="untime" data-day="${i}">${list.map((x) => {
    const done = partDone(wt, x.goal, x.part);
    const late = !done && w === thisWeek && i < dow;
    const frac = x.of > 1 ? `<small>${x.n}/${x.of}</small>` : '';
    return `<div class="wk-chip${done ? ' done' : late ? ' late' : ''}" style="${cstyle(x.goal.course)}" data-drag="part" data-id="${esc(x.part.id)}"><button type="button" data-act="open-goal" data-id="${esc(x.goal.id)}" data-part="${esc(x.part.id)}" aria-label="${esc(fullTitle(x.goal))}${partNote(x.part) ? `, ${esc(partNote(x.part))}` : ''}, ${DAY_NAMES[i]}${x.of > 1 ? `, part ${x.n} of ${x.of}` : ''}, no time yet${done ? ', done' : late ? ', late' : ''}">${done ? ICON_TICK : ''}<span>${esc(codeOf(x.goal))}</span>${frac}</button></div>`;
  }).join('')}</div>`).join('');
  return `<section class="card wk" aria-label="Week timetable">
      <div class="wk-row"><span></span>${head}</div>
      ${count ? `<button type="button" class="wk-loose-head" data-act="loose-toggle" aria-expanded="${open}"><span>No time yet <span class="num muted">${count}</span></span><span class="chev${open ? ' up' : ''}">${ICON_DOWN}</span></button>` : ''}
      ${count && open ? `<div class="wk-row wk-strip"><span></span>${loose}</div>` : ''}
      <div class="wk-row">${gutterHTML(t0, t1, PM_WEEK)}${lists.map((ev, i) => colHTML(w, i, ev, t0, t1, PM_WEEK, true)).join('')}</div>
    </section>
    <p class="legend" aria-hidden="true"><span><i class="lg-class"></i>Class</span><span><i class="lg-goal"></i>Goal</span><span><i class="lg-done"></i>Done</span><span><i class="lg-late"></i>Late</span><span><i class="lg-latechip"></i>Late, no time</span></p>`;
}

// The week grid's hours: from the earliest thing in the week to the latest, to the hour.
function weekSpan(lists) {
  let a = Infinity, b = -Infinity;
  for (const ev of lists) for (const e of ev) { a = Math.min(a, e.a); b = Math.max(b, e.b); }
  if (!Number.isFinite(a)) return [Math.floor(DAY_START / 60) * 60, DAY_END];
  return [Math.floor(a / 60) * 60, Math.min(1440, Math.ceil(b / 60) * 60)];
}

// The goal sheet: rename, pick days (more than one splits the goal), a note per day, repeat, delete.
function sheetHTML() {
  if (!ui.sheet) return '';
  if (ui.sheet.add) return addSheetHTML();
  const s = store.state;
  if (ui.sheet.taskId) {
    const t = findTask(s.plan, ui.sheet.taskId);
    if (!t) { ui.sheet = null; return ''; }
    return taskSheetHTML(t);
  }
  const g = findGoal(s.plan, ui.sheet.goalId);
  if (!g || g.deleted) { ui.sheet = null; return ''; }
  const wt = s.ticks[g.week] || {};
  const parts = sortedParts(g);
  const whole = !!wt[g.id]?.done;
  const done = goalDone(wt, g);
  const rep = repeatOf(s.plan, g);
  const task = findTask(s.plan, g.taskId);
  const id = esc(g.id);
  let del;
  if (ui.confirm === 'del-goal' && task) {
    del = `<button type="button" class="btn danger" data-act="goal-delete" data-id="${id}">Take off this week</button><button type="button" class="btn ghost" data-act="cancel-confirm">Keep</button>`;
  } else if (ui.confirm === 'del-goal') {
    del = rep
      ? `<button type="button" class="btn danger" data-act="goal-skip" data-id="${id}">Skip this week only</button><button type="button" class="btn danger" data-act="goal-delete" data-id="${id}">Delete for good</button><button type="button" class="btn ghost" data-act="cancel-confirm">Keep</button>`
      : `<button type="button" class="btn danger" data-act="goal-delete" data-id="${id}">Delete goal</button><button type="button" class="btn ghost" data-act="cancel-confirm">Keep</button>`;
  } else del = `<button type="button" class="btn ghost danger" data-act="confirm" data-key="del-goal">${task ? 'Take off' : 'Delete'}</button>`;
  // A homework session edits the homework's name and course, so every week stays the same.
  const tid = task ? esc(task.id) : id;
  return `<div class="scrim" data-act="sheet-close"></div>
  <section class="sheet" role="dialog" aria-modal="true" aria-label="Goal">
    <div class="card-head"><p class="label">${task ? 'Homework' : 'Goal'} · ${esc(weekRange(g.week))}</p><button type="button" class="btn primary" data-act="sheet-close">Done</button></div>
    <label class="field"><span>Goal</span><input type="text" id="s-title" data-act="${task ? 'task-title' : 'goal-title'}" data-id="${tid}" value="${esc(task ? task.title : g.title)}" autocomplete="off"></label>
    <label class="field"><span>Course</span><select id="s-course" data-act="${task ? 'task-course' : 'goal-course'}" data-id="${tid}">
      <option value="">General</option>${TRACKED.map((k) => `<option value="${k}"${k === (task ? task.course : g.course) ? ' selected' : ''}>${esc(COURSES[k].name)}</option>`).join('')}</select></label>
    <div class="field"><span>Days${parts.length > 1 ? ` · split over ${parts.length}` : ''}</span>
      <div class="daypick" role="group" aria-label="Days for this goal">${DAY_NAMES.map((n, d) =>
        `<button type="button" class="seg" data-act="goal-day" data-id="${id}" data-day="${d}" aria-pressed="${g.parts.some((p) => p.day === d)}" aria-label="${n}"${task && d < firstDay(task, g.week) && !g.parts.some((p) => p.day === d) ? ' disabled' : ''}>${two(d)}</button>`).join('')}</div>
      <p class="small muted">${task && firstDay(task, g.week) > 0 ? `It opens ${DAY_NAMES[dowOf(task.opens)]} ${esc(fmtShortDate(task.opens))}, so earlier days are off. ` : ''}${parts.length ? 'Pick more days to split the goal between them.' : 'Pick one day, or several to split the goal between them.'}</p></div>
    ${task && parts.length > 1 && task.questions ? `<div class="row between"><span class="small muted">Give each day its questions, or</span><button type="button" class="btn" data-act="qs-split" data-id="${id}">Split questions evenly</button></div>` : ''}
    ${parts.map((p) => `<div class="partbox">
      <label class="field"><span>${DAY_NAMES[p.day]}${partDone(wt, g, p) ? ' · done' : ''}</span>
        <input type="text" id="note-${esc(p.id)}" data-act="part-note" data-id="${esc(p.id)}" value="${esc(p.note)}" placeholder="${task && task.questions ? 'Note for this day' : 'Note for this day, like “questions 1–3”'}" autocomplete="off"></label>
      ${task && task.questions ? partQsHTML(g, p, task) : ''}
      <div class="row">
        <label class="field"><span>Starts at</span><input type="time" id="st-${esc(p.id)}" data-act="part-start" data-id="${esc(p.id)}" value="${hasTime(p) ? esc(padTime(fmtMin(p.start))) : ''}"></label>
        <label class="field"><span>For</span><select id="ln-${esc(p.id)}" data-act="part-mins" data-id="${esc(p.id)}">${lenOptions(partMins(p), PART_LENS)}</select></label>
        ${hasTime(p) ? `<button type="button" class="btn ghost" data-act="part-untime" data-id="${esc(p.id)}">No time</button>` : ''}
      </div></div>`).join('')}
    ${task ? `<div class="hwbox">
        <div class="row between"><span class="goal-sub nopad">${taskDone(tticks(), task) ? `<span class="tag ok">${doneWord(task)}</span>` : dueTag(task)}${progHTML(task)}</span>
          <button type="button" class="btn ghost" data-act="open-task" data-id="${tid}">Homework</button></div>
        ${questionsHTML(task)}
        <p class="small muted">Ticking a day means you worked on it. The homework stays open across weeks until you mark it ${hasDue(task) ? 'handed in' : 'finished'}.</p>
      </div>`
      : `<label class="toggle"><input type="checkbox" id="s-rep" data-act="goal-repeat" data-id="${id}"${rep ? ' checked' : ''}> Repeat every week</label>`}
    ${moveHTML(g)}
    <div class="row between">
      <button type="button" class="btn" data-act="goal-whole" data-id="${id}">${done ? 'Mark as not done' : task ? 'Done for this week' : 'Mark the whole goal done'}</button>
      <div class="row tight">${del}</div>
    </div>
  </section>`;
}

// The questions planned for one day of a homework. A question can be on one day only:
// picking it here takes it off another day. Ticked questions show as done.
function partQsHTML(g, p, t) {
  const tt = tticks();
  const mine = new Set(p.qs || []);
  const elsewhere = new Map();
  for (const x of g.parts) if (x.id !== p.id) for (const q of x.qs || []) elsewhere.set(q, short(x.day));
  return `<div class="field"><span>Questions this day${mine.size ? ` · ${esc(qsLabel([...mine]))}` : ''}</span><div class="qgrid" role="group" aria-label="Questions for ${DAY_NAMES[p.day]}">${Array.from({ length: Math.min(MAX_QUESTIONS, t.questions) }, (_, i) => {
    const q = i + 1; const on = mine.has(q); const other = elsewhere.get(q); const done = !!tt[qKey(t, q)]?.done;
    return `<button type="button" class="seg${done ? ' qdone' : ''}${other ? ' qother' : ''}" data-act="part-q" data-id="${esc(p.id)}" data-q="${q}" aria-pressed="${on}" aria-label="Question ${q}${on ? `, on ${DAY_NAMES[p.day]}` : other ? `, on ${other}` : ''}${done ? ', done' : ''}">Q${q}${done ? '<small>done</small>' : other && !on ? `<small>${esc(other)}</small>` : ''}</button>`;
  }).join('')}</div></div>`;
}

// ---------- Classes and hours ----------
const classSpan = (c) => { const a = toMin(c.time); return Number.isFinite(a) ? fmtSpan(a, a + classMins(c)) : c.time; };
const padTime = (t) => (/^\d{1,2}:\d{2}$/.test(t || '') ? t.padStart(5, '0') : '');
const unpadTime = (t) => String(t || '').replace(/^0(\d:)/, '$1');
const defaultLabel = (course) => (COURSES[course] ? `${COURSES[course].name} lecture` : 'Class');

function classFormHTML(f) {
  const isNew = f.id === 'new';
  return `<div class="editbox" data-form="class">
    <div class="row">
      <label class="field"><span>Starts at</span><input type="time" id="c-time" data-act="cf" data-k="time" value="${esc(padTime(f.time))}"></label>
      <label class="field"><span>Length</span><select id="c-mins" data-act="cf" data-k="mins">${lenOptions(+f.mins || 60, CLASS_LENS)}</select></label>
    </div>
    <div class="row">
      <label class="field"><span>Course</span><select id="c-course" data-act="cf" data-k="course">
        ${TRACKED.map((k) => `<option value="${k}"${k === f.course ? ' selected' : ''}>${esc(COURSES[k].name)}</option>`).join('')}
        <option value=""${f.course === '' ? ' selected' : ''}>Other</option></select></label>
    </div>
    <label class="field"><span>Name</span><input type="text" id="c-label" data-act="cf" data-k="label" value="${esc(f.label)}" placeholder="${esc(defaultLabel(f.course))}" autocomplete="off"></label>
    ${f.err ? `<p class="msg err">${esc(f.err)}</p>` : ''}
    <div class="row between">
      <div class="row tight">${isNew ? '' : ui.confirm === 'class-del'
        ? '<button type="button" class="btn danger" data-act="class-delete">Delete class</button><button type="button" class="btn ghost" data-act="cancel-confirm">Keep</button>'
        : '<button type="button" class="btn ghost danger" data-act="confirm" data-key="class-del">Delete</button>'}</div>
      <div class="row tight"><button type="button" class="btn ghost" data-act="class-cancel">Cancel</button><button type="button" class="btn primary" data-act="class-save">${isNew ? 'Add class' : 'Save'}</button></div>
    </div>
  </div>`;
}

function scheduleCardHTML() {
  const s = store.state;
  const d = ui.schedDay ?? clock().dow;
  const day = s.plan.days[d];
  const f = ui.classForm;
  return `<section class="card" id="sched"><h2>Classes and hours</h2>
    <div class="daypick" role="group" aria-label="Day">${DAY_NAMES.map((n, i) =>
      `<button type="button" class="seg" data-act="sched-day" data-day="${i}" aria-pressed="${i === d}" aria-label="${n}">${two(i)}</button>`).join('')}</div>
    <label class="field"><span>${DAY_NAMES[d]} hours</span><input type="text" id="h-hours" data-act="day-hours" data-day="${d}" value="${esc(day.hours)}" placeholder="8:30–20:00" autocomplete="off"></label>
    <p class="label">Classes</p>
    ${day.classes.length ? `<ul class="list">${day.classes.map((c) => f?.id === c.id ? `<li style="display:block">${classFormHTML(f)}</li>` : `<li style="align-items:center">
      <span class="ct mono small muted" style="width:92px;flex:none">${esc(classSpan(c))}</span>${sw(c.course)}<span class="grow">${esc(c.label)}</span>
      <button type="button" class="btn ghost" data-act="class-edit" data-id="${esc(c.id)}">Edit</button></li>`).join('')}</ul>` : '<p class="small muted">No classes on this day.</p>'}
    ${f?.id === 'new' ? classFormHTML(f) : '<div class="row"><button type="button" class="btn" data-act="class-new">Add class</button></div>'}
    <p class="small muted">Classes show on the Today screen and in the timetable, for as long as you set here. Hours are only a reminder for yourself.</p>
  </section>`;
}

function timeField(id, label, value) {
  return `<label class="field"><span>${label}</span><input type="time" id="${id}" step="900" value="${esc(value)}" data-act="reminder-time" data-key="${id.replace('r-', '')}"></label>`;
}

function viewSettings() {
  const s = store.state;
  const r = s.settings.reminders || DEFAULT_SETTINGS.reminders;
  const push = ui.push;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  let pushLine;
  if (DEMO) pushLine = 'This is a preview. Reminders work in the installed app.';
  else if (!s.vapidPublic) pushLine = 'The server has no notification keys yet. Add VAPID_PUBLIC and VAPID_PRIVATE in Cloudflare.';
  else if (!('PushManager' in window)) pushLine = standalone ? 'This browser doesn’t support notifications.' : 'On iPhone, add this app to your Home Screen first, then open it from there to turn on reminders.';
  else if (push === 'on') pushLine = 'Reminders are on for this device.';
  else if (typeof Notification !== 'undefined' && Notification.permission === 'denied') pushLine = 'Notifications are blocked. Allow them in your phone’s settings for this app.';
  else pushLine = 'Reminders are off on this device.';

  const reps = s.plan.repeats || [];
  return headerHTML('Settings', '') + `
    <section class="card"><h2>Reminders</h2>
      <p class="small">${esc(pushLine)}</p>
      <div class="row">
        ${push === 'on'
          ? '<button type="button" class="btn" data-act="push-test">Send a test</button><button type="button" class="btn ghost" data-act="push-off">Turn off on this device</button>'
          : `<button type="button" class="btn primary" data-act="push-on"${DEMO || !s.vapidPublic || !('PushManager' in window) ? ' disabled' : ''}>Turn on reminders</button>`}
      </div>
      ${ui.msgs.push ? `<p class="msg">${esc(ui.msgs.push)}</p>` : ''}
      <div class="row">${timeField('r-morning', 'Morning summary', r.morning)}${timeField('r-evening', 'Evening nudge', r.evening)}</div>
      <div class="row">${timeField('r-weekendMorning', 'Fri–Sat morning', r.weekendMorning)}${timeField('r-weekendEvening', 'Fri–Sat nudge', r.weekendEvening)}</div>
      <label class="toggle"><input type="checkbox" id="r-off" data-act="reminders-off"${r.off ? ' checked' : ''}> Pause all reminders</label>
      <p class="small muted">Israel time, in 15-minute steps. The morning summary lists what’s on today, anything behind, and goals with no day. The evening nudge only comes if something is still open. On Saturday both tell you if next week isn’t planned.</p>
    </section>
    ${scheduleCardHTML()}
    <section class="card"><div class="card-head"><h2>Repeating goals</h2><span class="small muted">${reps.length}</span></div>
      ${reps.length ? `<ul class="list">${reps.map((x) => `<li class="named" style="align-items:center;${cstyle(x.course)}"><div class="grow">${nameHTML(x, null)}</div>
        ${ui.confirm === 'rep-' + x.id
          ? `<button type="button" class="btn danger" data-act="repeat-stop" data-id="${esc(x.id)}">Stop repeating</button><button type="button" class="btn ghost" data-act="cancel-confirm">Keep</button>`
          : `<button type="button" class="btn ghost" data-act="confirm" data-key="rep-${esc(x.id)}">Stop</button>`}</li>`).join('')}</ul>` : '<p class="small muted">None. Tick “Every week” when you add a goal on the Plan screen.</p>'}
      <p class="small muted">These show up as goals every week, ready to put on days. Stopping one keeps the goals already in this week and next.</p>
    </section>
    ${DEMO ? '' : historyHTML()}
    <section class="card"><h2>This device</h2>
      ${DEMO ? `<p class="small">Preview: everything you do here stays in this browser.</p>
        <div class="row">${ui.confirm === 'demo-reset'
          ? '<button type="button" class="btn danger" data-act="demo-reset">Clear the preview</button><button type="button" class="btn ghost" data-act="cancel-confirm">Cancel</button>'
          : '<button type="button" class="btn ghost" data-act="confirm" data-key="demo-reset">Start the preview over</button>'}</div>`
      : `<div class="row"><button type="button" class="btn" data-act="sync-now">Sync now</button>${syncHTML()}</div>
      ${ui.msgs.sync && ui.sync !== 'ok' ? `<p class="msg err">${esc(ui.msgs.sync)}</p>` : ''}
      <div class="row">${ui.confirm === 'signout'
        ? '<button type="button" class="btn danger" data-act="signout">Sign out and clear this device</button><button type="button" class="btn ghost" data-act="cancel-confirm">Cancel</button>'
        : '<button type="button" class="btn ghost" data-act="confirm" data-key="signout">Sign out</button>'}</div>
      <div class="row"><button type="button" class="btn ghost" data-act="copy-key">Copy app key</button></div>
      ${ui.keyShown ? `<div class="keybox"><code>${esc(store.key)}</code></div>` : ''}
      <p class="small muted">You need the app key to connect another device or Claude. Anyone who has it can see and change your plan, so keep it in your password manager.</p>`}
      <p class="small muted">Version ${VERSION}.${DEMO ? '' : ' Your data lives in your Cloudflare database and syncs to every device with the app key.'}</p>
    </section>`;
}

// Earlier versions of the plan, kept by the server before every change. Restoring one brings
// back its goals, homework and classes; ticks and questions done are kept as they are.
function historyHTML() {
  const hst = ui.history;
  const when = (ms) => new Date(ms).toLocaleString('en-GB', { timeZone: 'Asia/Jerusalem', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  let body;
  if (!hst) body = '<div class="row"><button type="button" class="btn" data-act="history-load">Show earlier versions</button></div>';
  else if (hst.loading) body = '<p class="small muted">Loading…</p>';
  else if (hst.err) body = `<p class="msg err">${esc(hst.err)}</p>`;
  else if (!hst.versions.length) body = '<p class="small muted">None yet. From now on, the plan as it was before each change is kept here.</p>';
  else body = `<ul class="list">${hst.versions.map((v) => `<li style="align-items:center"><div class="grow"><b class="small">${esc(when(v.saved))}</b><div class="small muted">${plural(v.goals, 'goal')} · ${v.tasks} homework</div></div>
      ${ui.confirm === 'restore-' + v.id
        ? `<button type="button" class="btn danger" data-act="history-restore" data-id="${v.id}">Restore</button><button type="button" class="btn ghost" data-act="cancel-confirm">Cancel</button>`
        : `<button type="button" class="btn ghost" data-act="confirm" data-key="restore-${v.id}">Restore</button>`}</li>`).join('')}</ul>`;
  return `<section class="card"><h2>Earlier versions</h2>
    <p class="small muted">If goals or homework go missing, bring back the plan as it was. A version is kept before each round of changes (changes within 10 minutes count as one). Ticks and questions done stay as they are now. The current plan is kept here too, so a restore can be undone.</p>
    ${body}</section>`;
}

// ---------- Setup ----------
function viewSetup() {
  const pending = LS.get('sp-pending', null);
  const kb = (name, val) => `<div class="keybox"><div class="row"><span class="mono small">${name}</span><button type="button" class="btn ghost" data-act="copy" data-val="${esc(val)}">Copy</button></div><code>${esc(val)}</code></div>`;
  return `<header class="top"><div><h1>Set up your planner</h1><p class="sub">One-time setup. Takes about five minutes.</p></div></header>
    <section class="card"><h2>First time on any device</h2>
      ${pending ? `
        <p class="small">These three secrets connect the app to your server. Keep this screen open until they’re saved in Cloudflare.</p>
        ${kb('APP_KEY', pending.APP_KEY)}${kb('VAPID_PUBLIC', pending.VAPID_PUBLIC)}${kb('VAPID_PRIVATE', pending.VAPID_PRIVATE)}
        <ol class="steps-list">
          <li>Open the Cloudflare dashboard, then Workers &amp; Pages, then <b>study-planner</b>.</li>
          <li>Go to Settings, then Variables and Secrets, and choose Add.</li>
          <li>Add each of the three above as type <b>Secret</b>, with the exact name shown.</li>
          <li>Deploy, wait about a minute, then come back here.</li>
        </ol>
        <p class="small muted">Save APP_KEY in your password manager too. You’ll need it to connect your laptop.</p>
        <div class="row"><button type="button" class="btn primary" data-act="setup-done">I’ve added them</button><button type="button" class="btn ghost" data-act="setup-regen">Make new keys</button></div>`
      : `<p class="small">Generates your app key and notification keys on this device.</p>
        <div class="row"><button type="button" class="btn primary" data-act="setup-gen">Generate keys</button></div>`}
      ${ui.msgs.setup ? `<p class="msg ${ui.msgs.setupOk ? 'ok' : 'err'}">${esc(ui.msgs.setup)}</p>` : ''}
    </section>
    <section class="card"><h2>Already set up</h2>
      <p class="small">Connecting another device? Enter the APP_KEY you saved.</p>
      <label class="field"><span>App key</span><input type="password" id="k-input" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
      <div class="row end"><button type="button" class="btn" data-act="setup-connect">Connect</button></div>
    </section>`;
}

async function connectWithKey(key, pendingFlow) {
  ui.msgs.setup = 'Checking the server…'; ui.msgs.setupOk = true; render();
  try {
    const h = await fetch('/api/health').then((r) => r.json());
    if (!h.configured) throw new Error('The server doesn’t have APP_KEY yet. Add the secrets, deploy, and try again in a minute.');
    if (pendingFlow && !h.push) throw new Error('APP_KEY is set, but VAPID_PUBLIC or VAPID_PRIVATE is missing.');
    store.key = key;
    await api('/api/state?weeks=1');
  } catch (e) {
    store.key = null;
    ui.msgs.setup = e.status === 401 ? 'That key doesn’t match the APP_KEY on the server.' : e.message;
    ui.msgs.setupOk = false; render(); return;
  }
  LS.set('sp-key', store.key);
  LS.del('sp-pending');
  ui.msgs.setup = null;
  location.hash = '#today';
  await pull();
}

// ---------- Push ----------
async function refreshPushState() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) { ui.push = 'unsupported'; return; }
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    ui.push = sub ? 'on' : 'off';
  } catch { ui.push = 'off'; }
}

async function pushOn() {
  ui.msgs.push = 'Asking for permission…'; render();
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Notifications weren’t allowed.');
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(store.state.vapidPublic) });
    await api('/api/subscribe', { method: 'POST', body: { sub: sub.toJSON() } });
    ui.push = 'on'; ui.msgs.push = 'Reminders are on. Try “Send a test”.';
  } catch (e) { ui.msgs.push = e.message; }
  render();
}
async function pushOff() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) { await api('/api/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe(); }
    ui.push = 'off'; ui.msgs.push = 'Reminders are off on this device.';
  } catch (e) { ui.msgs.push = e.message; }
  render();
}
async function pushTest() {
  ui.msgs.push = 'Sending…'; render();
  try {
    const r = await api('/api/test-push', { method: 'POST' });
    ui.msgs.push = r.error ? r.error : r.sent ? 'Sent. It should arrive in a few seconds.' : 'The push service didn’t accept it. Turn reminders off and on again.';
  } catch (e) { ui.msgs.push = e.message; }
  render();
}

// ---------- Main render ----------
function render() {
  // Never rebuild the screen under a finger: the tap or drag in progress would lose its target.
  if (drag.active || resize.active || press.hold || Date.now() - press.at < 4000) { ui.pendingRender = true; return; }
  const a = document.activeElement;
  if (a && $app.contains(a) && (a.matches('input[type=text], input[type=password], input[type=time], input[type=date], textarea, select'))) {
    ui.pendingRender = true; return;
  }
  ui.pendingRender = false;
  let view = ui.view;
  if (!store.key) view = 'setup';
  $nav.hidden = view === 'setup';
  for (const link of $nav.querySelectorAll('a')) {
    if (link.dataset.view === view) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }
  if (view !== 'setup' && !store.state) {
    $app.innerHTML = headerHTML('Study planner', '') + `<section class="card"><p>${navigator.onLine ? 'Loading your plan…' : 'Connect to the internet once to load your plan. After that it works offline.'}</p>${ui.msgs.sync ? `<p class="msg err">${esc(ui.msgs.sync)}</p>` : ''}</section>`;
    return;
  }
  const views = { today: viewToday, plan: viewPlan, homework: viewHomework, settings: viewSettings, setup: viewSetup };
  // The add sheet scrolls between its fixed top and bottom; the others scroll as a whole.
  const scroller = () => document.querySelector('.sheet .add-body') || document.querySelector('.sheet');
  const sheetScroll = scroller()?.scrollTop || 0;
  const fab = ['today', 'plan', 'homework'].includes(view);
  $app.innerHTML = (views[view] || viewToday)() + (fab ? FAB : '') + (view === 'setup' ? '' : sheetHTML());
  document.body.classList.toggle('has-sheet', !!ui.sheet && view !== 'setup');
  document.body.classList.toggle('has-fab', fab);
  const sheet = scroller();
  if (sheet) sheet.scrollTop = sheetScroll;
}
$app.addEventListener('focusout', () => setTimeout(() => { if (ui.pendingRender) render(); }, 0));

// Keeps the goal sheet above the on-screen keyboard.
if (window.visualViewport) {
  const vv = window.visualViewport;
  const lift = () => document.documentElement.style.setProperty('--kb', `${Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))}px`);
  vv.addEventListener('resize', lift); vv.addEventListener('scroll', lift);
}

// A press in progress. Screen updates wait until it's over (see render).
const press = { at: 0, hold: false };
const pressEnd = () => { press.at = 0; setTimeout(() => { if (ui.pendingRender) render(); }, 0); };
// A field saves when focus leaves it, which on a tap happens just before the click lands.
// Holding the update until the end of that tap keeps the button under the finger alive.
const holdRender = () => { press.hold = true; setTimeout(() => { press.hold = false; if (ui.pendingRender) render(); }, 0); };
document.addEventListener('pointerdown', () => { press.at = Date.now(); }, true);
document.addEventListener('pointerup', pressEnd, true);
document.addEventListener('pointercancel', pressEnd, true);

// ---------- Drag and drop ----------
// Works with a finger, a pen or a mouse. Touch: hold a goal for a moment, or grab its
// grip to start right away. While dragging, a strip of days is pinned to the bottom.
const drag = { pending: null, active: null, timer: 0, clickBlock: 0, raf: 0 };
const HOLD_MS = 280;

function cancelPending() { clearTimeout(drag.timer); drag.pending = null; }

function startDrag(x, y) {
  const p = drag.pending;
  cancelPending();
  if (!p || !p.src.isConnected || !store.state) return;
  const type = p.src.dataset.drag, item = p.src.dataset.id;
  const part = type === 'part' ? findPart(store.state.plan, item) : null;
  const g = part ? part.g : type === 'task' ? findTask(store.state.plan, item) : findGoal(store.state.plan, item);
  if (!g) return;
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost'; ghost.innerHTML = `<span class="t">${sw(g.course)}<span>${esc(fullTitle(g))}</span></span><span class="g-time"></span>`;
  document.body.appendChild(ghost);
  drag.active = { id: p.id, src: p.src, type, item, ghost, touch: p.touch, x0: p.x, y0: p.y, x, y, armed: !p.touch || p.onGrip, target: null,
    mins: part ? partMins(part.p) : 60, start: null, preview: null };
  p.src.classList.add('drag-src');
  document.body.classList.add('dragging', `drag-${drag.active.type}`);
  try { navigator.vibrate?.(8); } catch {}
  moveDrag(x, y);
  drag.raf = requestAnimationFrame(autoScroll);
}

function dropTargetAt(x, y) {
  const a = drag.active;
  const el = document.elementFromPoint(x, y)?.closest('[data-drop]');
  if (!el || !a.armed) return null;
  // Only something already on a day can be taken off it, or lose its time.
  if ((el.dataset.drop === 'tray' || el.dataset.drop === 'untime') && a.type !== 'part') return null;
  return el;
}

// Where in a day card's list the dragged item would go: in front of the first item
// whose middle is below the finger, or at the end.
function insertAt(card, y, skip) {
  const list = card.querySelector('.parts');
  for (const li of card.querySelectorAll('.parts > .part[data-id]')) {
    if (li.dataset.id === skip) continue;
    const r = li.getBoundingClientRect();
    if (y < r.top + r.height / 2) return { el: li, before: li.dataset.id };
  }
  return { el: list, before: null };
}
function clearInsert() { for (const el of document.querySelectorAll('.ins-before, .ins-end')) el.classList.remove('ins-before', 'ins-end'); }

function moveDrag(x, y) {
  const a = drag.active;
  a.x = x; a.y = y;
  if (!a.armed && Math.hypot(x - a.x0, y - a.y0) > 12) a.armed = true;
  const w = a.ghost.offsetWidth, h = a.ghost.offsetHeight;
  const left = Math.min(Math.max(8, x - w / 2), window.innerWidth - w - 8);
  const top = Math.max(8, y - h - (a.touch ? 28 : 14));
  a.ghost.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  const t = dropTargetAt(x, y);
  if (t !== a.target) {
    a.target?.classList.remove('drop-on');
    t?.classList.add('drop-on');
    a.target = t;
  }
  // Inside a day card, a line shows where it will go. The strip of days adds to the end.
  const ins = t?.dataset.drop === 'day' && t.classList.contains('card') ? insertAt(t, y, a.item) : null;
  clearInsert();
  if (ins?.el) ins.el.classList.add(ins.before ? 'ins-before' : 'ins-end');
  a.before = ins ? ins.before : undefined;
  // Over a timetable column, an outline shows the quarter hour it would start at.
  if (t?.dataset.drop === 'time') {
    const r = t.getBoundingClientRect();
    const pm = +t.dataset.pm, t0 = +t.dataset.t0, t1 = +t.dataset.t1;
    const len = Math.min(a.mins, t1 - t0);
    const start = Math.max(t0, Math.min(t1 - len, t0 + Math.round((y - r.top - (a.touch ? 34 : 10)) / pm / SNAP) * SNAP));
    if (!a.preview || a.preview.parentNode !== t) {
      a.preview?.remove();
      a.preview = document.createElement('div'); a.preview.className = 'tl-preview';
      t.appendChild(a.preview);
    }
    a.start = start;
    a.preview.style.top = `${(start - t0) * pm}px`;
    a.preview.style.height = `${len * pm}px`;
    a.ghost.querySelector('.g-time').textContent = `${short(+t.dataset.day)} ${fmtSpan(start, start + a.mins)}`;
  } else if (a.preview) {
    a.preview.remove(); a.preview = null; a.start = null;
    a.ghost.querySelector('.g-time').textContent = '';
  }
}

// Scrolls the page when the finger is near the top, or just above the strip of days.
function autoScroll() {
  const a = drag.active;
  if (!a) return;
  const dock = document.querySelector('.dock');
  const bottom = dock ? dock.getBoundingClientRect().top : window.innerHeight;
  let dy = 0;
  if (a.armed && a.y < 90) dy = -Math.ceil((90 - a.y) / 6);
  else if (a.armed && a.y < bottom && a.y > bottom - 70) dy = Math.ceil((a.y - (bottom - 70)) / 6);
  if (dy) { window.scrollBy(0, dy); moveDrag(a.x, a.y); }
  drag.raf = requestAnimationFrame(autoScroll);
}

function endDrag(apply) {
  const a = drag.active;
  if (!a) return;
  cancelAnimationFrame(drag.raf);
  drag.active = null;
  a.ghost.remove();
  a.preview?.remove();
  a.src.classList.remove('drag-src');
  a.target?.classList.remove('drop-on');
  clearInsert();
  document.body.classList.remove('dragging', 'drag-goal', 'drag-part', 'drag-task');
  if (a.armed) drag.clickBlock = Date.now();
  const t = apply ? a.target : null;
  if (t) {
    const kind = t.dataset.drop, d = +t.dataset.day;
    if (kind === 'time') { if (a.start != null) { if (a.type === 'task') placeTask(a.item, d, undefined, a.start); else if (a.type === 'goal') placeGoalAt(a.item, d, a.start); else setPartTime(a.item, d, a.start); } }
    else if (kind === 'day' && a.type === 'task') placeTask(a.item, d, a.before);
    else if (kind === 'untime') setPartTime(a.item, d, null);
    else if (kind === 'day' && a.type === 'goal') placeGoal(a.item, d, false, a.before);
    else if (kind === 'day') movePart(a.item, d, a.before);
    else if (a.type === 'part') removePart(a.item);
  }
  if (ui.pendingRender) render();
}

document.addEventListener('pointerdown', (e) => {
  if (drag.active || drag.pending || e.button > 0 || !e.isPrimary) return;
  const src = e.target.closest?.('[data-drag]');
  if (!src || e.target.closest('input, select, textarea, [data-resize]')) return;
  const touch = e.pointerType !== 'mouse';
  const onGrip = !!e.target.closest('.grip');
  drag.pending = { src, id: e.pointerId, x: e.clientX, y: e.clientY, touch, onGrip };
  if (touch && !onGrip) drag.timer = setTimeout(() => { if (drag.pending) startDrag(drag.pending.x, drag.pending.y); }, HOLD_MS);
});
document.addEventListener('pointermove', (e) => {
  const p = drag.pending;
  if (p && e.pointerId === p.id) {
    const far = Math.hypot(e.clientX - p.x, e.clientY - p.y);
    if (p.touch && !p.onGrip) { if (far > 10) cancelPending(); } // moved before the hold: it's a scroll
    else if (far > 6) startDrag(e.clientX, e.clientY);
    return;
  }
  if (drag.active && e.pointerId === drag.active.id) moveDrag(e.clientX, e.clientY);
});
document.addEventListener('pointerup', (e) => {
  if (drag.pending && e.pointerId === drag.pending.id) cancelPending();
  if (drag.active && e.pointerId === drag.active.id) endDrag(true);
});
document.addEventListener('pointercancel', (e) => {
  if (drag.pending && e.pointerId === drag.pending.id) cancelPending();
  if (drag.active && e.pointerId === drag.active.id) endDrag(false);
});
window.addEventListener('blur', () => { cancelPending(); endDrag(false); });
// While a drag is on, the page must not scroll under the finger.
document.addEventListener('touchmove', (e) => { if ((drag.active || resize.active || drag.pending?.onGrip) && e.cancelable) e.preventDefault(); }, { passive: false });
document.addEventListener('contextmenu', (e) => { if (e.target.closest?.('[data-drag]') && (drag.active || drag.pending)) e.preventDefault(); });
// The tap that ends a drag isn't a click on whatever was under it.
document.addEventListener('click', (e) => { if (Date.now() - drag.clickBlock < 350) { e.stopPropagation(); e.preventDefault(); } }, true);

// ---------- Resizing ----------
// The bar at the bottom of a goal in the timeline: drag it to make the goal longer or shorter.
const resize = { active: null };
document.addEventListener('pointerdown', (e) => {
  const handle = e.target.closest?.('[data-resize]');
  if (!handle || resize.active || drag.active || e.button > 0 || !e.isPrimary || !store.state) return;
  const f = findPart(store.state.plan, handle.dataset.resize);
  const el = handle.closest('.ev'), col = handle.closest('.tl-col');
  if (!f || !hasTime(f.p) || !el || !col) return;
  e.preventDefault();
  resize.active = { id: e.pointerId, part: f.p.id, el, y0: e.clientY, mins0: partMins(f.p), mins: partMins(f.p), start: f.p.start, pm: +col.dataset.pm };
  el.classList.add('resizing');
  try { handle.setPointerCapture(e.pointerId); } catch {}
});
document.addEventListener('pointermove', (e) => {
  const r = resize.active;
  if (!r || e.pointerId !== r.id) return;
  const mins = Math.max(SNAP, Math.min(1440 - r.start, r.mins0 + Math.round((e.clientY - r.y0) / r.pm / SNAP) * SNAP));
  if (mins === r.mins) return;
  r.mins = mins;
  r.el.style.setProperty('--h', `${Math.max(mins, 30) * r.pm}px`);
  const label = r.el.querySelector('.ev-h');
  if (label) label.textContent = fmtSpan(r.start, r.start + mins);
});
function endResize(e, apply) {
  const r = resize.active;
  if (!r || (e && e.pointerId !== r.id)) return;
  resize.active = null;
  r.el.classList.remove('resizing');
  drag.clickBlock = Date.now();
  if (apply && r.mins !== r.mins0) commitPlan((p) => { const x = findPart(p, r.part); if (x) x.p.mins = r.mins; });
  else { ui.pendingRender = true; }
  setTimeout(() => { if (ui.pendingRender) render(); }, 0);
}
document.addEventListener('pointerup', (e) => endResize(e, true));
document.addEventListener('pointercancel', (e) => endResize(e, false));
window.addEventListener('blur', () => endResize(null, false));

// ---------- Events ----------
function stopRepeat(p, repeatId, afterWeek) {
  p.repeats = p.repeats.filter((r) => r.id !== repeatId);
  // Later weeks that were filled in automatically and never touched go too.
  if (afterWeek) p.goals = p.goals.filter((g) => !(g.repeatId === repeatId && g.week > afterWeek && !g.parts.length));
}

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.matches('input, select, textarea')) return;
  // Buttons don't take focus on iPhone, so finish any field being edited first.
  const a = document.activeElement;
  const act = el.dataset.act;
  if (a && a !== document.body && a.matches('input[type=text], input[type=time], input[type=date], textarea, select')) a.blur();
  const s = store.state;
  const { dow, week } = clock();

  switch (act) {
    case 'confirm': ui.confirm = el.dataset.key; render(); break;
    case 'cancel-confirm': ui.confirm = null; render(); break;
    case 'which': ui.which = el.dataset.which; render(); break;
    case 'today-view': ui.todayView = el.dataset.v; LS.set('sp-today-view', ui.todayView); render(); break;
    case 'plan-view': ui.planView = el.dataset.v; LS.set('sp-plan-view', ui.planView); ui.planDay = null; ui.goalsOpen = false; render(); scrollTo(0, 0); break;
    case 'plan-day': ui.planDay = +el.dataset.day; render(); break;
    case 'plan-day-back': ui.planDay = null; render(); break;
    case 'goals-toggle': ui.goalsOpen = !ui.goalsOpen; render(); break;
    case 'loose-toggle': ui.looseOpen = !ui.looseOpen; LS.set('sp-grid-loose', ui.looseOpen); render(); break;
    case 'behind-toggle': ui.behindOpen = !ui.behindOpen; render(); break;
    case 'move-all-today': moveAllToday(); break;
    case 'classes-more': ui.classesOpen = !ui.classesOpen; render(); break;
    case 'part-untime': { const f = findPart(s.plan, el.dataset.id); if (f) setPartTime(f.p.id, f.p.day, null); break; }
    case 'plan-open':
      ui.which = el.dataset.which;
      if (ui.view === 'plan') render(); else location.hash = '#plan';
      break;

    case 'open-goal':
      ui.sheet = { goalId: el.dataset.id }; ui.confirm = null; render();
      // From a row of day marks: the day picker is what they came for.
      if (el.dataset.focus === 'days') document.querySelector('.sheet .daypick')?.scrollIntoView({ block: 'nearest' });
      break;
    case 'open-task': ui.sheet = { taskId: el.dataset.id }; ui.confirm = null; render(); break;

    case 'task-open-now': {
      const id = el.dataset.id;
      commitPlan((p) => { const x = findTask(p, id); if (x) delete x.opens; });
      toast('Open now. Add it to a week when you start.');
      break;
    }
    case 'task-later': {
      const id = el.dataset.id; const t = findTask(s.plan, id); if (!t) break;
      const { today } = clock();
      if (hasDue(t) && t.due <= today) { toast('It’s due already'); break; }
      const on = hasDue(t) && t.due < addDays(today, 7) ? addDays(today, 1) : addDays(today, 7);
      commitPlan((p) => { const x = findTask(p, id); if (x) x.opens = on; });
      render(); document.getElementById('ts-opens')?.focus();
      break;
    }
    case 'done-toggle': ui.doneOpen = !ui.doneOpen; render(); break;
    case 'task-week': {
      const t = findTask(s.plan, el.dataset.id); const w = el.dataset.week; if (!t || !w) break;
      const gid = taskGoalId(t.id, w);
      commitPlan((p) => {
        const g = findGoal(p, gid);
        if (g) { delete g.deleted; delete g.byHandIn; }
        else p.goals.push({ id: gid, title: t.title, course: t.course, week: w, taskId: t.id, parts: [] });
      });
      toast(`${fullTitle(t)}: in ${weekName(w).toLowerCase()}. Put it on days.`);
      break;
    }
    case 'part-q': {
      const f = findPart(s.plan, el.dataset.id); if (!f) break;
      const q = +el.dataset.q;
      commitPlan((p) => {
        const { g, p: x } = findPart(p, f.p.id);
        const had = (x.qs || []).includes(q);
        for (const y of g.parts) y.qs = (y.qs || []).filter((n) => n !== q);
        if (!had) x.qs.push(q);
        for (const y of g.parts) { y.qs.sort((a, b) => a - b); if (!y.qs.length) delete y.qs; }
      });
      // Given to a day that's already ticked: that question is done.
      const task = findTask(s.plan, f.g.taskId);
      if (task && (findPart(store.state.plan, f.p.id)?.p.qs || []).includes(q) && partDone(store.state.ticks[f.g.week], f.g, f.p) && !tticks()[qKey(task, q)]?.done) {
        commit(...qOps(task, [q], true));
        maybeHandIn(task);
      }
      break;
    }
    case 'task-layout': placeLayout(el.dataset.id, el.dataset.week); break;
    case 'qs-finish': {
      const t = findTask(s.plan, el.dataset.id); el.closest('.toast')?.remove(); if (!t) break;
      const tt = tticks();
      const qs = String(el.dataset.qs || '').split(',').map(Number).filter((q) => q && !tt[qKey(t, q)]?.done);
      if (qs.length) commit(...qOps(t, qs, true));
      if (!maybeHandIn(t)) toast(`${fullTitle(t)}: ${qsLabel(qs)} done`);
      break;
    }
    case 'qs-split': {
      const id = el.dataset.id;
      commitPlan((p) => splitQuestions(p, id));
      toast('Questions spread over the days');
      break;
    }
    case 'task-q': {
      const t = findTask(s.plan, el.dataset.id); if (!t) break;
      const key = qKey(t, +el.dataset.q);
      const on = !tticks()[key]?.done;
      commit(tickOp(TASKS, key, on));
      if (on) maybeHandIn(t);
      break;
    }
    case 'task-done': {
      const t = findTask(s.plan, el.dataset.id); if (!t) break;
      if (!taskDone(tticks(), t)) handIn(t, false);
      else {
        const ops = [tickOp(TASKS, t.id, false)];
        for (const g of taskGoals(s.plan, t)) if (g.week >= week && s.ticks[g.week]?.[g.id]?.done) ops.push(tickOp(g.week, g.id, false));
        commit(...ops);
        if (s.plan.goals.some((g) => g.taskId === t.id && g.byHandIn)) commitPlan((p) => { for (const g of p.goals) if (g.taskId === t.id && g.byHandIn) { delete g.deleted; delete g.byHandIn; } });
        toast(`${fullTitle(t)}: open again`);
      }
      break;
    }
    case 'task-delete': {
      const id = el.dataset.id; ui.sheet = null; ui.confirm = null;
      // Past weeks keep what was done; this week and later lose their sessions.
      commitPlan((p) => {
        p.tasks = (p.tasks || []).filter((t) => t.id !== id);
        p.goals = p.goals.filter((g) => !(g.taskId === id && g.week >= week));
      });
      toast('Homework deleted');
      break;
    }
    case 'sheet-close': ui.sheet = null; ui.confirm = null; ui.add = null; render(); break;

    case 'edit-classes': ui.schedDay = el.dataset.day != null ? +el.dataset.day : dow; ui.classForm = null; ui.scrollTarget = 'sched'; location.hash = '#options'; break;
    case 'sched-day': ui.schedDay = +el.dataset.day; ui.classForm = null; ui.confirm = null; render(); break;
    case 'class-new': ui.classForm = { id: 'new', time: '', mins: 60, course: TRACKED[0], label: '', err: null }; ui.confirm = null; render(); break;
    case 'class-edit': {
      const c = s.plan.days[ui.schedDay ?? dow].classes.find((x) => x.id === el.dataset.id); if (!c) break;
      ui.classForm = { id: c.id, time: c.time, mins: classMins(c), course: c.course, label: c.label, err: null }; ui.confirm = null; render();
      break;
    }
    case 'class-cancel': ui.classForm = null; ui.confirm = null; render(); break;
    case 'class-save': {
      const f = ui.classForm; if (!f) break;
      const d = ui.schedDay ?? dow;
      if (!/^\d{1,2}:\d{2}$/.test(f.time)) { f.err = 'Pick a time.'; render(); break; }
      const data = { time: f.time, mins: Math.min(720, Math.max(15, +f.mins || 60)), course: f.course, label: f.label.trim().slice(0, 80) || defaultLabel(f.course) };
      ui.classForm = null; ui.confirm = null;
      commitPlan((p) => {
        const list = p.days[d].classes;
        if (f.id === 'new') list.push({ id: uid(), ...data });
        else Object.assign(list.find((x) => x.id === f.id) || {}, data);
        list.sort((a, b) => toMin(a.time) - toMin(b.time));
      });
      toast(f.id === 'new' ? `Added to ${DAY_NAMES[d]}` : 'Class saved');
      break;
    }
    case 'class-delete': {
      const f = ui.classForm; if (!f) break;
      const d = ui.schedDay ?? dow;
      ui.classForm = null; ui.confirm = null;
      commitPlan((p) => { p.days[d].classes = p.days[d].classes.filter((x) => x.id !== f.id); });
      toast('Class deleted');
      break;
    }

    case 'add-open': openAdd(); break;
    case 'add-save': saveAdd(false); break;
    case 'add-more': saveAdd(true); break;
    case 'add-mode': case 'add-course': case 'add-name': case 'add-cal': case 'add-cal-page': case 'add-date': case 'add-nodue':
    case 'add-later': case 'add-q': case 'add-week': case 'add-day': case 'add-last': {
      const f = ui.add; if (!f) break;
      const d = el.dataset.d;
      if (act === 'add-mode') {
        if (f.mode === el.dataset.m) break;
        f.mode = el.dataset.m; f.cal = '';
        if (f.sug) { f.title = ''; f.sug = false; }
        addGuessQs(f);
      } else if (act === 'add-course') addSetCourse(f, el.dataset.k);
      else if (act === 'add-name') {
        f.title = el.dataset.v; f.sug = true; addGuessQs(f);
        if (f.mode === 'hw' && !f.due && !f.noDue) { f.cal = 'due'; f.calAt = 0; }
      } else if (act === 'add-cal') {
        const k = el.dataset.k;
        f.cal = f.cal === k ? '' : k;
        if (k === 'due') f.noDue = false;
        const at = f[k];
        f.calAt = at ? Math.max(0, Math.floor(daysBetween(week, at) / CAL_DAYS)) : 0;
      } else if (act === 'add-cal-page') f.calAt = Math.max(0, f.calAt + +el.dataset.by);
      else if (act === 'add-date') {
        f[f.cal] = d;
        // Opens next week: that's the week to pick days in.
        if (f.cal === 'opens' && weekOf(d) === addDays(week, 7)) f.week = weekOf(d);
        f.cal = f.cal === 'opens' && !f.due && !f.noDue ? 'due' : '';
      } else if (act === 'add-nodue') { f.noDue = !f.noDue; f.due = ''; if (f.cal === 'due') f.cal = ''; }
      else if (act === 'add-later') { f.later = !f.later; f.opens = ''; f.cal = f.later ? 'opens' : f.cal === 'opens' ? '' : f.cal; f.calAt = 0; }
      else if (act === 'add-q') { f.qs = Math.max(0, Math.min(MAX_QUESTIONS, f.qs + +el.dataset.by)); f.qsSet = true; }
      else if (act === 'add-week') f.week = f.week === week ? addDays(week, 7) : week;
      else if (act === 'add-day') { if (f.dates[d] && addCan(f, d)) delete f.dates[d]; else f.dates[d] = {}; }
      else if (act === 'add-last') {
        for (const x of addLayout(f)?.slots || []) f.dates[addDays(f.week, x.day)] ||= x.start != null ? { start: x.start, mins: x.mins } : {};
      }
      render();
      break;
    }
    case 'tip-hide': LS.set(PRE + 'tip-drag', true); render(); break;
    case 'earlier-toggle': ui.earlierOpen = !ui.earlierOpen; render(); break;
    case 'copy-week-go': {
      const to = planWeek(), from = addDays(to, -7);
      let filled = [];
      ui.confirm = null;
      commitPlan((p) => { filled = copyWeek(p, from, to, uid, (t) => !taskDone(tticks(), t)); });
      // A goal marked done as a whole in next week starts open again.
      const wt = store.state.ticks[to] || {};
      const open = filled.filter((id) => wt[id]?.done).map((id) => tickOp(to, id, false));
      if (open.length) commit(...open);
      toast(`Copied ${plural(filled.length, 'goal')} to next week`);
      break;
    }
    case 'goal-day': {
      const g = findGoal(s.plan, el.dataset.id); if (!g) break;
      const d = +el.dataset.day;
      const part = g.parts.find((p) => p.day === d);
      if (part) removePart(part.id, true); else placeGoal(g.id, d, true);
      break;
    }
    case 'part-today': movePart(el.dataset.id, dow); break;
    case 'usual': {
      const w = planWeek();
      const todo = weekGoals(s.plan, w).filter((g) => !g.parts.length && !goalDone(s.ticks[w], g) && usualDays(s.plan, g).length).map((g) => [g.id, usualSlots(s.plan, g)]);
      const now = Date.now();
      // Last week's times come along too.
      commitPlan((p) => { for (const [id, slots] of todo) findGoal(p, id).parts = slots.map((x, i) => ({ id: uid() + i, day: x.day, note: '', at: now + i, ...(x.start != null ? { start: x.start, mins: x.mins } : {}) })); });
      toast(`${plural(todo.length, 'goal')} placed. Drag to change.`);
      break;
    }
    case 'goal-whole': {
      const g = findGoal(s.plan, el.dataset.id); if (!g) break;
      const wt = s.ticks[g.week] || {};
      // Homework: its days' questions go with them.
      const task = findTask(s.plan, g.taskId);
      if (goalDone(wt, g)) {
        const qs = task ? g.parts.flatMap((p) => qsTickedWith(wt, g, p, task)) : [];
        commit(tickOp(g.week, g.id, false), ...g.parts.filter((p) => wt[p.id]?.done).map((p) => tickOp(g.week, p.id, false)), ...(task ? qOps(task, qs, false) : []));
        toast(`${fullTitle(g)}: not done`);
      } else {
        commit(tickOp(g.week, g.id, true), ...(task ? qOps(task, g.parts.filter((p) => !wt[p.id]?.done).flatMap((p) => p.qs || []).filter((q) => !tticks()[qKey(task, q)]?.done), true) : []));
        if (!task || !(askLeftQs(task) || maybeHandIn(task))) toast(`${fullTitle(g)}: done`);
      }
      break;
    }
    case 'goal-skip': {
      const id = el.dataset.id; ui.sheet = null; ui.confirm = null;
      commitPlan((p) => { const g = findGoal(p, id); g.deleted = true; g.parts = []; });
      toast('Skipped for this week');
      break;
    }
    case 'goal-delete': {
      const id = el.dataset.id; const g = findGoal(s.plan, id); if (!g) break;
      ui.sheet = null; ui.confirm = null;
      commitPlan((p) => {
        if (repeatOf(p, g)) stopRepeat(p, g.repeatId, g.week);
        // Homework stays as a deleted entry, or the week it opens in would add it again.
        if (g.taskId) { const x = findGoal(p, id); x.deleted = true; x.parts = []; }
        else p.goals = p.goals.filter((x) => x.id !== id);
      });
      toast(g.taskId ? 'Taken off this week. It’s still in Homework.' : 'Goal deleted');
      break;
    }
    case 'goal-carry': {
      const id = el.dataset.id;
      commitPlan((p) => {
        const g = findGoal(p, id);
        if (g.repeatId) { g.title += ' (last week)'; delete g.repeatId; }
        g.week = week; g.parts = [];
      });
      toast('Moved to this week. Put it on a day.');
      break;
    }
    case 'goal-next': {
      const g = findGoal(s.plan, el.dataset.id); if (!g) break;
      const name = fullTitle(g); const to = addDays(week, 7);
      const before = structuredClone(s.plan.goals);
      let res = null;
      ui.sheet = null; ui.confirm = null;
      commitPlan((p) => { res = moveGoal(p, s.ticks, g.id, to, uid); });
      if (!res) { toast('It can’t move to next week'); break; }
      // Work that joined something already ticked next week isn't done yet.
      const wt = store.state.ticks[to] || {};
      const open = [res.id, ...res.parts].filter((id) => wt[id]?.done).map((id) => tickOp(to, id, false));
      if (open.length) commit(...open);
      ui.undoMove = [g.id, res.id].map((id) => [id, before.find((x) => x.id === id) || null]);
      toast(`${name}: moved to next week`, { label: 'Undo', act: 'move-undo' });
      break;
    }
    case 'move-undo': {
      const undo = ui.undoMove; ui.undoMove = null; document.querySelector('.toast')?.remove();
      if (!undo) break;
      commitPlan((p) => {
        for (const [id, old] of undo) {
          const i = p.goals.findIndex((x) => x.id === id);
          if (i >= 0) p.goals.splice(i, 1, ...(old ? [structuredClone(old)] : [])); else if (old) p.goals.push(structuredClone(old));
        }
      });
      toast('Back in this week');
      break;
    }
    case 'goal-drop': commitPlan((p) => { const g = findGoal(p, el.dataset.id); g.deleted = true; }); toast('Dropped'); break;
    case 'repeat-stop': { const id = el.dataset.id; ui.confirm = null; commitPlan((p) => stopRepeat(p, id, null)); toast('Stopped repeating'); break; }

    case 'history-load':
      ui.history = { loading: true }; render();
      try { ui.history = { versions: (await api('/api/history')).versions }; }
      catch (err) { ui.history = { err: navigator.onLine ? err.message : 'Connect to the internet to see earlier versions.' }; }
      render();
      break;
    case 'history-restore': {
      ui.confirm = null;
      try {
        const r = await api(`/api/history?id=${encodeURIComponent(el.dataset.id)}`);
        const plan = r.plan;
        const { week } = clock();
        ensureWeek(plan, week, tticks()); ensureWeek(plan, addDays(week, 7), tticks());
        commit({ type: 'plan', plan });
        ui.history = null;
        toast('Restored. The plan before this is in Earlier versions.');
      } catch (err) { toast(`Couldn’t restore: ${err.message}`); }
      break;
    }
    case 'demo-reset': LS.del(PRE + 'state'); store.state = null; ui.confirm = null; await pull(); toast('Preview cleared'); break;
    case 'sync-now': ui.msgs.sync = null; await pull(); toast(ui.sync === 'ok' ? 'Synced' : 'Couldn’t sync'); break;
    case 'signout':
      if (ui.push === 'on') await pushOff();
      for (const k of ['sp-key', 'sp-state', 'sp-outbox']) LS.del(k);
      store.key = null; store.state = null; store.outbox = []; ui.confirm = null; ui.keyShown = false; location.hash = '#setup'; render();
      break;

    case 'push-on': await pushOn(); break;
    case 'push-off': await pushOff(); break;
    case 'push-test': await pushTest(); break;

    case 'copy': {
      const val = el.dataset.val;
      try { await navigator.clipboard.writeText(val); toast('Copied'); }
      catch { const code = el.closest('.keybox').querySelector('code'); const r = document.createRange(); r.selectNodeContents(code); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); toast('Selected. Copy it from the menu.'); }
      break;
    }
    // The key itself is only put on screen when copying isn't allowed.
    case 'copy-key': {
      try { await navigator.clipboard.writeText(store.key); toast('App key copied'); }
      catch { ui.keyShown = true; render(); toast('Couldn’t copy it. Hold the key below to select it.'); }
      break;
    }
    case 'setup-gen': case 'setup-regen': {
      const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const pub = b64u(await crypto.subtle.exportKey('raw', kp.publicKey));
      const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
      LS.set('sp-pending', { APP_KEY: b64u(crypto.getRandomValues(new Uint8Array(32))), VAPID_PUBLIC: pub, VAPID_PRIVATE: jwk.d });
      ui.msgs.setup = null; render();
      break;
    }
    case 'setup-done': await connectWithKey(LS.get('sp-pending', {}).APP_KEY, true); break;
    case 'setup-connect': {
      const k = document.getElementById('k-input').value.trim();
      if (!k) { ui.msgs.setup = 'Paste your APP_KEY first.'; ui.msgs.setupOk = false; render(); return; }
      document.activeElement?.blur();
      await connectWithKey(k, false);
      break;
    }
  }
});

document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const s = store.state;
  if (act === 'tick') {
    const { week, item } = el.dataset;
    const g = findGoal(s.plan, el.dataset.goal);
    const wt = s.ticks[week] || {};
    const was = g && goalDone(wt, g);
    const ops = [];
    // The goal was marked done as a whole: unticking one day keeps the other days ticked.
    if (g && !el.checked && wt[g.id]?.done) ops.push(tickOp(week, g.id, false), ...g.parts.filter((p) => p.id !== item).map((p) => tickOp(week, p.id, true)));
    ops.push(tickOp(week, item, el.checked));
    // A homework day with questions: ticking it ticks them too. Unticking it unticks only
    // the ones its tick ticked, so questions ticked on their own stay done.
    const f = findPart(s.plan, item);
    const task = g && findTask(s.plan, g.taskId);
    if (task && f?.p.qs?.length) ops.push(...qOps(task, el.checked ? f.p.qs.filter((q) => !tticks()[qKey(task, q)]?.done) : qsTickedWith(wt, g, f.p, task), el.checked));
    commit(...ops);
    if (el.checked && task && (askLeftQs(task) || (f?.p.qs?.length && maybeHandIn(task)))) return;
    if (el.checked && g && !was && goalDone(store.state.ticks[week], g)) toast(g.parts.length > 1 ? `${fullTitle(g)}: all ${g.parts.length} parts done` : `${fullTitle(g)}: done`);
  } else if (act === 'add-time') {
    const x = ui.add?.dates[el.dataset.d]; const m = toMin(el.value);
    if (!x) return;
    if (Number.isFinite(m)) x.start = m; else { delete x.start; delete x.mins; }
  } else if (act === 'day-hours') {
    const d = +el.dataset.day; const v = el.value.trim().slice(0, 60);
    if (v === s.plan.days[d].hours) return;
    holdRender();
    commitPlan((p) => { p.days[d].hours = v; });
  } else if (act === 'task-opens') {
    const id = el.dataset.id; const t = findTask(s.plan, id);
    if (!t) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(el.value) || el.value === t.opens) { el.value = t.opens || ''; return; }
    if (hasDue(t) && el.value > t.due) { el.value = t.opens || ''; toast('That’s after its due date'); return; }
    holdRender();
    const { week } = clock();
    commitPlan((p) => {
      const x = findTask(p, id);
      if (el.value > clock().today) x.opens = el.value; else delete x.opens;
      // It no longer joins the week it used to open in: an empty entry there goes.
      p.goals = p.goals.filter((g) => !(g.taskId === id && !g.parts.length && g.week >= week && g.week !== weekOf(el.value)));
    });
    toast(el.value > clock().today ? `Now ${opensLabel({ opens: el.value }, clock().today)}` : 'Open now');
  } else if (act === 'task-nodue') {
    const id = el.dataset.id; const t = findTask(s.plan, id);
    if (!t) return;
    // Turning it back on brings back the date it had, or two weeks from today.
    const back = t.dueWas && t.dueWas >= clock().today ? t.dueWas : addDays(clock().today, 14);
    commitPlan((p) => { const x = findTask(p, id); if (el.checked) { if (hasDue(x)) x.dueWas = x.due; x.due = ''; } else { x.due = back; delete x.dueWas; } });
    toast(el.checked ? 'No due date' : `Now ${dueLabel(back, clock().today)}`);
  } else if (act === 'add-repeat') {
    if (ui.add) ui.add.repeat = el.checked;
  } else if (act === 'goal-title' || act === 'goal-course') {
    const id = el.dataset.id; const g = findGoal(s.plan, id); if (!g) return;
    const key = act === 'goal-title' ? 'title' : 'course';
    const v = key === 'title' ? el.value.trim().slice(0, 120) : el.value;
    if ((key === 'title' && !v) || v === g[key]) { el.value = g[key]; return; }
    if (key === 'title') holdRender();
    commitPlan((p) => {
      const x = findGoal(p, id); x[key] = v;
      const r = repeatOf(p, x);
      if (r) { r[key] = v; for (const y of p.goals) if (y.repeatId === r.id && y.week > x.week) y[key] = v; }
    });
  } else if (act === 'part-note') {
    const id = el.dataset.id; const v = el.value.trim().slice(0, 120);
    if (findPart(s.plan, id)?.p.note === v) return;
    holdRender();
    commitPlan((p) => { const f = findPart(p, id); if (f) f.p.note = v; });
  } else if (act === 'part-start') {
    const id = el.dataset.id; const m = toMin(el.value);
    const f = findPart(s.plan, id);
    if (!f || !Number.isFinite(m) || f.p.start === m) return;
    commitPlan((p) => { const x = findPart(p, id); if (x) x.p.start = m; });
  } else if (act === 'part-mins') {
    const id = el.dataset.id; const m = +el.value;
    const f = findPart(s.plan, id);
    if (!f || !(m > 0) || partMins(f.p) === m) return;
    commitPlan((p) => { const x = findPart(p, id); if (x) x.p.mins = m; });
    el.blur();
  } else if (act === 'goal-repeat') {
    const id = el.dataset.id; const g = findGoal(s.plan, id); if (!g) return;
    if (el.checked) {
      commitPlan((p) => {
        const x = findGoal(p, id);
        const r = { id: uid(), title: x.title, course: x.course, since: addDays(x.week, 7), usual: sortedParts(x).map((q) => q.day) };
        p.repeats.push(r); x.repeatId = r.id;
      });
      toast('It comes back every week');
    } else if (g.repeatId) {
      commitPlan((p) => { stopRepeat(p, g.repeatId, g.week); delete findGoal(p, id).repeatId; });
      toast('Stopped repeating');
    }
  } else if (act === 'task-title' || act === 'task-course') {
    // Renaming homework renames its goal in every week.
    const id = el.dataset.id; const t = findTask(s.plan, id); if (!t) return;
    const key = act === 'task-title' ? 'title' : 'course';
    const v = key === 'title' ? el.value.trim().slice(0, 120) : el.value;
    if ((key === 'title' && !v) || v === t[key]) { el.value = t[key]; return; }
    if (key === 'title') holdRender();
    commitPlan((p) => {
      findTask(p, id)[key] = v;
      for (const g of p.goals) if (g.taskId === id) g[key] = v;
    });
  } else if (act === 'task-due') {
    const id = el.dataset.id; const t = findTask(s.plan, id);
    if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(el.value) || el.value === t.due) { if (t) el.value = t.due; return; }
    holdRender();
    commitPlan((p) => { findTask(p, id).due = el.value; });
    toast(`Now ${dueLabel(el.value, clock().today)}`);
  } else if (act === 'task-qn') {
    const id = el.dataset.id; const n = Math.max(0, Math.min(MAX_QUESTIONS, +el.value || 0));
    const t = findTask(s.plan, id); if (!t || n === (t.questions || 0)) return;
    commitPlan((p) => {
      findTask(p, id).questions = n;
      // Fewer questions: the ones gone come off their days, and their ticks go too.
      for (const g of p.goals) if (g.taskId === id) for (const x of g.parts) if (x.qs) { x.qs = x.qs.filter((q) => q <= n); if (!x.qs.length) delete x.qs; }
    });
    const tt = tticks();
    const gone = Array.from({ length: MAX_QUESTIONS - n }, (_, i) => n + i + 1).filter((q) => tt[qKey(t, q)]?.done);
    if (gone.length) commit(...gone.map((q) => tickOp(TASKS, qKey(t, q), false)));
    el.blur();
  } else if (act === 'reminder-time') {
    const [h, m] = el.value.split(':').map(Number);
    if (!Number.isFinite(h)) return;
    const q = Math.round(m / 15) * 15;
    const hh = (q === 60 ? h + 1 : h) % 24, mm = q % 60;
    const v = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    commitSettings((st) => { (st.reminders ||= { ...DEFAULT_SETTINGS.reminders })[el.dataset.key] = v; });
  } else if (act === 'reminders-off') {
    commitSettings((st) => { (st.reminders ||= { ...DEFAULT_SETTINGS.reminders }).off = el.checked; });
  }
});

document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.id === 'a-title') addTyped(el.value);
  else if (el.dataset?.act === 'cf' && ui.classForm) {
    ui.classForm[el.dataset.k] = el.dataset.k === 'time' ? unpadTime(el.value) : el.value;
    if (el.dataset.k === 'course') { const lab = document.getElementById('c-label'); if (lab) lab.placeholder = defaultLabel(el.value); }
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches?.('.sheet input[type=text]')) e.target.blur();
  else if (e.key === 'Escape' && ui.sheet) { document.activeElement?.blur(); ui.sheet = null; ui.confirm = null; ui.add = null; render(); }
});

function route() {
  const v = location.hash.replace('#', '').replace('options', 'settings');
  ui.view = ['today', 'plan', 'homework', 'settings', 'setup'].includes(v) ? v : 'today';
  ui.confirm = null; ui.sheet = null; ui.planDay = null; ui.goalsOpen = false; ui.add = null;
  if (ui.view !== 'settings') ui.classForm = null;
  if (ui.view === 'settings' && !DEMO) refreshPushState().then(render);
  render();
  scrollTo(0, 0);
  if (ui.scrollTarget) { document.getElementById(ui.scrollTarget)?.scrollIntoView({ block: 'start' }); ui.scrollTarget = null; }
}

// A new day (or a new week) started while the app was open.
function newDay() {
  const { today } = clock();
  if (ui.lastDate === today) return false;
  ui.lastDate = today; ui.which = null;
  if (store.state) { prepare(store.state); save(); }
  return true;
}

window.addEventListener('hashchange', route);
window.addEventListener('online', () => pull());
window.addEventListener('offline', () => setSync('offline'));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  newDay();
  pull();
});
setInterval(() => { if (newDay()) render(); else moveNowLines(); }, 60000);

if (!DEMO && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
ui.lastDate = clock().today;
if (store.state) prepare(store.state);
route();
if (!DEMO) refreshPushState();
pull();
