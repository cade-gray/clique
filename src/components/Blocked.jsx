// Why a project is blocked. The server works this out from the project's open tasks that are
// flagged as blocked, one entry per reason (see projectBlockers in server/store.js), so every
// view shows the same thing: one reason inline, several as a list.
//
// `detail` names every task behind a reason, for the project page and the list view. Cards only
// have room for one task's name, so past one they give the count, and the names are in the tooltip.

export function BlockedFlag({ project, className = 'card-blocked', detail = false }) {
  if (!project.blocked) return null;
  const blockers = project.blockers ?? [];
  const line = (b) => <BlockerLine b={b} detail={detail} />;
  return (
    <div className={className}>
      <strong>⛔ Blocked</strong>
      {blockers.length === 1 ? (
        <span>: {line(blockers[0])}</span>
      ) : (
        <ul className="blocked-reasons">
          {blockers.map((b, i) => (
            <li key={i}>{line(b)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BlockerLine({ b, detail }) {
  if (b.project) {
    return (
      <>
        {b.reason || 'Blocked on the project'}
        <span className="blocked-tasks"> · whole project</span>
      </>
    );
  }
  // A task named after its own reason (as "Move to a new task" makes) would only say it twice.
  if (b.tasks.length === 1 && sameText(b.tasks[0], b.reason)) return <span>{b.reason}</span>;
  const tasks = detail || b.tasks.length === 1 ? b.tasks.join(', ') : `${b.tasks.length} tasks`;
  return (
    <span title={detail ? undefined : b.tasks.join('\n')}>
      {b.reason || <em>No reason given</em>}
      <span className="blocked-tasks"> · {tasks}</span>
    </span>
  );
}

const sameText = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
