// What the workday page lists. No React here, so it can be unit tested.

import { GRAVEYARD_STATUS } from '../api.js';

const lower = (s) => String(s).toLowerCase();

// A retired project's leftover tasks aren't anyone's work.
const inPlay = (projects) => projects.filter((p) => p.status !== GRAVEYARD_STATUS);

// Everyone in a group, plus anyone who owns a task. Names are matched ignoring case; the first
// spelling seen is the one shown.
export function workdayPeople(workspace, projects) {
  const seen = new Map();
  const owners = inPlay(projects).flatMap((p) => (p.subtasks.items ?? []).flatMap((t) => t.owners ?? []));
  for (const n of [...workspace.groups.flatMap((g) => g.members), ...owners]) if (!seen.has(lower(n))) seen.set(lower(n), n);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

// Where a task is now, going by its text, since this page's copy can be out of date and tasks have
// no id. -1 if it has gone or been reworded, or if two tasks read the same and it can't be told apart.
export function findTask(items, text) {
  const found = items.flatMap((t, i) => (t.text === text ? [i] : []));
  return found.length === 1 ? found[0] : -1;
}

// The whole list with one task changed, because tasks are saved as a list.
export function withTask(items, index, fields) {
  return items.map((t, i) => (i === index ? { ...t, ...fields } : t));
}

// Open tasks follow the board: column by column, then each project's own order, with blocked ones last. A task carries its
// own `blocked` flag and reason. `potentialBlocker` is only for a project still blocked as a whole
// by a version before 2.1: that may have nothing to do with this task, and a finished task can't
// be held up by it.
export function tasksFor(person, projects, workspace) {
  const name = lower(person);
  const column = (p) => workspace.columns.findIndex((c) => c.id === p.status);
  const rows = inPlay(projects)
    .sort((a, b) => column(a) - column(b))
    .flatMap((p) =>
      (p.subtasks.items ?? [])
        .map((t, i) => ({ ...t, key: `${p.id}/${i}`, project: p, potentialBlocker: !t.done && !t.blocked && legacyBlock(p) !== null }))
        .filter((t) => (t.owners ?? []).some((o) => lower(o) === name)),
    );
  // Blocked tasks go last: the ones that can be worked on today come first. The sort is stable,
  // so each half keeps the board order.
  return {
    open: rows.filter((t) => !t.done).sort((a, b) => Boolean(a.blocked) - Boolean(b.blocked)),
    done: rows.filter((t) => t.done).sort((a, b) => String(b.doneAt ?? '').localeCompare(String(a.doneAt ?? ''))),
  };
}

// The reason on a project blocked as a whole by a version before 2.1, '' if it gave none, or
// null if the project has no such flag.
export function legacyBlock(project) {
  const b = (project.blockers ?? []).find((x) => x.project);
  return b ? b.reason : null;
}
