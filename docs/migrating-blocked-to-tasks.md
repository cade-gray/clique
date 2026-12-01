# Migrating blocked projects to blocked tasks

From 2.1, **tasks** are blocked, not projects. You flag the task that is stuck and give the reason on that task. The project is blocked while any of its open tasks is, and it lists every reason. This works the same way as **Maintenance**, which a Live project gets from its open tasks.

This guide is for workspaces that have projects marked as blocked by an earlier version. Nothing is lost when you upgrade, and you can move projects over one at a time.

## What changed

| | Before 2.1 | From 2.1 |
|---|---|---|
| Where you set it | A **Blocked** checkbox and **Reason** on the project | A **⛔ Block** button on each open task, with a reason on that task |
| What the project shows | One reason | Every reason from its blocked tasks. Tasks with the same reason share one line. |
| How it clears | By unticking the checkbox | By unblocking each task or checking it off. The project clears when the last blocked task does. |
| Where it's stored | `blocked` / `blockedReason` at the top of `index.md` | `blocked` / `blockedReason` on each entry under `subtasks:` |

On a card, one reason shows on the same line as the flag:

> ⛔ **Blocked**: Waiting on vendor · Rotate the API key

Several reasons show as a list. Tasks that share a reason are counted on the card, and the project page and list view name each one:

> ⛔ **Blocked**
> - Waiting on vendor · 2 tasks
> - Security review · Go live
> - *No reason given* · Load test

## What happens when you upgrade

Projects blocked by an earlier version **stay blocked**. Their old reason shows as the first line of the list, with **· whole project** after it. Everything else keeps working: the red outline, the **Blocked** filter, the stats page, the list view and the CSV.

The project page now shows a read-only **Blocked** row, like the **Maintenance** row. On these projects, the row explains that the whole project was flagged as blocked and offers two buttons:

- **Move to a new task** adds a task at the top of the list. The task is blocked for the same reason, and its text is that reason (or *Resolve what is blocking this project* if there was no reason). The project-wide flag is then cleared.
- **Clear** only removes the project-wide flag. Any blocked tasks keep the project blocked.

You can't set the old flag again. It only goes away.

## Step 1: Find the affected projects

In the app, open the board or list view and add the filter **+ Filter → Flags → Blocked**. In the list view, the **Blocked** column shows which entries say **whole project**.

On the server, search the data folder (`DATA_DIR`, `./data` by default).

macOS or Linux:

```sh
grep -l '^blocked: true' data/projects/*/index.md
```

Windows (PowerShell):

```powershell
Select-String -Path .\data\projects\*\index.md -Pattern '^blocked: true' -List | Select-Object -ExpandProperty Path
```

A task's `blocked:` is indented under `subtasks:`, so these searches only find the old project-wide flag.

## Step 2: Move each project over

Choose one of these for each project.

**The block is holding up tasks you already have** (the usual case)

1. Open the project.
2. On each open task that is stuck, click **⛔ Block** and type the reason. Press Enter or click away to save it.
3. In the **Blocked** row, click **Clear**.

The project is now blocked by those tasks. When the blocker goes away, unblock the tasks or check them off.

**No task covers the block yet**

1. Open the project.
2. In the **Blocked** row, click **Move to a new task**.
3. Rename the new task if you like. Then give it an owner, so it shows on that person's [Workday](../README.md#features).

**The project isn't blocked any more**

Click **Clear**.

> **Live projects:** a new task on a Live project puts the project into **Maintenance**, because an open task means open work. If you don't want that, flag an existing task instead, or click **Clear**.

## Migrating by hand

You can also edit the files directly, for example to move many projects in one pass. Stop the app first or edit the files one at a time, because the app rewrites a file whenever it saves the project.

Before:

```yaml
---
title: Card processor nightly reconciliation
status: in-progress
blocked: true
blockedReason: Waiting on vendor SFTP credentials
subtasks:
  - text: Build the file parser
    done: false
  - text: Schedule the nightly job
    done: false
---
```

After:

```yaml
---
title: Card processor nightly reconciliation
status: in-progress
subtasks:
  - text: Build the file parser
    done: false
  - text: Schedule the nightly job
    done: false
    blocked: true
    blockedReason: Waiting on vendor SFTP credentials
---
```

Rules for the task keys:

- `blocked: true` flags the task. Anything other than `true` is ignored.
- `blockedReason` is optional and kept to 500 characters. It is ignored unless `blocked: true` is set.
- On a checked-off task (`done: true`), both keys are ignored, and they are removed the next time the project is saved.
- Two tasks with the same reason (case doesn't matter) appear as one line on the project.

## Other things that changed

- **Workday:** a blocked task gets a red **⛔ Blocked** label and its reason. The **Potential blocker** label now only appears on projects that still have the old project-wide flag, so it goes away as you migrate.
- **List view:** blocked tasks show their reason under the project. The **Blocked reason** column and CSV field list every reason, separated by `;`, like `Waiting on vendor (Rotate the key, Deploy); Security review (Go live)`. The CSV has a new **Task blocked reason** column, and its **Task status** can now be `Blocked`.
- **Stats:** the *Needs attention* list gives the same combined reasons.
- **API:**
  - Project responses have a new `blockers` list: `[{ reason, tasks: [text, …], project?: true }]`. `project: true` marks an old project-wide flag.
  - `blocked` is now derived from the tasks. `blockedReason` is now the combined text above.
  - In `PATCH /api/projects/:id`, `blocked: false` clears an old project-wide flag. `blocked: true` is refused with `400`, and `blockedReason` is ignored.
  - To block a task, send `subtasks` with `blocked: true` and `blockedReason` on that task.

## Rolling back

Versions before 2.1 don't know about blocked tasks:

- A project blocked only through its tasks shows as not blocked.
- The first time an older version saves that project's tasks, it drops the `blocked` and `blockedReason` keys from them.

A project you haven't migrated yet still has its project-wide flag, and an older version shows it as before. If you might roll back, migrate only some projects at first, or back up the data folder before you start.
