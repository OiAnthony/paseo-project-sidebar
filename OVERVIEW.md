Project Sidebar groups workspaces by project and sorts both levels by the last prompt. Choose Project Sidebar under Settings → Sidebar → Sidebar view.

Use Cmd+N to pick a project, Cmd+Shift+N for the current project and Cmd+Option+N for a host-managed directory on clients and hosts supporting No project. The sidebar also offers a project picker and per-project creation buttons.

Active workspace rows show their status on the right; idle rows show elapsed time. On touch layouts, swipe a row left to reveal 归档, or swipe all the way to archive it. On desktop, hover a row to show the archive icon. Right-click a workspace row, project header or archived row on desktop (or long-press on touch) to open its context menu for renaming, read/unread toggling, copying paths or IDs, folding groups, creating workspaces and archiving idle workspaces. Press Cmd+Shift+S to archive the selected workspace in Paseo. Running work, pending input and queued messages block archiving. For managed workspaces, review the directory before confirming. Paseo may remove the worktree and uncommitted changes.

Archiving the selected workspace opens the next visible workspace, or the previous one at the end of the list. Select an archived row to preview its conversation in a full-page read-only view rendered by Paseo, with top session tabs for multi-agent workspaces and a floating bottom pill to jump to the native workspace page for restoration. Restored workspaces sort by their last prompt.

Workspaces previously marked 已搞定 appear in the active list again. Archive them individually as needed.

The 已归档 section shows archived workspaces on the plugin host, starting with three rows and expanding on scroll or swipe. At the top, scroll up or swipe down to collapse it. Search matches titles and projects. The plugin reads Paseo's projects/workspaces.v2.json (falling back to projects/workspaces.json) and projects/projects.json on the host and refreshes after archiving and every 30 seconds.
