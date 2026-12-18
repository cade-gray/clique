import { toPeople } from './props.jsx';

// Owner suggestions: the project's groups first, with everyone else on offer once a name is typed.
// Without a group, everyone in any group (plus names already on the project) is listed.
export function peopleFor(project, workspace) {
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
