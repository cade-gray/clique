import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { usePhone } from '../usePhone.js';
import { navigate } from '../App.jsx';
import { Tag, formatDateTime, timeAgo } from './props.jsx';
import ProjectPeek, { PanelIcon } from './ProjectPeek.jsx';
import ScheduleButton from './ScheduleButton.jsx';
import { AddNotes, IssueLink, TaskDoc, TaskIssue } from './TaskLinks.jsx';
import { findTask, legacyBlock, tasksFor, withTask, workdayPeople } from './workday.js';

const POLL_MS = 30000;
const PERSON_KEY = 'clique-workday-person';

function rememberedPerson() {
  try {
    return localStorage.getItem(PERSON_KEY);
  } catch {
    return null;
  }
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

// One person's tasks from every project, for planning a day. `person` comes from the link, so a
// page can be bookmarked; a bare link opens on whoever this browser last picked.
export default function WorkdayView({ workspace, person }) {
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState(null);
  const [failed, setFailed] = useState(null);
  const queue = useRef(Promise.resolve());
  const phone = usePhone();
  // The project open in the side panel, if any.
  const [peekId, setPeekId] = useState(null);
  // Tasks checked off here, by key, with the place they had among the open ones. They stay there,
  // struck through, until another person is picked, so nothing moves under the pointer.
  const [held, setHeld] = useState(() => new Map());

  const load = useCallback(
    () =>
      api.projects({ subtasks: true }).then(
        (p) => {
          setProjects(p);
          setError(null);
        },
        setError,
      ),
    [],
  );

  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), POLL_MS);
    window.addEventListener('focus', load);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', load);
    };
  }, [load]);

  // Tasks are saved as a whole list and this page's copy can be 30 seconds old, so a change starts
  // from the project as it is now. Saving the copy could undo someone's edit on the project page.
  // Changes run one after another, so ticking two tasks quickly saves both, each on top of the other.
  function change(task, apply) {
    const run = async () => {
      setFailed(null);
      try {
        const { subtasks } = await api.project(task.project.id);
        const index = findTask(subtasks, task.text);
        if (index < 0) throw new Error('This task has changed, or another has the same text. Refresh, or use the project page.');
        await apply(subtasks, index);
      } catch (e) {
        setFailed({ key: task.key, message: e.message });
      }
    };
    queue.current = queue.current.then(run).finally(load);
    return queue.current;
  }

  // Checking off here works like on the project page: it records when, and the event log notes it.
  function setDone(task, isDone, place) {
    setHeld((m) => {
      const next = new Map(m);
      if (isDone) next.set(task.key, place);
      else next.delete(task.key);
      return next;
    });
    setProjects((list) =>
      list.map((p) =>
        p.id !== task.project.id
          ? p
          : { ...p, subtasks: { ...p.subtasks, items: p.subtasks.items.map((t, i) => (`${p.id}/${i}` === task.key ? { ...t, done: isDone } : t)) } },
      ),
    );
    return change(task, (subtasks, index) =>
      api.updateProject(task.project.id, { subtasks: withTask(subtasks, index, { done: isDone, doneAt: isDone ? new Date().toISOString() : undefined }) }),
    );
  }

  function setIssue(task, issue) {
    return change(task, (subtasks, index) => api.updateProject(task.project.id, { subtasks: withTask(subtasks, index, { issue }) }));
  }

  // Notes someone has added since this page last loaded are opened, rather than a second page made.
  function openNotes(task) {
    const { id } = task.project;
    return change(task, async (subtasks, index) => {
      let { doc } = subtasks[index];
      if (!doc) {
        doc = (await api.createPage(id, { title: subtasks[index].text })).id;
        await api.updateProject(id, { subtasks: withTask(subtasks, index, { doc }) });
      }
      navigate(`#/p/${encodeURIComponent(id)}/${encodeURIComponent(doc)}`);
    });
  }

  function pick(name) {
    try {
      if (name) localStorage.setItem(PERSON_KEY, name);
      else localStorage.removeItem(PERSON_KEY);
    } catch {
      // storage unavailable; the choice just won't be remembered
    }
    navigate(name ? `#/workday/${encodeURIComponent(name)}` : '#/workday');
  }

  const people = projects ? workdayPeople(workspace, projects) : [];
  const wanted = (person ?? rememberedPerson() ?? '').toLowerCase();
  const current = people.find((n) => n.toLowerCase() === wanted) ?? '';
  useEffect(() => {
    setHeld(new Map());
    setPeekId(null);
  }, [current]);

  const { open, done } = useMemo(() => {
    const all = current && projects ? tasksFor(current, projects, workspace) : { open: [], done: [] };
    const shown = [...all.open];
    const stays = all.done.filter((t) => held.has(t.key)).sort((a, b) => held.get(a.key) - held.get(b.key));
    for (const t of stays) shown.splice(Math.min(held.get(t.key), shown.length), 0, t);
    return { open: shown, done: all.done.filter((t) => !held.has(t.key)) };
  }, [current, projects, workspace, held]);

  // The panel steps through this person's projects in the order their tasks are listed.
  const projectIds = useMemo(() => [...new Set(open.map((t) => t.project.id))], [open]);
  const peekPosition = projectIds.indexOf(peekId);
  const stepPeek = (by) => {
    if (!projectIds.length) return;
    const at = peekPosition < 0 ? 0 : Math.min(projectIds.length - 1, Math.max(0, peekPosition + by));
    setPeekId(projectIds[at]);
  };
  useEffect(() => {
    if (!peekId) return;
    document.querySelector(`.workday-task[data-project="${CSS.escape(peekId)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [peekId]);
  const togglePeek = (id) => setPeekId((o) => (o === id ? null : id));

  if (error && !projects) return <div className="banner error">Could not load the tasks: {error.message}</div>;
  if (!projects) return <div className="loading">Loading…</div>;

  const openCount = open.filter((t) => !t.done).length;
  const projectCount = new Set(open.filter((t) => !t.done).map((t) => t.project.id)).size;

  return (
    <div className={`settings workday ${peekId ? 'with-peek' : ''}`}>
      <h2>Workday</h2>
      <div className="workday-picker">
        <label htmlFor="workday-person">Person</label>
        <select id="workday-person" value={current} onChange={(e) => pick(e.target.value)}>
          <option value="">Choose a person</option>
          {people.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        {current && (
          <span className="muted small">
            {plural(openCount, 'open task')} across {plural(projectCount, 'project')}
          </span>
        )}
      </div>

      {!current && <p className="muted">Pick a person to see their tasks from every project.</p>}
      {current && openCount === 0 && open.length === 0 && <p className="muted">{current} has no open tasks.</p>}

      {open.length > 0 && (
        <ul className="workday-list">
          {open.map((t, i) => (
            <WorkdayTask
              key={t.key}
              task={t}
              workspace={workspace}
              error={failed?.key === t.key ? failed.message : null}
              peeking={peekId === t.project.id}
              onPeek={togglePeek}
              onDone={(d) => setDone(t, d, i)}
              onAddNotes={openNotes}
              onIssue={setIssue}
            />
          ))}
        </ul>
      )}

      {done.length > 0 && (
        <details className="subtask-history">
          <summary>Done ({done.length})</summary>
          <ul className="workday-list">
            {done.map((t) => (
              <WorkdayTask
                key={t.key}
                task={t}
                workspace={workspace}
                error={failed?.key === t.key ? failed.message : null}
                peeking={peekId === t.project.id}
                onPeek={togglePeek}
                onDone={(d) => setDone(t, d, 0)}
              />
            ))}
          </ul>
        </details>
      )}
      {peekId && (
        <ProjectPeek
          projectId={peekId}
          workspace={workspace}
          position={Math.max(0, peekPosition)}
          count={Math.max(projectIds.length, 1)}
          onStep={stepPeek}
          onClose={() => setPeekId(null)}
          onSaved={load}
          phone={phone}
        />
      )}
    </div>
  );
}

// A click on the card, away from its links and buttons, opens the task's project in the panel.
function WorkdayTask({ task, workspace, error, peeking, onPeek, onDone, onAddNotes, onIssue }) {
  const { project } = task;
  const projectLink = `#/p/${encodeURIComponent(project.id)}`;
  const projectUrl = `${window.location.href.split('#')[0]}${projectLink}`;
  const cardClick = (e) => {
    if (e.target.closest('a, button, input, label, select, textarea, .popover, .sheet') || window.getSelection()?.toString()) return;
    onPeek(project.id);
  };
  return (
    <li className={`workday-task ${task.done ? 'done' : ''} ${peeking ? 'peeking' : ''}`} data-project={project.id} onClick={cardClick}>
      <input
        type="checkbox"
        className="workday-check"
        checked={Boolean(task.done)}
        onChange={(e) => onDone(e.target.checked)}
        aria-label={task.done ? `Mark "${task.text}" as not done` : `Mark "${task.text}" as done`}
      />
      <div className="workday-body">
      <div className="workday-text">{task.text}</div>
      <div className="workday-meta">
        <a href={`#/p/${encodeURIComponent(project.id)}`}>{project.title}</a>
        <button className="row-peek workday-peek" aria-label={`Edit ${project.title} here`} aria-expanded={peeking} title="Edit project here" onClick={() => onPeek(project.id)}>
          <PanelIcon />
        </button>
        <span>{workspace.columns.find((c) => c.id === project.status)?.name}</span>
        {task.doneAt && <span title={formatDateTime(task.doneAt)}>{timeAgo(task.doneAt)}</span>}
        {task.blocked && <Tag color="red">⛔ Blocked</Tag>}
        {task.potentialBlocker && <Tag color="orange">Potential blocker</Tag>}
      </div>
      {task.blocked && task.blockedReason && <div className="workday-reason blocked">{task.blockedReason}</div>}
      {task.potentialBlocker && legacyBlock(project) && <div className="workday-reason">Project blocked: {legacyBlock(project)}</div>}
      {task.done ? (
        <div className="workday-actions">
          {task.doc && <TaskDoc page={{ id: task.doc, title: task.text }} base={projectLink} />}
          {task.issue && <IssueLink url={task.issue} repos={project.repos} />}
        </div>
      ) : (
        <div className="workday-actions">
          {/* Events and issues link to the task's project, which this person can act on, not to this list. */}
          <ScheduleButton text={task.text} projectId={project.id} doc={task.doc} projectTitle={project.title} url={projectUrl} />
          {task.doc ? <TaskDoc page={{ id: task.doc, title: task.text }} base={projectLink} /> : <AddNotes onClick={() => onAddNotes(task)} />}
          <TaskIssue issue={task.issue} repos={project.repos} text={task.text} projectId={project.id} doc={task.doc} url={projectUrl} onChange={(issue) => onIssue(task, issue)} />
        </div>
      )}
      {error && (
        <div className="workday-error" role="alert">
          {error}
        </div>
      )}
      </div>
    </li>
  );
}
