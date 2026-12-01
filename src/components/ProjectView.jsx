import { useCallback, useEffect, useRef, useState } from 'react';
import { api, LIVE_STATUS, SUMMARY_MAX } from '../api.js';
import { navigate } from '../App.jsx';
import { usePhone } from '../usePhone.js';
import DocBody from './DocBody.jsx';
import { BlockedFlag } from './Blocked.jsx';
import { repoPath } from './github.js';
import { splitPages, taskOf } from './pages.js';
import { StagePicker } from './PhoneBoard.jsx';
import Sheet from './Sheet.jsx';
import Subtasks from './Subtasks.jsx';
import Updates from './Updates.jsx';
import { BufferedTextarea, CardMeta, PeopleContext, PropertyInput, Tag, fitToContent, toPeople } from './props.jsx';

export default function ProjectView({ id, pageId, workspace }) {
  const [project, setProject] = useState(null);
  const [error, setError] = useState(null);
  const [saveError, setSaveError] = useState(null);
  const addingDoc = useRef(false);
  const phone = usePhone();

  const load = useCallback(
    () =>
      api.project(id).then(
        (p) => {
          setProject(p);
          setError(null);
        },
        (e) => setError(e),
      ),
    [id],
  );
  useEffect(() => {
    load();
  }, [load]);

  // Metadata edits (title, status, properties, tasks) save immediately and never touch the body.
  async function patch(fields) {
    setProject((p) => ({
      ...p,
      ...fields,
      properties: fields.properties ? { ...p.properties, ...fields.properties } : p.properties,
    }));
    try {
      const { body: _b, version: _v, ...meta } = await api.updateProject(id, fields);
      setProject((p) => ({ ...p, ...meta }));
      setSaveError(null);
    } catch (e) {
      // Say so and reload, so the page never shows a change the server didn't keep.
      setSaveError(`That change was not saved: ${e.message}`);
      load();
    }
  }

  async function addPage() {
    const title = window.prompt('Page title');
    if (!title?.trim()) return;
    const page = await api.createPage(id, { title });
    await load();
    navigate(`#/p/${encodeURIComponent(id)}/${encodeURIComponent(page.id)}`);
  }

  // Task notes are an ordinary page named after the task, with its id on the task. If the second
  // step fails, the page is still there, in the wiki. The guard stops a double click making two.
  async function addTaskDoc(index) {
    if (addingDoc.current) return;
    addingDoc.current = true;
    try {
      const page = await api.createPage(id, { title: project.subtasks[index].text });
      await patch({ subtasks: project.subtasks.map((s, i) => (i === index ? { ...s, doc: page.id } : s)) });
      navigate(`#/p/${encodeURIComponent(id)}/${encodeURIComponent(page.id)}`);
    } catch (e) {
      setSaveError(`The notes were not created: ${e.message}`);
    } finally {
      addingDoc.current = false;
    }
  }

  async function deleteProject() {
    if (!window.confirm(`Delete "${project.title}"? It will be moved to the trash folder on the server.`)) return;
    await api.deleteProject(id);
    navigate('#/');
  }

  if (error) return <div className="banner error">{error.status === 404 ? 'Project not found.' : error.message}</div>;
  if (!project) return <div className="loading">Loading…</div>;

  const base = `#/p/${encodeURIComponent(id)}`;
  const people = peopleFor(project, workspace);
  const { wiki, taskDocs } = splitPages(project.pages, project.subtasks);

  const saveBanner = saveError && (
    <div className="banner error doc-banner">
      {saveError}
      <button onClick={() => setSaveError(null)}>Dismiss</button>
    </div>
  );

  if (phone) {
    return (
      <PeopleContext.Provider value={people}>
        <PhoneProject
          project={project}
          pageId={pageId}
          workspace={workspace}
          base={base}
          banner={saveBanner}
          patch={patch}
          onMeta={(meta) => setProject((p) => ({ ...p, ...meta }))}
          onPagesChanged={load}
          onAddPage={addPage}
          onAddTaskDoc={addTaskDoc}
          onDelete={deleteProject}
        />
      </PeopleContext.Provider>
    );
  }

  return (
    <div className="project">
      <aside className="sidebar">
        <a href="#/" className="back">
          ← Board view
        </a>
        <div className="sidebar-title">{project.title}</div>
        <nav className="pages">
          <a href={base} className={!pageId ? 'active' : ''}>
            📋 Overview
          </a>
          <div className="pages-heading">Wiki</div>
          {wiki.map((p) => (
            <a key={p.id} href={`${base}/${encodeURIComponent(p.id)}`} className={pageId === p.id ? 'active' : ''}>
              📄 {p.title}
            </a>
          ))}
        </nav>
        <button className="add-page" onClick={addPage}>
          + Add page
        </button>
        {taskDocs.length > 0 && (
          <nav className="pages">
            <div className="pages-heading">Task notes</div>
            {taskDocs.map((p) => (
              <a key={p.id} href={`${base}/${encodeURIComponent(p.id)}`} className={pageId === p.id ? 'active' : ''} title={taskOf(p.id, project.subtasks).text}>
                📝 {p.title}
              </a>
            ))}
          </nav>
        )}
      </aside>

      <div className="doc">
        {saveBanner}
        {pageId ? (
          <PageView key={pageId} projectId={id} pageId={pageId} task={taskOf(pageId, project.subtasks)} onChanged={load} />
        ) : (
          <>
            <TitleInput value={project.title} onCommit={(title) => patch({ title })} />
            <PeopleContext.Provider value={people}>
              <ProjectProps project={project} workspace={workspace} patch={patch} />

              <Subtasks
                items={project.subtasks}
                pages={project.pages}
                base={base}
                repos={project.repos}
                projectId={id}
                projectTitle={project.title}
                onChange={(subtasks) => patch({ subtasks })}
                onAddDoc={addTaskDoc}
              />

              <Updates projectId={id} updates={project.updates} onChange={(meta) => setProject((p) => ({ ...p, ...meta }))} />
            </PeopleContext.Provider>

            <DocBody
              docKey={`project:${id}`}
              projectId={id}
              body={project.body}
              version={project.version}
              save={(body, baseVersion) => api.updateProject(id, { body, baseVersion })}
            />

            <div className="danger-zone">
              <button className="danger" onClick={deleteProject}>
                Delete project
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function GroupsInput({ project, groups, onChange }) {
  const remaining = groups.filter((g) => !project.groups.includes(g.id));
  return (
    <div className="multi">
      {groups
        .filter((g) => project.groups.includes(g.id))
        .map((g) => (
          <Tag key={g.id} onRemove={() => onChange(project.groups.filter((id) => id !== g.id))}>
            {g.name}
          </Tag>
        ))}
      {remaining.length > 0 && (
        <select aria-label="Add group" value="" onChange={(e) => e.target.value && onChange([...project.groups, e.target.value])}>
          <option value="">+ Add</option>
          {remaining.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

// Status, groups, flags and the workspace's properties, edited in place.
function ProjectProps({ project, workspace, patch }) {
  return (
    <div className="props">
      <div className="prop-row">
        <label>Status</label>
        <select value={project.status} onChange={(e) => patch({ status: e.target.value })}>
          {workspace.columns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      {workspace.groups.length > 0 && (
        <div className="prop-row prop-row-multi_select">
          <label>Groups</label>
          <GroupsInput project={project} groups={workspace.groups} onChange={(groups) => patch({ groups })} />
        </div>
      )}
      <div className="prop-row prop-row-url">
        <label>GitHub repos</label>
        <RepoList repos={project.repos} onChange={(repos) => patch({ repos })} />
      </div>
      <div className="prop-row">
        <label>Blocked</label>
        {project.blocked ? (
          <div className="blocked-state">
            <BlockedFlag project={project} className="blocked-summary" detail />
            <LegacyBlock project={project} onChange={patch} />
          </div>
        ) : (
          <span className="muted blocked-off">Not blocked. Flag a task as blocked, with its reason, and the project is blocked until it is cleared.</span>
        )}
      </div>
      {project.status === LIVE_STATUS && (
        <div className="prop-row">
          <label>Maintenance</label>
          {project.maintenance ? (
            <span className="maintenance-state">
              🔧 In maintenance{project.maintenanceReason && <span className="muted"> — {project.maintenanceReason}</span>}
            </span>
          ) : (
            <span className="muted maintenance-off">Not in maintenance. A live project with an open task goes into maintenance by itself.</span>
          )}
        </div>
      )}
      {workspace.properties.map((def) => (
        <div className={`prop-row prop-row-${def.type}`} key={def.key}>
          <label>{def.name}</label>
          <PropertyInput
            def={def}
            value={project.properties[def.key]}
            onChange={(v) => patch({ properties: { [def.key]: v } })}
          />
        </div>
      ))}
      <a className="muted small" href="#/settings">
        Manage properties and groups
      </a>
    </div>
  );
}

// A project on a phone. The first screen answers "how is this going?", and everything else is one
// tab away instead of being stacked below it. A Live project opens on its docs, because by then
// the page is the solution's wiki.
// The server puts each repo in its one form, and refuses anything that isn't a repository.
function RepoList({ repos, onChange }) {
  function add(e) {
    const v = e.target.value.trim();
    if (!v) return;
    e.target.value = '';
    onChange([...repos, v]);
  }

  return (
    <div className="repo-list">
      {repos.map((repo) => (
        <span key={repo} className="repo-item">
          <a href={repo} target="_blank" rel="noreferrer" title="Open on GitHub">
            {repoPath(repo)}
          </a>
          <button className="icon" onClick={() => onChange(repos.filter((r) => r !== repo))} aria-label={`Remove ${repoPath(repo)}`} title="Remove this repo">
            ×
          </button>
        </span>
      ))}
      <input
        placeholder="+ Add a repo"
        aria-label="Add a GitHub repo"
        onBlur={add}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </div>
  );
}

function PhoneProject({ project, pageId, workspace, base, banner, patch, onMeta, onPagesChanged, onAddPage, onAddTaskDoc, onDelete }) {
  const id = project.id;
  const [tab, setTab] = useState(pageId ? 'docs' : 'tasks');
  // The docs stay mounted once opened, so their editor keeps its unsaved text and version
  // while another tab is showing.
  const [docsOpened, setDocsOpened] = useState(tab === 'docs');
  const [pickingStage, setPickingStage] = useState(false);
  const doneCount = project.subtasks.filter((s) => s.done).length;
  const { wiki, taskDocs } = splitPages(project.pages, project.subtasks);
  const tabs = [
    ['tasks', project.subtasks.length ? `Tasks ${doneCount}/${project.subtasks.length}` : 'Tasks'],
    ['updates', 'Updates'],
    ['docs', 'Docs'],
    ['details', 'Details'],
  ];

  function open(next) {
    setTab(next);
    if (next === 'docs') setDocsOpened(true);
  }

  // Tasks link to their notes, which live on another tab. The back button can land here too.
  useEffect(() => {
    if (pageId) open('docs');
  }, [pageId]);

  return (
    <div className="phone-project">
      <a href="#/" className="phone-back">
        ‹ Board
      </a>
      <div className="phone-project-top">
        {banner}
        <TitleInput multiline value={project.title} onCommit={(title) => patch({ title })} />
        <div className="phone-project-meta">
          <button className="stage-btn" aria-haspopup="dialog" onClick={() => setPickingStage(true)}>
            {workspace.columns.find((c) => c.id === project.status)?.name ?? project.status} <span aria-hidden="true">▾</span>
          </button>
          <CardMeta project={project} workspace={workspace} />
        </div>
        <BlockedFlag project={project} className="phone-flag blocked" detail />
        {project.maintenance && (
          <div className="phone-flag maintenance">
            <strong>🔧 In maintenance</strong>
            {project.maintenanceReason && <span>: {project.maintenanceReason}</span>}
          </div>
        )}
      </div>
      <div className="project-tabs" role="tablist" aria-label="Project sections">
        {tabs.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} onClick={() => open(key)}>
            {label}
          </button>
        ))}
      </div>
      <div className="project-panel">
        {tab === 'tasks' && (
          <Subtasks
            items={project.subtasks}
            pages={project.pages}
            base={base}
            repos={project.repos}
            projectId={id}
            projectTitle={project.title}
            onChange={(subtasks) => patch({ subtasks })}
            onAddDoc={onAddTaskDoc}
            onOpenDoc={() => open('docs')}
          />
        )}
        {tab === 'updates' && <Updates projectId={id} updates={project.updates} onChange={onMeta} />}
        {tab === 'details' && (
          <>
            <ProjectProps project={project} workspace={workspace} patch={patch} />
            <div className="danger-zone">
              <button className="danger" onClick={onDelete}>
                Delete project
              </button>
            </div>
          </>
        )}
        {docsOpened && (
          <div hidden={tab !== 'docs'}>
            <nav className="page-chips" aria-label="Wiki">
              <span className="page-chips-label">Wiki</span>
              <a href={base} className={!pageId ? 'active' : ''}>
                Overview
              </a>
              {wiki.map((p) => (
                <a key={p.id} href={`${base}/${encodeURIComponent(p.id)}`} className={pageId === p.id ? 'active' : ''}>
                  {p.title}
                </a>
              ))}
              <button aria-label="Add page" onClick={onAddPage}>
                +
              </button>
            </nav>
            {taskDocs.length > 0 && (
              <nav className="page-chips" aria-label="Task notes">
                <span className="page-chips-label">Task notes</span>
                {taskDocs.map((p) => (
                  <a key={p.id} href={`${base}/${encodeURIComponent(p.id)}`} className={pageId === p.id ? 'active' : ''}>
                    {p.title}
                  </a>
                ))}
              </nav>
            )}
            <div hidden={Boolean(pageId)}>
              <DocBody
                readFirst
                docKey={`project:${id}`}
                projectId={id}
                body={project.body}
                version={project.version}
                save={(body, baseVersion) => api.updateProject(id, { body, baseVersion })}
              />
            </div>
            {pageId && (
              <PageView
                key={pageId}
                projectId={id}
                pageId={pageId}
                task={taskOf(pageId, project.subtasks)}
                onChanged={onPagesChanged}
                onOpenTask={() => open('tasks')}
                phone
              />
            )}
          </div>
        )}
      </div>
      {pickingStage && (
        <Sheet title="Move to stage" onClose={() => setPickingStage(false)}>
          <StagePicker
            columns={workspace.columns}
            current={project.status}
            onPick={(status) => {
              patch({ status });
              setPickingStage(false);
            }}
          />
        </Sheet>
      )}
    </div>
  );
}

// Owner suggestions: the project's groups first, with everyone else on offer once a name is typed.
// Without a group, everyone in any group (plus names already on the project) is listed.
function peopleFor(project, workspace) {
  const seen = new Set();
  const everyone = [];
  const add = (n) => {
    if (!seen.has(n.toLowerCase())) {
      seen.add(n.toLowerCase());
      everyone.push(n);
    }
  };
  for (const g of workspace.groups) g.members.forEach(add);
  for (const def of workspace.properties) if (def.type === 'people') toPeople(project.properties[def.key]).forEach(add);
  for (const s of project.subtasks) toPeople(s.owners).forEach(add);
  const byName = (a, b) => a.localeCompare(b);
  const groups = workspace.groups.filter((g) => project.groups.includes(g.id));
  if (!groups.length) return { label: '', members: everyone.sort(byName), others: [] };
  // Someone in two of the project's groups is offered once.
  const inGroups = new Map(groups.flatMap((g) => g.members).map((n) => [n.toLowerCase(), n]));
  return {
    label: groups.map((g) => g.name).join(', '),
    members: [...inGroups.values()],
    others: everyone.filter((n) => !inGroups.has(n.toLowerCase())).sort(byName),
  };
}

function PageView({ projectId, pageId, task, onChanged, onOpenTask, phone = false }) {
  const [page, setPage] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.page(projectId, pageId).then(setPage, setError);
  }, [projectId, pageId]);

  async function rename(title) {
    const p = await api.updatePage(projectId, pageId, { title });
    setPage((cur) => ({ ...cur, title: p.title }));
    onChanged();
  }

  async function remove() {
    if (!window.confirm(`Delete page "${page.title}"? It will be moved to the trash folder on the server.`)) return;
    await api.deletePage(projectId, pageId);
    await onChanged();
    navigate(`#/p/${encodeURIComponent(projectId)}`);
  }

  if (error) return <div className="banner error">{error.status === 404 ? 'Page not found.' : error.message}</div>;
  if (!page) return <div className="loading">Loading…</div>;

  return (
    <>
      <TitleInput multiline={phone} value={page.title} onCommit={rename} />
      {task && (
        <div className="page-task">
          Task · Story:{' '}
          <a href={`#/p/${encodeURIComponent(projectId)}`} onClick={onOpenTask}>
            {task.text}
          </a>
          {task.done && <span className="muted"> (done)</span>}
        </div>
      )}
      {task && <TaskSummary key={page.id} summary={page.summary} onCommit={(summary) => api.updatePage(projectId, page.id, { summary })} />}
      <DocBody
        readFirst={phone}
        docKey={`page:${projectId}/${pageId}`}
        projectId={projectId}
        body={page.body}
        version={page.version}
        save={(body, baseVersion) => api.updatePage(projectId, pageId, { body, baseVersion })}
      />
      <div className="danger-zone">
        <button className="danger" onClick={remove}>
          Delete page
        </button>
      </div>
    </>
  );
}

// Kept apart from the notes below it, because it goes out as the text of a calendar event or
// GitHub issue. Saves when focus leaves the box; a failed save leaves the text there to try again.
function TaskSummary({ summary, onCommit }) {
  const [saved, setSaved] = useState(summary);
  const [error, setError] = useState(null);

  async function commit(next) {
    try {
      setSaved((await onCommit(next)).summary);
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <div className="task-summary">
      <label htmlFor="task-summary">Summary</label>
      <BufferedTextarea id="task-summary" value={saved} maxLength={SUMMARY_MAX} placeholder="What this task is about" onCommit={commit} />
      <p className={`small ${error ? 'task-summary-error' : 'muted'}`}>
        {error ? `Not saved: ${error}` : 'Used as the description when you schedule this task or create an issue from it.'}
      </p>
    </div>
  );
}

// A project blocked as a whole by a version before 2.1. It still counts as blocked, until it is
// either moved onto a new task that carries the same reason or cleared once a task is flagged instead.
function LegacyBlock({ project, onChange }) {
  const old = project.blockers.find((b) => b.project);
  if (!old) return null;
  const moveToTask = () =>
    onChange({
      blocked: false,
      subtasks: [{ text: old.reason || 'Resolve what is blocking this project', done: false, blocked: true, ...(old.reason ? { blockedReason: old.reason } : {}) }, ...project.subtasks],
    });
  return (
    <div className="legacy-block">
      <span className="muted small">The whole project was flagged as blocked before blocking moved onto tasks.</span>
      <span className="legacy-block-actions">
        <button onClick={moveToTask} title="Add a task at the top of the list, blocked for the same reason, and clear the project-wide flag">
          Move to a new task
        </button>
        <button onClick={() => onChange({ blocked: false })} title="Clear the project-wide flag. Blocked tasks keep the project blocked.">
          Clear
        </button>
      </span>
    </div>
  );
}

// `multiline` wraps a long title, for screens too narrow to show it on one line. It is still one
// line of text, so Enter saves it.
function TitleInput({ value, onCommit, multiline = false }) {
  const Field = multiline ? 'textarea' : 'input';
  return (
    <Field
      key={value}
      className="doc-title"
      defaultValue={value}
      rows={multiline ? 1 : undefined}
      ref={multiline ? fitToContent : undefined}
      onInput={multiline ? (e) => fitToContent(e.currentTarget) : undefined}
      onBlur={(e) => {
        const v = e.target.value.trim();
        if (v && v !== value) onCommit(v);
        else e.target.value = value;
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        e.currentTarget.blur();
      }}
    />
  );
}
