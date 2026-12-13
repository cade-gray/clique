// With sign-in on (server/auth.js), the browser holds the cg_session cookie login.cadegray.dev
// set on .cadegray.dev and sends it with every request. A write must also echo the readable
// cg_csrf cookie in X-CSRF-Token. With sign-in off neither cookie exists and nothing changes.
function csrfToken() {
  const m = /(?:^|;\s*)cg_csrf=([^;]*)/.exec(document.cookie);
  return m ? decodeURIComponent(m[1]) : '';
}

// The session ended while the board was open (signed out in another tab, say): the next
// request sends the visitor to sign in and back to the same place.
function signIn(login) {
  location.assign(`${login.replace(/\/+$/, '')}/?redirect_uri=${encodeURIComponent(location.href)}`);
  return new Promise(() => {});
}

// All requests are relative so the app works under an IIS virtual directory.
// A File/Blob body is sent as-is with its own type; anything else is sent as JSON.
async function request(method, url, body) {
  const raw = body instanceof Blob;
  const headers = {};
  if (body) headers['Content-Type'] = raw ? body.type || 'application/octet-stream' : 'application/json';
  const csrf = method === 'GET' ? '' : csrfToken();
  if (csrf) headers['X-CSRF-Token'] = csrf;
  const res = await fetch(`api/${url}`, {
    method,
    headers,
    body: body ? (raw ? body : JSON.stringify(body)) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.code === 'signed_out' && data.login) return signIn(data.login);
  if (!res.ok) {
    const err = new Error(data.error || res.statusText);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

const enc = encodeURIComponent;

// Keep in step with LIVE_STATUS in server/store.js: only projects in this column can be in
// maintenance, which the server works out from their open tasks.
export const LIVE_STATUS = 'live';
// Keep in step with GRAVEYARD_STATUS there too: the column for retired projects.
export const GRAVEYARD_STATUS = 'graveyard';

// Keep in step with SUMMARY_MAX there too: task summaries go out in calendar and GitHub links.
export const SUMMARY_MAX = 2000;

export const api = {
  me: () => request('GET', 'me'),
  workspace: () => request('GET', 'workspace'),
  saveWorkspace: (ws) => request('PUT', 'workspace', ws),

  projects: ({ subtasks = false } = {}) => request('GET', subtasks ? 'projects?include=subtasks' : 'projects'),
  project: (id) => request('GET', `projects/${enc(id)}`),
  createProject: (input) => request('POST', 'projects', input),
  updateProject: (id, patch) => request('PATCH', `projects/${enc(id)}`, patch),
  addUpdate: (id, input) => request('POST', `projects/${enc(id)}/updates`, input),
  deleteUpdate: (id, uid) => request('DELETE', `projects/${enc(id)}/updates/${enc(uid)}`),
  deleteProject: (id) => request('DELETE', `projects/${enc(id)}`),
  reorder: (status, ids) => request('POST', 'board/reorder', { status, ids }),

  stats: (group) => request('GET', group ? `stats?group=${enc(group)}` : 'stats'),

  page: (id, page) => request('GET', `projects/${enc(id)}/pages/${enc(page)}`),
  createPage: (id, input) => request('POST', `projects/${enc(id)}/pages`, input),
  updatePage: (id, page, patch) => request('PATCH', `projects/${enc(id)}/pages/${enc(page)}`, patch),
  deletePage: (id, page) => request('DELETE', `projects/${enc(id)}/pages/${enc(page)}`),

  // Resolves to the path to put in the markdown, e.g. "attachments/image-1a2b3c4d.png".
  // Planner import: preview reads the workbook without saving anything; import creates the projects.
  previewPlanner: (file) => request('POST', 'import/planner/preview', file),
  importPlanner: (tasks, buckets) => request('POST', 'import/planner', { tasks, buckets }),

  uploadAttachment: (id, file) =>
    request('POST', `projects/${enc(id)}/attachments?name=${enc(file.name ?? '')}`, file).then((r) => r.path),
};

// Markdown links attachments relative to the project folder; the browser loads them through the API.
export function attachmentUrl(projectId, src) {
  const m = /^(?:\.\/)?attachments\/([^/?#]+)$/.exec(src ?? '');
  return m ? `api/projects/${enc(projectId)}/attachments/${m[1]}` : src;
}
