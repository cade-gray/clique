import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import { BlockedFlag } from './Blocked.jsx';
import { peopleFor } from './people.js';
import { BufferedTextarea, PeopleContext, PropertyInput, fitToContent, formatDateTime, timeAgo, toPeople } from './props.jsx';

const AUTHOR_KEY = 'clique-author'; // shared with Updates.jsx, so the name follows you between them
const SHOWN_UPDATES = 2;

function savedAuthor() {
  try {
    return localStorage.getItem(AUTHOR_KEY) ?? '';
  } catch {
    return '';
  }
}

// Commit whatever field is being typed in (its onBlur saves) before the panel moves on.
function commitFocused() {
  const el = document.activeElement;
  if (el && el !== document.body && el.closest?.('.peek')) el.blur();
}

// A side panel over the list for keeping one project current without leaving the list: its
// summary, its tasks and a new status update, in the order a status review goes through them.
// ‹ › (or ↑ ↓ when no field has focus) step through the projects in the list's current order.
export default function ProjectPeek({ projectId, workspace, position, count, onStep, onClose, onSaved, phone }) {
  const [project, setProject] = useState(null);
  const [error, setError] = useState(null);
  const [saveError, setSaveError] = useState(null);
  const panelRef = useRef(null);

  const load = useCallback(
    () =>
      api.project(projectId).then(
        (p) => {
          setProject(p);
          setError(null);
        },
        (e) => setError(e),
      ),
    [projectId],
  );

  useEffect(() => {
    setProject(null);
    setSaveError(null);
    load();
  }, [load]);

  // Keyboard: Escape closes, ↑ ↓ step, but only when no field has focus, so typing is never hijacked.
  const keys = useRef({});
  keys.current = { onStep, onClose };
  useEffect(() => {
    const onKey = (e) => {
      const typing = e.target.closest?.('input, textarea, select, [contenteditable]');
      if (e.key === 'Escape') {
        if (typing && e.target.closest('.peek')) return e.target.blur();
        commitFocused();
        keys.current.onClose();
      } else if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        keys.current.onStep(e.key === 'ArrowDown' ? 1 : -1);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // Focus moves into the panel when it opens and back to where it was when it closes.
  useEffect(() => {
    const previous = document.activeElement;
    panelRef.current?.focus({ preventScroll: true });
    if (!phone) return () => previous?.focus?.({ preventScroll: true });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      previous?.focus?.({ preventScroll: true });
    };
  }, [phone]);

  // Beside the list the panel starts below the top bar, and rises to the top of the window once
  // the bar has scrolled away.
  useEffect(() => {
    if (phone) return;
    const bar = document.querySelector('.topbar');
    const fit = () => panelRef.current?.style.setProperty('--peek-top', `${Math.max(16, (bar?.getBoundingClientRect().bottom ?? 0) + 12)}px`);
    fit();
    window.addEventListener('scroll', fit, { passive: true });
    window.addEventListener('resize', fit);
    return () => {
      window.removeEventListener('scroll', fit);
      window.removeEventListener('resize', fit);
    };
  }, [phone]);

  // Each project starts at the top, with the panel itself focused so ↑ ↓ keep working.
  useEffect(() => {
    panelRef.current?.querySelector('.peek-body')?.scrollTo(0, 0);
    if (panelRef.current?.contains(document.activeElement) || document.activeElement === document.body) panelRef.current?.focus({ preventScroll: true });
  }, [projectId]);

  // Saves straight away, like the project page; on failure it says so and reloads what was kept.
  async function patch(fields) {
    setProject((p) => ({ ...p, ...fields, properties: fields.properties ? { ...p.properties, ...fields.properties } : p.properties }));
    try {
      const { body: _b, version: _v, ...meta } = await api.updateProject(projectId, fields);
      setProject((p) => (p?.id === meta.id ? { ...p, ...meta } : p));
      setSaveError(null);
      onSaved();
    } catch (e) {
      setSaveError(`That change was not saved: ${e.message}`);
      load();
    }
  }

  const step = (by) => {
    commitFocused();
    onStep(by);
  };
  const close = () => {
    commitFocused();
    onClose();
  };

  const textProps = workspace.properties.filter((d) => d.type === 'text');
  const otherProps = workspace.properties.filter((d) => d.type !== 'text');
  const href = `#/p/${encodeURIComponent(projectId)}`;

  const panel = (
    <aside ref={panelRef} className={`peek ${phone ? 'peek-phone' : ''}`} role="dialog" aria-modal={phone} aria-label={project?.title ?? 'Project'} tabIndex={-1}>
      <header className="peek-head">
        <div className="peek-nav">
          <button className="icon peek-step" onClick={() => step(-1)} disabled={position <= 0} aria-label="Previous project" title="Previous project (↑)">
            <Chevron dir="up" />
          </button>
          <span className="peek-count" aria-live="polite">
            {position + 1} of {count}
          </span>
          <button className="icon peek-step" onClick={() => step(1)} disabled={position >= count - 1} aria-label="Next project" title="Next project (↓)">
            <Chevron dir="down" />
          </button>
          <span className="spacer" />
          <button className="icon peek-close" onClick={close} aria-label="Close" title="Close (Esc)">
            ×
          </button>
        </div>
        {project && (
          <>
            <h2 className="peek-title">
              <a href={href}>{project.title}</a>
            </h2>
            <div className="peek-meta">
              <select className="peek-status" aria-label="Status" value={project.status} onChange={(e) => patch({ status: e.target.value })}>
                {workspace.columns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <a className="peek-open" href={href}>
                Open project
              </a>
            </div>
          </>
        )}
      </header>

      {error && <div className="peek-body muted">This project could not be loaded: {error.message}</div>}
      {!error && !project && <div className="peek-body muted">Loading…</div>}
      {project && (
        <PeopleContext.Provider value={peopleFor(project, workspace)}>
          <div className="peek-body" key={project.id}>
            {saveError && <div className="banner error peek-banner">{saveError}</div>}
            <BlockedFlag project={project} className="peek-flag blocked" />
            {project.maintenance && (
              <div className="peek-flag maintenance">
                <strong>🔧 In maintenance</strong>
                {project.maintenanceReason && <span>: {project.maintenanceReason}</span>}
              </div>
            )}

            {textProps.map((def) => (
              <section key={def.key} className="peek-section">
                <h3>{def.name}</h3>
                <BufferedTextarea
                  value={project.properties[def.key]}
                  placeholder={`Add a ${def.name.toLowerCase()}`}
                  aria-label={def.name}
                  onCommit={(v) => patch({ properties: { [def.key]: v || null } })}
                />
              </section>
            ))}

            <PeekTasks items={project.subtasks} onChange={(subtasks) => patch({ subtasks })} />

            {otherProps.length > 0 && (
              <details className="peek-details">
                <summary>
                  Details
                  <span className="muted">{otherProps.map((d) => d.name).join(', ')}</span>
                </summary>
                <div className="peek-props">
                  {otherProps.map((def) => (
                    <label key={def.key} className="peek-prop">
                      <span>{def.name}</span>
                      <PropertyInput def={def} value={project.properties[def.key]} onChange={(v) => patch({ properties: { [def.key]: v } })} />
                    </label>
                  ))}
                </div>
              </details>
            )}

            <PeekUpdates updates={project.updates} href={href} />
          </div>
          <PeekComposer
            projectId={project.id}
            onPosted={(meta) => {
              setProject((p) => ({ ...p, ...meta }));
              onSaved();
            }}
          />
        </PeopleContext.Provider>
      )}
    </aside>
  );

  // At the top of the document, so the styles of the page it opens over never reach into it.
  if (!phone) return createPortal(panel, document.body);
  return createPortal(
    <div className="peek-layer">
      <button className="peek-scrim" tabIndex={-1} aria-label="Close" onClick={close} />
      {panel}
    </div>,
    document.body,
  );
}

// The icon on the buttons that open a project in this panel.
export function PanelIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <rect x="2" y="2.75" width="12" height="10.5" rx="2" />
      <path d="M9.5 2.75v10.5" />
    </svg>
  );
}

function Chevron({ dir }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={dir === 'up' ? 'M3.5 8.75 7 5.25l3.5 3.5' : 'M3.5 5.25 7 8.75l3.5-3.5'} />
    </svg>
  );
}

// Open tasks in their own order. A task checked off here stays where it was, struck through, until
// the panel moves to another project, so nothing slides out from under the pointer and a slip is
// one click to undo. Tasks finished earlier wait behind "Finished".
function PeekTasks({ items, onChange }) {
  const [justDone, setJustDone] = useState(() => new Set());
  const entries = items.map((s, i) => ({ s, i }));
  const shown = entries.filter(({ s, i }) => !s.done || justDone.has(i));
  const earlier = entries
    .filter(({ s, i }) => s.done && !justDone.has(i))
    .sort((a, b) => String(b.s.doneAt ?? '').localeCompare(String(a.s.doneAt ?? '')));
  const doneCount = items.filter((s) => s.done).length;

  const update = (i, fields) => onChange(items.map((s, j) => (j === i ? { ...s, ...fields } : s)));
  const setDone = (i, done) => {
    setJustDone((set) => {
      const next = new Set(set);
      if (done) next.add(i);
      else next.delete(i);
      return next;
    });
    update(i, { done, doneAt: done ? new Date().toISOString() : undefined });
  };
  const rename = (i, text) => {
    if (!text) onChange(items.filter((_, j) => j !== i));
    else update(i, { text });
  };

  return (
    <section className="peek-section">
      <h3>
        Tasks
        {items.length > 0 && (
          <span className="peek-progress" aria-label={`${doneCount} of ${items.length} done`}>
            <span className="bar">
              <span style={{ width: `${(doneCount / items.length) * 100}%` }} />
            </span>
            {doneCount}/{items.length}
          </span>
        )}
      </h3>
      {shown.length > 0 && (
        <ul className="peek-tasks">
          {shown.map(({ s, i }) => (
            <PeekTask key={`${i}:${s.text}`} task={s} onDone={(d) => setDone(i, d)} onRename={(t) => rename(i, t)} />
          ))}
        </ul>
      )}
      {shown.length === 0 && items.length > 0 && <p className="muted peek-empty">Every task is done.</p>}
      <NewTask onAdd={(text) => onChange([...items, { text, done: false }])} />
      {earlier.length > 0 && (
        <details className="peek-finished">
          <summary>Finished ({earlier.length})</summary>
          <ul className="peek-tasks">
            {earlier.map(({ s, i }) => (
              <PeekTask key={`${i}:${s.text}`} task={s} onDone={(d) => setDone(i, d)} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function PeekTask({ task, onDone, onRename }) {
  const owners = toPeople(task.owners);
  return (
    <li className={`peek-task ${task.done ? 'done' : ''} ${task.blocked && !task.done ? 'blocked' : ''}`}>
      <input
        type="checkbox"
        checked={Boolean(task.done)}
        onChange={(e) => onDone(e.target.checked)}
        aria-label={task.done ? `Mark "${task.text}" as not done` : `Mark "${task.text}" as done`}
      />
      <div className="peek-task-main">
        {onRename && !task.done ? (
          // One line that wraps: Enter saves, and clearing the text removes the task.
          <textarea
            className="peek-task-text"
            rows={1}
            defaultValue={task.text}
            aria-label="Task"
            ref={fitToContent}
            onInput={(e) => fitToContent(e.currentTarget)}
            onBlur={(e) => {
              const v = e.target.value.replace(/\s*\n\s*/g, ' ').trim();
              if (v !== task.text) onRename(v);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
          />
        ) : (
          <span className="peek-task-text">{task.text}</span>
        )}
        {((task.blocked && !task.done) || (task.done && task.doneAt)) && (
          <div className="peek-task-meta">
            {task.blocked && !task.done && <span className="peek-task-blocked">⛔ {task.blockedReason || 'Blocked'}</span>}
            {task.done && task.doneAt && (
              <span className="muted" title={formatDateTime(task.doneAt)}>
                Done {timeAgo(task.doneAt)}
              </span>
            )}
          </div>
        )}
      </div>
      {owners.length > 0 && (
        <span className="peek-task-owners" title={`Owner${owners.length > 1 ? 's' : ''}: ${owners.join(', ')}`}>
          {owners.join(', ')}
        </span>
      )}
    </li>
  );
}

// Enter adds the task and keeps the box ready for the next one.
function NewTask({ onAdd }) {
  const [text, setText] = useState('');
  const box = useRef(null);
  useLayoutEffect(() => fitToContent(box.current), [text]);
  const add = () => {
    const v = text.trim();
    if (!v) return;
    onAdd(v);
    setText('');
  };
  return (
    <div className="peek-new">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
        <path d="M8 3v10M3 8h10" />
      </svg>
      <textarea
        ref={box}
        rows={1}
        value={text}
        placeholder="Add a task"
        aria-label="Add a task"
        enterKeyHint="done"
        onChange={(e) => setText(e.target.value.replace(/\s*\n\s*/g, ' '))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add();
          }
        }}
      />
      {text.trim() && (
        <button className="primary" onClick={add}>
          Add
        </button>
      )}
    </div>
  );
}

// The latest updates, newest first, as context for the next one. The rest are on the project page.
function PeekUpdates({ updates, href }) {
  const recent = [...updates].reverse().slice(0, SHOWN_UPDATES);
  const more = updates.length - recent.length;
  return (
    <section className="peek-section peek-updates">
      <h3>Updates</h3>
      {recent.length === 0 && <p className="muted peek-empty">No updates yet. Post the first one below.</p>}
      <ol>
        {recent.map((u) => (
          <li key={u.id}>
            <div className="peek-update-text">{u.text}</div>
            <div className="peek-update-meta" title={formatDateTime(u.at)}>
              {u.author ? `${u.author}, ` : ''}
              {timeAgo(u.at)}
            </div>
          </li>
        ))}
      </ol>
      {more > 0 && (
        <a className="peek-more" href={href}>
          {more === 1 ? '1 earlier update' : `${more} earlier updates`} on the project page
        </a>
      )}
    </section>
  );
}

// Pinned to the bottom of the panel, so posting an update is always one step away.
function PeekComposer({ projectId, onPosted }) {
  const [text, setText] = useState('');
  const [author, setAuthor] = useState(savedAuthor);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [posted, setPosted] = useState(false);
  const box = useRef(null);
  useLayoutEffect(() => fitToContent(box.current), [text]);

  async function post() {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { body: _b, version: _v, ...meta } = await api.addUpdate(projectId, { text: body, author: author.trim() });
      setText('');
      setPosted(true);
      try {
        localStorage.setItem(AUTHOR_KEY, author.trim());
      } catch {
        // storage unavailable; the name just won't be remembered
      }
      onPosted(meta);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="peek-composer">
      <textarea
        ref={box}
        rows={2}
        value={text}
        placeholder="Post an update…"
        aria-label="New status update"
        onChange={(e) => {
          setText(e.target.value);
          setPosted(false);
        }}
        onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === 'Enter' && post()}
      />
      <div className="peek-composer-row">
        <input className="peek-author" value={author} placeholder="Your name" aria-label="Your name" onChange={(e) => setAuthor(e.target.value)} />
        <span className="muted peek-hint" aria-live="polite">
          {error ? <span className="update-error">{error}</span> : posted ? 'Posted' : text.trim() ? 'Ctrl/⌘ + Enter to post' : ''}
        </span>
        <button className="primary" onClick={post} disabled={!text.trim() || busy}>
          Post update
        </button>
      </div>
    </div>
  );
}
