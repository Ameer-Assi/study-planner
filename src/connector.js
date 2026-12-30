// The Claude connector: an MCP server (Streamable HTTP, plain JSON replies, no sessions) with a
// few tools to read the plan, tick things, add, edit, move and remove goals, and add, edit, hand
// in, delete and place homework. Changes go through the same path as the app's own (`applyOps` in worker.js),
// and follow the same rules as its buttons.
import {
  COURSES, DAY_NAMES, TASKS, MAX_QUESTIONS, nowLocal, addDays, weekOf, ensureWeek, weekGoals, dayParts, lateParts,
  unplacedGoals, goalDone, partDone, partNote, fullTitle, bareTitle, qKey, findTask, taskGoals, taskProgress, taskDone, openTasks, allTasks, repeatOf,
  hasDue, dueBy, dueLabel, notOpen, taskGoalId, hasOpens, opensLabel, hasTime, partMins, fmtMin, fmtSpan, toMin, classMins, firstDay, diffPlan, dowOf,
} from '../public/shared.js';

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];

// Said back to Claude as the tool's error, so it can fix its call.
class ToolError extends Error {}

// ---------- Reading ----------
// The plan with this week's and next week's repeating goals filled in, as the app shows it.
async function load(env, loadCore) {
  const { plan: { value } } = await loadCore(env.DB);
  const now = nowLocal();
  const week = weekOf(now.date);
  const { results } = await env.DB.prepare('SELECT week, item, done, updated FROM ticks WHERE week IN (?, ?, ?)').bind(week, addDays(week, 7), TASKS).all();
  const ticks = { [week]: {}, [addDays(week, 7)]: {}, [TASKS]: {} };
  for (const r of results) ticks[r.week][r.item] = { done: r.done, updated: r.updated };
  const plan = structuredClone(value);
  ensureWeek(plan, week, ticks[TASKS]); ensureWeek(plan, addDays(week, 7), ticks[TASKS]);
  return { plan, ticks, week, now };
}

// The whole title, and the same in parts as the app shows it: "Dry 2", "Data structures 1", "DS1".
const titles = (x) => ({ title: fullTitle(x), name: bareTitle(x), ...(COURSES[x.course] ? { course: COURSES[x.course].name, courseCode: COURSES[x.course].short } : {}) });
const partOut = (s, week, { goal, part, n, of }) => ({
  id: part.id,
  ...titles(goal),
  ...(partNote(part) ? { note: partNote(part) } : {}),
  ...(of > 1 ? { part: `${n} of ${of}` } : {}),
  ...(hasTime(part) ? { time: fmtSpan(part.start, part.start + partMins(part)) } : {}),
  day: DAY_NAMES[part.day],
  done: partDone(s.ticks[week], goal, part),
});
const goalOut = (g) => ({ id: g.id, ...titles(g) });
const classesOut = (s, d) => [...(s.plan.days[d]?.classes || [])].sort((a, b) => toMin(a.time) - toMin(b.time))
  .map((c) => ({ title: c.label, start: fmtMin(toMin(c.time)), end: fmtMin(toMin(c.time) + classMins(c)) }));
function taskOut(s, t) {
  const tt = s.ticks[TASKS]; const today = s.now.date; const pr = taskProgress(tt, t);
  return {
    id: t.id, ...titles(t),
    ...(hasDue(t) ? { due: t.due } : {}), dueText: dueLabel(t.due, today),
    ...(notOpen(t, today) ? { opens: t.opens, opensText: opensLabel(t, today) } : {}),
    questions: pr.of, questionsDone: pr.done,
    questionsLeft: Array.from({ length: pr.of }, (_, i) => i + 1).filter((q) => !tt[qKey(t, q)]?.done),
  };
}
const homeworkOut = (s) => openTasks(s.plan, s.ticks[TASKS]).map((t) => taskOut(s, t));
// All homework, handed in too, so it's clear what was in the planner before.
function homeworkList(s) {
  const tt = s.ticks[TASKS];
  const handedIn = allTasks(s.plan).filter((t) => taskDone(tt, t)).sort((a, b) => ((b.due || b.created || '') < (a.due || a.created || '') ? -1 : 1));
  return {
    today: s.now.date, open: homeworkOut(s),
    handedIn: handedIn.map((t) => ({ id: t.id, ...titles(t), ...(hasDue(t) ? { due: t.due } : {}), questions: t.questions || 0 })),
  };
}

function today(s) {
  const { week, now: { date, dow } } = s;
  const wt = s.ticks[week];
  const goals = dayParts(s.plan, week, dow).map((x) => partOut(s, week, x));
  return {
    date, day: DAY_NAMES[dow],
    goalsDone: goals.filter((g) => g.done).length, goalsTotal: goals.length, goals,
    behind: lateParts(s.plan, wt, week, dow).map((x) => partOut(s, week, x)),
    withoutADay: unplacedGoals(s.plan, wt, week).map(goalOut),
    homework: homeworkOut(s),
    classes: classesOut(s, dow),
  };
}

function weekView(s, which) {
  const week = which === 'next' ? addDays(s.week, 7) : s.week;
  const wt = s.ticks[week];
  const goals = weekGoals(s.plan, week);
  return {
    week: which === 'next' ? 'next' : 'this', starts: week, today: s.now.date,
    goalsDone: goals.filter((g) => goalDone(wt, g)).length, goalsTotal: goals.length,
    days: DAY_NAMES.map((day, d) => ({ day, date: addDays(week, d), goals: dayParts(s.plan, week, d).map((x) => partOut(s, week, x)), classes: classesOut(s, d) })),
    withoutADay: unplacedGoals(s.plan, wt, week).map(goalOut),
    homework: homeworkOut(s),
  };
}

// ---------- Changing ----------
const tick = (week, item, done) => ({ type: 'tick', week, item, done, effort: null });
const qTicks = (t, qs, on) => (qs || []).filter((q) => q >= 1 && q <= Math.min(MAX_QUESTIONS, t.questions || 0)).map((q) => tick(TASKS, qKey(t, q), on));

// A goal, or one of its days, by id. This week and next week, or further ahead with `weeks`.
function find(s, id, weeks = 1) {
  for (let i = 0; i <= weeks; i++) {
    for (const g of weekGoals(s.plan, addDays(s.week, 7 * i))) {
      if (g.id === id) return { g, p: null };
      const p = g.parts.find((x) => x.id === id);
      if (p) return { g, p };
    }
  }
  throw new ToolError(`No goal with that id ${weeks > 1 ? 'in the coming weeks' : 'this week or next week'}. Read the plan again: ids change when goals are moved.`);
}

const uid = () => `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// Every op of one change gets the same time: that's how the app knows which questions were
// ticked along with a day.
const send = async (ctx, ops) => {
  const updated = Date.now();
  if (ops.length && !(await ctx.applyOps(ctx.env.DB, ops.map((op) => ({ ...op, updated })))).saved) throw new ToolError('The planner was busy saving another change. Try again.');
};

function homeworkById(s, id) {
  const t = findTask(s.plan, id);
  if (!t) throw new ToolError('No homework with that id. Read the plan again.');
  return t;
}

// Handed in (or finished): every question is done, this week's session counts as done, and later
// weeks' days are hidden, so "open again" can bring them back.
async function handIn(ctx, s, t) {
  const tt = s.ticks[TASKS];
  const ops = [tick(TASKS, t.id, true)];
  for (let q = 1; q <= (t.questions || 0); q++) if (!tt[qKey(t, q)]?.done) ops.push(tick(TASKS, qKey(t, q), true));
  for (const g of taskGoals(s.plan, t)) if (g.week === s.week && !goalDone(s.ticks[s.week], g)) ops.push(tick(g.week, g.id, true));
  const plan = structuredClone(s.plan);
  for (const g of plan.goals) if (g.taskId === t.id && g.week > s.week && !g.deleted) { g.deleted = true; g.byHandIn = true; }
  const patch = diffPlan(s.plan, plan);
  if (patch) ops.push({ type: 'plan-patch', patch });
  await send(ctx, ops);
}

// Homework with no due date is finished once its last question is done, as in the app.
async function finishIfDone(ctx, taskId) {
  const s = await load(ctx.env, ctx.loadCore);
  const t = findTask(s.plan, taskId); const tt = s.ticks[TASKS];
  if (!t || hasDue(t) || taskDone(tt, t)) return;
  const pr = taskProgress(tt, t);
  if (!pr.of || pr.left) return;
  await handIn(ctx, s, t);
}

async function setHomeworkDone(ctx, { homework, done }) {
  const s = await load(ctx.env, ctx.loadCore);
  const t = homeworkById(s, homework);
  if (taskDone(s.ticks[TASKS], t) !== done) {
    if (done) await handIn(ctx, s, t);
    else {
      // Its questions stay ticked, as in the app.
      const ops = [tick(TASKS, t.id, false)];
      for (const g of taskGoals(s.plan, t)) if (g.week >= s.week && s.ticks[g.week]?.[g.id]?.done) ops.push(tick(g.week, g.id, false));
      const plan = structuredClone(s.plan);
      for (const g of plan.goals) if (g.taskId === t.id && g.byHandIn) { delete g.deleted; delete g.byHandIn; }
      const patch = diffPlan(s.plan, plan);
      if (patch) ops.push({ type: 'plan-patch', patch });
      await send(ctx, ops);
    }
  }
  return { homework: t.id, title: fullTitle(t), done };
}

async function setGoalDone(ctx, { id, done }) {
  const s = await load(ctx.env, ctx.loadCore);
  const { g, p } = find(s, id);
  const wt = s.ticks[g.week]; const tt = s.ticks[TASKS];
  const task = findTask(s.plan, g.taskId);
  const already = p ? partDone(wt, g, p) : goalDone(wt, g);
  if (already !== done) {
    const parts = p ? [p] : g.parts;
    const ops = [];
    if (done) {
      ops.push(tick(g.week, id, true));
      // A homework day's questions are ticked with it.
      if (task) ops.push(...qTicks(task, parts.filter((x) => !wt[x.id]?.done).flatMap((x) => x.qs || []).filter((q) => !tt[qKey(task, q)]?.done), true));
    } else {
      // Marked done as a whole: unticking one day keeps the other days ticked.
      if (p && wt[g.id]?.done) ops.push(tick(g.week, g.id, false), ...g.parts.filter((x) => x !== p).map((x) => tick(g.week, x.id, true)));
      ops.push(tick(g.week, id, false));
      if (!p) ops.push(...g.parts.filter((x) => wt[x.id]?.done).map((x) => tick(g.week, x.id, false)));
      // Only the questions its tick ticked: ones ticked on their own stay done.
      if (task) {
        const with_ = (x) => { const at = [x.id, g.id].filter((k) => wt[k]?.done).map((k) => wt[k].updated); return (x.qs || []).filter((q) => { const r = tt[qKey(task, q)]; return r?.done && at.includes(r.updated); }); };
        ops.push(...qTicks(task, parts.flatMap(with_), false));
      }
    }
    await send(ctx, ops);
    if (done && task) await finishIfDone(ctx, task.id);
  }
  return { id, title: fullTitle(g), ...(p ? { day: DAY_NAMES[p.day] } : {}), done };
}

async function setQuestionDone(ctx, { homework, question, done }) {
  const s = await load(ctx.env, ctx.loadCore);
  const t = homeworkById(s, homework);
  const { of } = taskProgress(s.ticks[TASKS], t);
  if (question < 1 || question > of) throw new ToolError(of ? `${fullTitle(t)} has questions 1 to ${of}.` : `${fullTitle(t)} has no question checklist.`);
  if (!!s.ticks[TASKS][qKey(t, question)]?.done !== done) {
    await send(ctx, [tick(TASKS, qKey(t, question), done)]);
    if (done) await finishIfDone(ctx, t.id);
  }
  const pr = taskProgress((await load(ctx.env, ctx.loadCore)).ticks[TASKS], t);
  return { homework: t.id, title: fullTitle(t), question, done, questionsDone: pr.done, questions: pr.of };
}

async function putOnDay(ctx, { id, day }) {
  const s = await load(ctx.env, ctx.loadCore);
  const { g, p } = find(s, id, ADD_AHEAD / 7); // as far ahead as add_goal puts them
  const d = DAY_NAMES.indexOf(day);
  const date = addDays(g.week, d);
  const task = findTask(s.plan, g.taskId);
  if (task && d < firstDay(task, g.week)) throw new ToolError(`${fullTitle(task)} only ${opensLabel(task, s.now.date)}.`);
  const out = { title: fullTitle(g), day, date, ...(task && date > dueBy(task) ? { warning: `That is after its due date, ${task.due}.` } : {}) };
  if (p?.day === d) return { id: p.id, ...out };
  const there = g.parts.find((x) => x.day === d);
  if (there && !p) return { id: there.id, ...out };

  const plan = structuredClone(s.plan);
  const goal = plan.goals.find((x) => x.id === g.id);
  const ops = [];
  let partId = p?.id;
  if (!p) {
    partId = uid();
    goal.parts.push({ id: partId, day: d, note: '', at: Date.now() });
  } else if (there) {
    // Already on that day: the two parts become one, done only if both were.
    const wt = s.ticks[g.week] || {}; // nothing is ticked further ahead than next week
    const to = goal.parts.find((x) => x.id === there.id);
    if (p.note && p.note !== to.note) to.note = to.note ? `${to.note} · ${p.note}`.slice(0, 120) : p.note;
    const qs = [...new Set([...(to.qs || []), ...(p.qs || [])])].sort((a, b) => a - b);
    if (qs.length) to.qs = qs;
    goal.parts = goal.parts.filter((x) => x.id !== p.id);
    if (wt[there.id]?.done && !partDone(wt, g, p) && !wt[g.id]?.done) ops.push(tick(g.week, there.id, false));
    partId = there.id;
  } else {
    const x = goal.parts.find((y) => y.id === p.id);
    x.day = d; x.at = Date.now();
  }
  await send(ctx, [{ type: 'plan-patch', patch: diffPlan(s.plan, plan) }, ...ops]);
  return { id: partId, ...out };
}

// A one-off goal on a date, without a time. A goal with the same name and course that's already
// in that week stays on the day it's on, so calling this again can't add it twice or undo a move.
const ADD_AHEAD = 56;
const checkDate = (key, v) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)) || addDays(v, 0) !== v) throw new ToolError(`"${key}" must be a real date, like 2027-01-03.`);
};
const courseKey = (name) => Object.keys(COURSES).find((k) => COURSES[k].name === name) || '';
async function addGoal(ctx, { title, course = '', date, note }) {
  const name = title.trim(); const text = note?.trim();
  if (!name || name.length > 120) throw new ToolError('"title" must have 1 to 120 characters.');
  if (text?.length > 120) throw new ToolError('"note" can have up to 120 characters.');
  checkDate('date', date);
  const s = await load(ctx.env, ctx.loadCore);
  const last = addDays(s.now.date, ADD_AHEAD);
  if (date < s.now.date || date > last) throw new ToolError(`"date" must be from ${s.now.date} to ${last}.`);

  const plan = structuredClone(s.plan);
  const week = weekOf(date); const day = dowOf(date);
  const made = { title: name, course: courseKey(course) };
  const same = (g) => !g.taskId && g.course === made.course && fullTitle(g).toLowerCase() === fullTitle(made).toLowerCase();
  let goal = weekGoals(plan, week).find(same);
  const added = !goal;
  if (added) { goal = { id: uid(), ...made, week, parts: [] }; plan.goals.push(goal); }
  if (!goal.parts.length) goal.parts.push({ id: uid(), day, note: '', at: Date.now() });
  // Split over several days, the note could belong to any of them: it's left alone.
  const [part] = goal.parts;
  if (text !== undefined && goal.parts.length === 1) part.note = text;
  const patch = diffPlan(s.plan, plan);
  if (patch) await send(ctx, [{ type: 'plan-patch', patch }]);
  return {
    id: part.id, title: fullTitle(goal), added, day: DAY_NAMES[part.day], date: addDays(week, part.day),
    ...(partNote(part) ? { note: partNote(part) } : {}),
    ...(goal.parts.length > 1 ? { alsoOn: goal.parts.slice(1).map((p) => DAY_NAMES[p.day]) } : {}),
  };
}

// New homework, waiting in Homework until it's put on days. One with the same name and course
// that's still open isn't added twice: only its number of questions changes, when one is given.
async function addHomework(ctx, { title, course, due, questions = 0 }) {
  const name = title.trim();
  if (!name || name.length > 120) throw new ToolError('"title" must have 1 to 120 characters.');
  if (questions < 0 || questions > MAX_QUESTIONS) throw new ToolError(`"questions" must be from 0 to ${MAX_QUESTIONS}.`);
  const s = await load(ctx.env, ctx.loadCore);
  const none = due === 'none';
  if (!none) {
    checkDate('due', due);
    if (due < s.now.date) throw new ToolError(`"due" can’t be before today, ${s.now.date}.`);
  }
  const made = { title: name, course: courseKey(course) };
  let task = openTasks(s.plan, s.ticks[TASKS]).find((t) => t.course === made.course && fullTitle(t).toLowerCase() === fullTitle(made).toLowerCase());
  const added = !task;
  if (added) {
    task = { id: uid(), ...made, due: none ? '' : due, questions, created: s.now.date };
    const plan = structuredClone(s.plan);
    (plan.tasks ||= []).push(task);
    await send(ctx, [{ type: 'plan-patch', patch: diffPlan(s.plan, plan) }]);
  }
  const changed = !added && questions > 0 && questions !== (task.questions || 0);
  if (changed) {
    const plan = structuredClone(s.plan);
    setQuestions(s, plan, task, questions);
    await send(ctx, [{ type: 'plan-patch', patch: diffPlan(s.plan, plan) }]);
    task = findTask(plan, task.id);
  }
  const dueKept = !added && (none ? '' : due) !== (task.due || '') ? ' Its due date stayed as it was: use set_due_date to change it.' : '';
  return {
    homework: task.id, title: fullTitle(task), added, due: task.due || 'none', dueText: dueLabel(task.due, s.now.date), questions: task.questions || 0,
    ...(added ? {} : { warning: `It was in the planner already, so ${changed ? 'only its number of questions was changed' : 'nothing was changed'}.${dueKept}` }),
  };
}

// A new number of questions in `plan`, as in the app: with fewer, the ones gone come off their days.
// Questions already ticked are never dropped from here.
function setQuestions(s, plan, task, n) {
  const tt = s.ticks[TASKS];
  const lost = Array.from({ length: MAX_QUESTIONS }, (_, i) => i + 1).filter((q) => q > n && q <= (task.questions || 0) && tt[qKey(task, q)]?.done);
  if (lost.length) throw new ToolError(`${fullTitle(task)} has question ${lost[lost.length - 1]} ticked already, so it can’t have only ${n}. Untick it first, or change the number in the app.`);
  findTask(plan, task.id).questions = n;
  for (const g of plan.goals) if (g.taskId === task.id) for (const x of g.parts) if (x.qs) { x.qs = x.qs.filter((q) => q <= n); if (!x.qs.length) delete x.qs; }
}

// A new due date in `plan`. The app offers the old date again when "No due date" is turned back off.
function setDue(plan, id, due) {
  const x = findTask(plan, id);
  if (due === (x.due || '')) return;
  if (due) { x.due = due; delete x.dueWas; } else { x.dueWas = x.due; x.due = ''; }
}

// Everything about homework but its days and ticks. All or nothing: one bad value changes nothing.
async function editHomework(ctx, { homework, title, course, due, opens, questions }) {
  const s = await load(ctx.env, ctx.loadCore);
  const t = homeworkById(s, homework);
  const plan = structuredClone(s.plan);
  const x = findTask(plan, t.id);
  if (title !== undefined) {
    x.title = title.trim();
    if (!x.title || x.title.length > 120) throw new ToolError('"title" must have 1 to 120 characters.');
  }
  if (course !== undefined) x.course = courseKey(course);
  if (openTasks(plan, s.ticks[TASKS]).some((y) => y.id !== t.id && y.course === x.course && fullTitle(y).toLowerCase() === fullTitle(x).toLowerCase())) throw new ToolError(`${fullTitle(x)} is in the planner already.`);
  // Its goal in every week has the same name and course.
  for (const g of plan.goals) if (g.taskId === t.id) { g.title = x.title; g.course = x.course; }
  if (due !== undefined) {
    if (due !== 'none') {
      checkDate('due', due);
      if (due < s.now.date && due !== t.due) throw new ToolError(`"due" can’t be before today, ${s.now.date}.`);
    }
    setDue(plan, t.id, due === 'none' ? '' : due);
  }
  if (opens !== undefined) {
    if (opens !== 'none') checkDate('opens', opens);
    const later = opens !== 'none' && opens > s.now.date;
    if (later) x.opens = opens; else delete x.opens;
    // It no longer joins the week it used to open in: an empty entry there goes.
    plan.goals = plan.goals.filter((g) => !(g.taskId === t.id && !g.parts.length && g.week >= s.week && !(later && g.week === weekOf(opens))));
  }
  if (hasOpens(x) && hasDue(x) && x.due < x.opens) throw new ToolError(`${fullTitle(x)} can’t be due ${x.due}, before it opens on ${x.opens}.`);
  if (questions !== undefined && questions !== (t.questions || 0)) {
    if (questions < 0 || questions > MAX_QUESTIONS) throw new ToolError(`"questions" must be from 0 to ${MAX_QUESTIONS}.`);
    setQuestions(s, plan, t, questions);
  }
  const patch = diffPlan(s.plan, plan);
  if (patch) await send(ctx, [{ type: 'plan-patch', patch }]);
  return { changed: !!patch, homework: taskOut({ ...s, plan }, x) };
}

// As in the app: past weeks keep what was done, this week and later lose its days.
async function deleteHomework(ctx, { homework }) {
  const s = await load(ctx.env, ctx.loadCore);
  const t = homeworkById(s, homework);
  const plan = structuredClone(s.plan);
  plan.tasks = plan.tasks.filter((x) => x.id !== t.id);
  const gone = taskGoals(s.plan, t).filter((g) => g.week >= s.week).flatMap((g) => g.parts.map((x) => addDays(g.week, x.day))).sort();
  plan.goals = plan.goals.filter((g) => !(g.taskId === t.id && g.week >= s.week));
  await send(ctx, [{ type: 'plan-patch', patch: diffPlan(s.plan, plan) }]);
  return { deleted: taskOut(s, t), ...(gone.length ? { offDays: gone } : {}) };
}

// A goal's name or course, or one day's note. An "Every week" goal changes from its week on, as in the app.
async function editGoal(ctx, { id, title, course, note }) {
  const s = await load(ctx.env, ctx.loadCore);
  const { g, p } = find(s, id, ADD_AHEAD / 7);
  const plan = structuredClone(s.plan);
  const goal = plan.goals.find((x) => x.id === g.id);
  const set = {};
  if (title !== undefined) {
    set.title = title.trim();
    if (!set.title || set.title.length > 120) throw new ToolError('"title" must have 1 to 120 characters.');
  }
  if (course !== undefined) set.course = courseKey(course);
  if (Object.keys(set).length) {
    if (g.taskId) throw new ToolError(`${fullTitle(g)} is homework: change its name or course with edit_homework.`);
    Object.assign(goal, set);
    const r = repeatOf(plan, goal);
    if (r) { Object.assign(r, set); for (const y of plan.goals) if (y.repeatId === r.id && y.week > goal.week) Object.assign(y, set); }
  }
  if (note !== undefined) {
    if (note.trim().length > 120) throw new ToolError('"note" can have up to 120 characters.');
    const part = p || (g.parts.length === 1 ? g.parts[0] : null);
    if (!part) throw new ToolError('A note belongs to one day: give the id of that day’s goal.');
    goal.parts.find((x) => x.id === part.id).note = note.trim();
  }
  const patch = diffPlan(s.plan, plan);
  if (patch) await send(ctx, [{ type: 'plan-patch', patch }]);
  const part = p && goal.parts.find((x) => x.id === p.id);
  return { id, title: fullTitle(goal), changed: !!patch, ...(part && partNote(part) ? { note: partNote(part) } : {}) };
}

// Homework on a date, as when it's dropped on a day in the app: it joins that week if it isn't in
// it yet. Its questions go to that day only, so other days from today on that aren't ticked lose them.
async function putHomework(ctx, { homework, date, questions }) {
  checkDate('date', date);
  const s = await load(ctx.env, ctx.loadCore);
  const t = homeworkById(s, homework);
  const last = addDays(s.now.date, ADD_AHEAD);
  if (date < s.now.date || date > last) throw new ToolError(`"date" must be from ${s.now.date} to ${last}.`);
  if (taskDone(s.ticks[TASKS], t)) throw new ToolError(`${fullTitle(t)} is already handed in.`);
  if (notOpen(t, date)) throw new ToolError(`${fullTitle(t)} only ${opensLabel(t, s.now.date)}.`);
  const { of } = taskProgress(s.ticks[TASKS], t);
  const qs = questions && [...new Set(questions)].sort((a, b) => a - b);
  if (qs?.some((q) => q < 1 || q > of)) throw new ToolError(of ? `${fullTitle(t)} has questions 1 to ${of}.` : `${fullTitle(t)} has no question checklist.`);

  const plan = structuredClone(s.plan);
  const week = weekOf(date); const day = dowOf(date); const id = taskGoalId(t.id, week);
  let goal = plan.goals.find((g) => g.id === id);
  if (!goal) { goal = { id, title: t.title, course: t.course, week, taskId: t.id, parts: [] }; plan.goals.push(goal); }
  delete goal.deleted; delete goal.byHandIn;
  let part = goal.parts.find((x) => x.day === day);
  if (!part) { part = { id: uid(), day, note: '', at: Date.now() }; goal.parts.push(part); }
  if (qs) {
    for (const g of taskGoals(plan, t)) {
      for (const x of g.parts) {
        if (x === part || !x.qs || addDays(g.week, x.day) < s.now.date || partDone(s.ticks[g.week], g, x)) continue;
        x.qs = x.qs.filter((q) => !qs.includes(q));
        if (!x.qs.length) delete x.qs;
      }
    }
    if (qs.length) part.qs = qs; else delete part.qs;
  }
  const patch = diffPlan(s.plan, plan);
  if (patch) await send(ctx, [{ type: 'plan-patch', patch }]);
  return {
    id: part.id, title: fullTitle(t), day: DAY_NAMES[day], date, ...(partNote(part) ? { note: partNote(part) } : {}),
    ...(date > dueBy(t) ? { warning: `That is after its due date, ${t.due}.` } : {}),
  };
}

// Takes a goal off a day or, on its last day, out of its week. As in the app, homework stays in
// Homework, and an "Every week" goal only skips this week.
async function removeGoal(ctx, { id }) {
  const s = await load(ctx.env, ctx.loadCore);
  const { g, p } = find(s, id, ADD_AHEAD / 7);
  const plan = structuredClone(s.plan);
  const goal = plan.goals.find((x) => x.id === g.id);
  const left = p ? g.parts.filter((x) => x.id !== p.id) : [];
  if (left.length) goal.parts = goal.parts.filter((x) => x.id !== p.id);
  // Kept as deleted, or its week would add it again.
  else if (g.taskId || g.repeatId) { goal.deleted = true; goal.parts = []; }
  else plan.goals = plan.goals.filter((x) => x !== goal);
  await send(ctx, [{ type: 'plan-patch', patch: diffPlan(s.plan, plan) }]);
  return {
    title: fullTitle(g), week: g.week, removed: left.length ? DAY_NAMES[p.day] : 'the whole goal',
    ...(left.length ? { stillOn: left.map((x) => DAY_NAMES[x.day]) } : {}),
    ...(g.taskId ? { homework: 'still in Homework' } : {}),
    ...(g.repeatId && !left.length ? { repeats: 'skipped for that week only' } : {}),
  };
}

async function setDueDate(ctx, { homework, due }) {
  const s = await load(ctx.env, ctx.loadCore);
  const t = homeworkById(s, homework);
  const none = due === 'none';
  if (!none) {
    checkDate('due', due);
    if (due < s.now.date) throw new ToolError(`"due" can’t be before today, ${s.now.date}.`);
    if (hasOpens(t) && due < t.opens) throw new ToolError(`${fullTitle(t)} only ${opensLabel(t, s.now.date)}.`);
  }
  const before = t.due || '';
  if (before !== (none ? '' : due)) {
    const plan = structuredClone(s.plan);
    setDue(plan, t.id, none ? '' : due);
    await send(ctx, [{ type: 'plan-patch', patch: diffPlan(s.plan, plan) }]);
  }
  return { homework: t.id, title: fullTitle(t), was: before || 'none', due, dueText: dueLabel(none ? '' : due, s.now.date) };
}

// ---------- Tools ----------
const READ = { readOnlyHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const DELETE = { ...WRITE, destructiveHint: true, idempotentHint: false };
const object = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });

const TOOLS = [
  {
    name: 'get_today', title: 'Today’s plan', annotations: READ, inputSchema: object({}),
    description: 'Today in the study planner (Israel time): the goals on today with their ids, those behind from earlier this week, this week’s goals with no day yet, open homework with due dates and questions left, and today’s classes.',
    run: async (ctx) => today(await load(ctx.env, ctx.loadCore)),
  },
  {
    name: 'get_week', title: 'Week plan', annotations: READ,
    description: 'A whole week in the study planner, Sunday to Saturday: each day’s goals (with ids) and classes, goals with no day yet, and open homework.',
    inputSchema: object({ week: { type: 'string', enum: ['this', 'next'], description: 'Which week. Default: this.' } }, []),
    run: async (ctx, a) => weekView(await load(ctx.env, ctx.loadCore), a.week),
  },
  {
    name: 'list_homework', title: 'All homework', annotations: READ, inputSchema: object({}),
    description: 'All homework in the study planner: what’s open, with ids, due dates and questions left, and what’s been handed in, newest first.',
    run: async (ctx) => homeworkList(await load(ctx.env, ctx.loadCore)),
  },
  {
    name: 'set_goal_done', title: 'Tick a goal', annotations: WRITE, run: setGoalDone,
    description: 'Ticks or unticks a goal. An id from a day ticks only that day’s part; an id from withoutADay ticks the whole goal. Homework questions planned for that day are ticked with it.',
    inputSchema: object({ id: { type: 'string', description: 'The goal’s id, from get_today or get_week.' }, done: { type: 'boolean' } }),
  },
  {
    name: 'set_question_done', title: 'Tick a homework question', annotations: WRITE, run: setQuestionDone,
    description: 'Ticks or unticks one question of a homework.',
    inputSchema: object({ homework: { type: 'string', description: 'The homework’s id, from get_today or get_week.' }, question: { type: 'integer', minimum: 1 }, done: { type: 'boolean' } }),
  },
  {
    name: 'put_on_day', title: 'Put a goal on a day', annotations: WRITE, run: putOnDay,
    description: 'Puts a goal on a day of its own week. An id from a day moves that part to the new day; an id from withoutADay places the goal; an id from add_goal works for later weeks too. It can’t move a goal to another week.',
    inputSchema: object({ id: { type: 'string', description: 'The goal’s id, from get_today, get_week or add_goal.' }, day: { type: 'string', enum: DAY_NAMES } }),
  },
  {
    name: 'add_goal', title: 'Add a goal', annotations: WRITE, run: addGoal,
    description: 'Adds a goal on a date, with no time, up to 8 weeks ahead. If that week already has a goal with the same title and course, nothing is added and it stays on its day; only its note is updated, when one is given. The app shows this week and next week, so later ones appear when their week is next. Not for homework: use put_homework.',
    inputSchema: object({
      title: { type: 'string', description: 'Without the course, like "Tutorial 9".' },
      course: { type: 'string', enum: Object.values(COURSES).map((c) => c.name), description: 'Leave out for a general goal.' },
      date: { type: 'string', description: 'YYYY-MM-DD, today or later.' },
      note: { type: 'string', description: 'A short note shown with the goal, like "5 questions".' },
    }, ['title', 'date']),
  },
  {
    name: 'add_homework', title: 'Add homework', annotations: WRITE, run: addHomework,
    description: 'Adds new homework to the Homework list, with its due date and number of questions. It isn’t on any day yet: use put_homework for that. Homework with the same title and course that’s still open isn’t added again: only its number of questions is changed, when one is given, so call this again once you know the number.',
    inputSchema: object({
      title: { type: 'string', description: 'Without the course, like "HW 9".' },
      course: { type: 'string', enum: Object.values(COURSES).map((c) => c.name) },
      due: { type: 'string', description: 'YYYY-MM-DD, today or later, or "none" for no due date.' },
      questions: { type: 'integer', minimum: 0, maximum: MAX_QUESTIONS, description: 'How many questions it has, for its checklist. Leave out if it isn’t known: it then has no checklist.' },
    }, ['title', 'course', 'due']),
  },
  {
    name: 'put_homework', title: 'Put homework on a day', annotations: WRITE, run: putHomework,
    description: 'Puts homework on a date, with no time, up to 8 weeks ahead, with the questions to do that day. Call it once for each day to split homework over several days. Those questions leave the homework’s other days that aren’t ticked yet. To take it off a day, use remove_goal with the id this returns.',
    inputSchema: object({
      homework: { type: 'string', description: 'The homework’s id, from its list in get_today or get_week, or from add_homework.' },
      date: { type: 'string', description: 'YYYY-MM-DD, today or later.' },
      questions: { type: 'array', items: { type: 'integer', minimum: 1 }, description: 'The questions for that day, like [2, 3]. Leave out to keep the day’s questions as they are.' },
    }, ['homework', 'date']),
  },
  {
    name: 'remove_goal', title: 'Remove a goal', annotations: DELETE, run: removeGoal,
    description: 'Takes a goal off a day. If that’s its only day, or the id is from withoutADay, the goal leaves its week. Homework stays in Homework, with its questions, and an "Every week" goal comes back the week after.',
    inputSchema: object({ id: { type: 'string', description: 'The goal’s id, from get_today, get_week, add_goal or put_homework.' } }),
  },
  {
    name: 'set_due_date', title: 'Change a due date', annotations: WRITE, run: setDueDate,
    description: 'Changes when homework is due, or sets no due date.',
    inputSchema: object({
      homework: { type: 'string', description: 'The homework’s id, from its list in get_today or get_week, or from add_homework.' },
      due: { type: 'string', description: 'YYYY-MM-DD, today or later, or "none" for no due date.' },
    }),
  },
  {
    name: 'edit_homework', title: 'Edit homework', annotations: WRITE, run: editHomework,
    description: 'Changes homework: its name, course, due date, opening date or number of questions. Only what’s given changes. Its days and ticked questions stay.',
    inputSchema: object({
      homework: { type: 'string', description: 'The homework’s id, from its list in list_homework, get_today or get_week, or from add_homework.' },
      title: { type: 'string', description: 'Without the course, like "HW 9".' },
      course: { type: 'string', enum: Object.values(COURSES).map((c) => c.name) },
      due: { type: 'string', description: 'YYYY-MM-DD, today or later, or "none" for no due date.' },
      opens: { type: 'string', description: 'The date it opens, YYYY-MM-DD, or "none" if it’s open already.' },
      questions: { type: 'integer', minimum: 0, maximum: MAX_QUESTIONS, description: 'How many questions it has. 0 for no checklist.' },
    }, ['homework']),
  },
  {
    name: 'set_homework_done', title: 'Hand in homework', annotations: WRITE, run: setHomeworkDone,
    description: 'Marks homework as handed in (or finished, with no due date), which ticks all its questions and hides its days in later weeks, or opens it again.',
    inputSchema: object({ homework: { type: 'string', description: 'The homework’s id, from list_homework, get_today or get_week.' }, done: { type: 'boolean' } }),
  },
  {
    name: 'delete_homework', title: 'Delete homework', annotations: DELETE, run: deleteHomework,
    description: 'Deletes homework for good, with its days in this week and later. Only when the person asked for that: for homework that’s done, use set_homework_done, and to take it off one day, remove_goal. Gives back what was deleted.',
    inputSchema: object({ homework: { type: 'string', description: 'The homework’s id, from list_homework, get_today or get_week.' } }),
  },
  {
    name: 'edit_goal', title: 'Edit a goal', annotations: WRITE, run: editGoal,
    description: 'Changes a goal’s name or course, or the note on one of its days. Only what’s given changes. An "Every week" goal gets the new name in later weeks too. For homework only the note: its name and course change with edit_homework.',
    inputSchema: object({
      id: { type: 'string', description: 'The goal’s id, from get_today, get_week or add_goal.' },
      title: { type: 'string', description: 'Without the course, like "Tutorial 9".' },
      course: { type: 'string', enum: Object.values(COURSES).map((c) => c.name) },
      note: { type: 'string', description: 'A short note, like "5 questions". Empty for none.' },
    }, ['id']),
  },
];

function checkArgs(schema, args) {
  for (const k of schema.required) if (args[k] === undefined) throw new ToolError(`"${k}" is missing.`);
  for (const [k, v] of Object.entries(args)) {
    const p = schema.properties[k];
    if (!p) throw new ToolError(`There is no "${k}" here.`);
    if (p.type === 'array') {
      if (!Array.isArray(v) || !v.every(Number.isInteger)) throw new ToolError(`"${k}" must be a list of whole numbers.`);
      continue;
    }
    if (p.type === 'integer' ? !Number.isInteger(v) : typeof v !== p.type) throw new ToolError(`"${k}" must be ${p.type === 'integer' ? 'a whole number' : `a ${p.type}`}.`);
    if (p.enum && !p.enum.includes(v)) throw new ToolError(`"${k}" must be one of: ${p.enum.join(', ')}.`);
  }
}

// ---------- Protocol ----------
class RpcError extends Error { constructor(code, message) { super(message); this.code = code; } }

async function call(ctx, method, params) {
  if (method === 'initialize') {
    return {
      protocolVersion: VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: { name: 'study-planner', title: 'Study planner', version: '1.5.0' },
      instructions: 'The person’s own study planner. Weeks start on Sunday, times are Israel time. Read with get_today or get_week before changing anything, and use the ids they give.',
    };
  }
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools: TOOLS.map(({ run, ...t }) => t) };
  if (method === 'tools/call') {
    const tool = TOOLS.find((t) => t.name === params?.name);
    if (!tool) throw new RpcError(-32602, `Unknown tool: ${params?.name}`);
    try {
      const args = params.arguments ?? {};
      checkArgs(tool.inputSchema, args);
      const data = await tool.run(ctx, args);
      return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
    } catch (err) {
      if (!(err instanceof ToolError)) { console.error(err); return { content: [{ type: 'text', text: 'The planner had a problem. Try again.' }], isError: true }; }
      return { content: [{ type: 'text', text: err.message }], isError: true };
    }
  }
  throw new RpcError(-32601, `Unknown method: ${method}`);
}

const reply = (data, status = 200) => new Response(data === null ? null : JSON.stringify(data), { status, headers: { 'Cache-Control': 'no-store', ...(data === null ? {} : { 'Content-Type': 'application/json' }) } });

// `ctx`: { env, loadCore, applyOps }. The caller has checked the token already.
export async function handleMcp(request, ctx) {
  // No event stream and no sessions: every request is answered on its own.
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const body = await request.json().catch(() => undefined);
  if (body === undefined) return reply({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not JSON' } }, 400);
  const out = [];
  for (const m of Array.isArray(body) ? body.slice(0, 20) : [body]) {
    if (!m || typeof m.method !== 'string') { out.push({ jsonrpc: '2.0', id: m?.id ?? null, error: { code: -32600, message: 'Not a request' } }); continue; }
    if (m.id === undefined) continue; // a notification
    try { out.push({ jsonrpc: '2.0', id: m.id, result: await call(ctx, m.method, m.params) }); }
    catch (err) { out.push({ jsonrpc: '2.0', id: m.id, error: { code: err.code || -32603, message: err.code ? err.message : 'The planner had a problem' } }); }
  }
  if (!out.length) return reply(null, 202);
  return reply(Array.isArray(body) ? out : out[0]);
}
