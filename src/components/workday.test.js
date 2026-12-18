import assert from 'node:assert/strict';
import test from 'node:test';
import { findTask, legacyBlock, tasksFor, withTask, workdayPeople } from './workday.js';

const workspace = {
  columns: [{ id: 'backlog' }, { id: 'in-progress' }, { id: 'live' }, { id: 'graveyard' }],
  groups: [{ id: 'core', name: 'Core', members: ['Priya', 'Sam'] }],
};

const project = (id, status, items, extra = {}) => ({ id, title: id, status, blocked: false, blockedReason: '', subtasks: { items }, ...extra });

test('workdayPeople lists group members and task owners once each, ignoring case', () => {
  const projects = [project('a', 'backlog', [{ text: 'x', owners: ['Mason', 'sam'] }, { text: 'no owner' }])];
  assert.deepEqual(workdayPeople(workspace, projects), ['Mason', 'Priya', 'Sam']);
});

test('workdayPeople leaves out people whose only tasks are on retired projects', () => {
  const projects = [project('old', 'graveyard', [{ text: 'x', owners: ['Jordan'] }])];
  assert.deepEqual(workdayPeople(workspace, projects), ['Priya', 'Sam']);
});

test('tasksFor collects a person\'s tasks across projects in board order, ignoring case', () => {
  const projects = [
    project('live', 'live', [{ text: 'live task', owners: ['Sam'] }]),
    project('first', 'backlog', [{ text: 'mine', owners: ['SAM', 'Priya'] }, { text: 'theirs', owners: ['Priya'] }, { text: 'nobody' }]),
    project('second', 'in-progress', [{ text: 'also mine', owners: ['sam'] }]),
    project('third', 'backlog', [{ text: 'mine too', owners: ['Sam'] }]),
  ];
  const { open, done } = tasksFor('Sam', projects, workspace);
  assert.deepEqual(open.map((t) => [t.project.id, t.text]), [
    ['first', 'mine'],
    ['third', 'mine too'],
    ['second', 'also mine'],
    ['live', 'live task'],
  ]);
  assert.deepEqual(done, []);
});

test('tasksFor keeps each row distinct when a project has identical tasks', () => {
  const projects = [project('a', 'backlog', [{ text: 'same', owners: ['Sam'] }, { text: 'same', owners: ['Sam'] }])];
  const [first, second] = tasksFor('Sam', projects, workspace).open;
  assert.notEqual(first.key, second.key);
});

test('tasksFor leaves out retired projects and does not reorder the list it was given', () => {
  const projects = [project('b', 'live', []), project('old', 'graveyard', [{ text: 'x', owners: ['Sam'] }]), project('a', 'backlog', [])];
  assert.deepEqual(tasksFor('Sam', projects, workspace).open, []);
  assert.deepEqual(projects.map((p) => p.id), ['b', 'old', 'a']);
});

test('finished tasks are split out, most recent first', () => {
  const items = [
    { text: 'older', done: true, doneAt: '2026-10-01T10:00:00.000Z', owners: ['Sam'] },
    { text: 'open', done: false, owners: ['Sam'] },
    { text: 'newer', done: true, doneAt: '2026-10-20T10:00:00.000Z', owners: ['Sam'] },
    { text: 'no date', done: true, owners: ['Sam'] },
  ];
  const { open, done } = tasksFor('Sam', [project('a', 'backlog', items)], workspace);
  assert.deepEqual(open.map((t) => t.text), ['open']);
  assert.deepEqual(done.map((t) => t.text), ['newer', 'older', 'no date']);
});

test('a blocked task says so itself, and is never also a potential blocker', () => {
  const projects = [project('p', 'backlog', [{ text: 'stuck', owners: ['Sam'], blocked: true, blockedReason: 'Waiting on vendor' }, { text: 'free', owners: ['Sam'] }])];
  const { open } = tasksFor('Sam', projects, workspace);
  assert.deepEqual(open.map((t) => [t.text, t.blocked ?? false, t.blockedReason ?? '', t.potentialBlocker]), [
    ['free', false, '', false],
    ['stuck', true, 'Waiting on vendor', false],
  ]);
});

test('a project blocked as a whole by an older version marks its open tasks as potentially blocked, and nothing else', () => {
  const projects = [
    project('stuck', 'backlog', [{ text: 'open', owners: ['Sam'] }, { text: 'finished', done: true, owners: ['Sam'] }], {
      blocked: true,
      blockers: [{ reason: 'Waiting on vendor', tasks: [], project: true }],
    }),
    project('fine', 'backlog', [{ text: 'clear', owners: ['Sam'] }]),
  ];
  const { open, done } = tasksFor('Sam', projects, workspace);
  assert.deepEqual(open.map((t) => [t.text, t.potentialBlocker]), [['open', true], ['clear', false]]);
  assert.equal(legacyBlock(open[0].project), 'Waiting on vendor');
  assert.equal(legacyBlock(open[1].project), null);
  assert.equal(done[0].potentialBlocker, false);
  // The task itself is not marked blocked; only the label says anything about it.
  assert.equal('blocked' in open[0], false);
});

test('findTask follows a task that moved, and refuses one it can\'t be sure of', () => {
  const items = [{ text: 'a' }, { text: 'b' }, { text: 'b' }, { text: 'c' }];
  assert.equal(findTask(items, 'a'), 0);
  assert.equal(findTask(items, 'c'), 3);
  assert.equal(findTask(items, 'gone'), -1);
  assert.equal(findTask(items, 'b'), -1);
});

test('withTask changes one task and keeps everything else on the list', () => {
  const items = [{ text: 'a', owners: ['Sam'], doc: 'notes' }, { text: 'b', done: true, doneAt: 'then' }];
  const changed = withTask(items, 0, { issue: 'x' });
  assert.deepEqual(changed, [{ text: 'a', owners: ['Sam'], doc: 'notes', issue: 'x' }, items[1]]);
  assert.deepEqual(JSON.parse(JSON.stringify(withTask(changed, 0, { issue: undefined }))), items);
});

test('tasksFor lists blocked tasks after the rest, each half still in board order', () => {
  const projects = [
    project('first', 'backlog', [{ text: 'stuck', owners: ['Sam'], blocked: true }, { text: 'free', owners: ['Sam'] }]),
    project('second', 'in-progress', [{ text: 'also stuck', owners: ['Sam'], blocked: true }, { text: 'also free', owners: ['Sam'] }]),
  ];
  assert.deepEqual(
    tasksFor('Sam', projects, workspace).open.map((t) => t.text),
    ['free', 'also free', 'stuck', 'also stuck'],
  );
});
