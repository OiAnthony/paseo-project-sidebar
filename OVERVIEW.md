# Project Sidebar

Project Sidebar replaces Paseo's workspace list with a project-grouped view sorted at both levels by the most recent user prompt. Select **Project Sidebar** under **Settings -> Sidebar -> Sidebar view**.

## Setup and compatibility

Requires Paseo 0.21.5 or later on both the daemon and the app. Creating workspaces without a project requires a Paseo client and host that support **No project** (0.22 or later). The interface supports English (default) and Simplified Chinese (`zh-CN`) following Paseo's language setting.

## Capabilities

- **Shortcuts and creation**: Press `Cmd+N` (`Ctrl+N`) to pick a project, `Cmd+Shift+N` (`Ctrl+Shift+N`) to create in the current project, and `Cmd+Option+N` (`Ctrl+Alt+N`) to create a host-managed directory without a project. The sidebar also provides a project picker and per-project creation buttons.
- **Status and archiving**: Active workspace rows show live status on the right; idle rows show elapsed time. On touch layouts, swipe left to reveal **Archive**, or swipe all the way to archive. On desktop, hover a row to reveal the archive action or press `Cmd+Shift+S` (`Ctrl+Shift+S`). Running work, pending input, and queued messages block archiving. For managed workspaces, Paseo asks you to confirm the working directory before archiving, as Paseo may remove the worktree and uncommitted changes.
- **Context menus**: Right-click a workspace row, project header, or archived row on desktop (or long-press on touch) to rename workspaces, toggle read/unread state, copy paths, branch names, or IDs, fold project groups, create workspaces, or batch-archive idle workspaces in a project.
- **Archived conversation preview**: The **Archived** section starts with three rows and expands on scroll, swipe, or button click. Select an archived row to preview its conversation in a full-page read-only view rendered by Paseo, with top session tabs for multi-agent workspaces and a floating bottom action to jump to Paseo's native workspace page for restoration.

## Data access and limits

To list archived workspaces, the server reads Paseo's `projects/workspaces.v2.json` (falling back to `projects/workspaces.json`), `projects/projects.json`, and `server-id` under the daemon home directory, refreshing after archiving and every 30 seconds. All data stays between the Paseo daemon and connected clients; the plugin makes no external network requests.
