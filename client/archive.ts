import type { PluginWorkspaceSnapshot as Workspace } from "@getpaseo/plugin";
import type { getPaseoClient } from "@getpaseo/plugin/client";

export function byPrompt(a: Workspace, b: Workspace) {
  return (b.lastPromptAt ?? b.createdAt ?? "").localeCompare(a.lastPromptAt ?? a.createdAt ?? "") ||
    a.ref.key.localeCompare(b.ref.key);
}

type Client = ReturnType<typeof getPaseoClient>;
type WorkspaceHandle = ReturnType<Client["workspaces"]["ref"]>;
type Snapshot = ReturnType<WorkspaceHandle["current"]>;

export function archiveConfirmationPath(
  snapshot: Snapshot,
  lastPromptAt: string | null,
  confirmedDirectory: string | null,
) {
  if (!snapshot || snapshot.archivingAt) throw new Error("工作区已移除或正在归档");
  const last = snapshot.lastUserMessageAt ? new Date(snapshot.lastUserMessageAt).toISOString() : null;
  if (last !== lastPromptAt) throw new Error("工作区已更新，请重试");
  if (snapshot.setupStatus === "running" || ["running", "waiting", "needs_input"].includes(snapshot.status)) {
    throw new Error("工作区仍在运行或等待输入");
  }
  const managed = snapshot.worktreeSlug || !["directory", "local_checkout"].includes(snapshot.workspaceKind);
  if (!managed) return null;
  if (!snapshot.workspaceDirectory) throw new Error("无法确认托管工作目录，请在 Paseo 中归档");
  return confirmedDirectory === snapshot.workspaceDirectory ? null : snapshot.workspaceDirectory;
}

export async function archiveWorkspace(
  client: Client,
  workspace: Pick<Workspace, "id" | "lastPromptAt">,
  confirmedDirectory: string | null,
) {
  const { id, lastPromptAt } = workspace;
  const handle = client.workspaces.ref(id);
  const directory = archiveConfirmationPath(await handle.refresh(), lastPromptAt, confirmedDirectory);
  if (await hasPendingAgentWork(client, id)) {
    throw new Error("工作区仍在运行、等待输入或有排队消息");
  }
  if (directory) return { confirmationRequired: true, directory } as const;

  try {
    const result = await client.workspaces.archive(id);
    if (result.error || !result.archivedAt) throw new Error(result.error || "工作区归档失败");
  } catch (error) {
    await handle.refresh().catch((refreshError) => {
      throw new Error(String(error) + "。刷新工作区失败：" + String(refreshError));
    });
    throw error;
  }
  return { confirmationRequired: false } as const;
}

async function hasPendingAgentWork(client: Client, id: string) {
  let cursor: string | undefined;
  do {
    const result = await client.agents.list({
      filter: { workspaceId: id, includeBackground: true },
      page: { limit: 100, cursor },
    });
    for (const { agent } of result.entries) {
      if (agent.archivedAt) continue;
      if (agent.activeTurn || agent.pendingPermissions.length ||
          agent.status === "running" || agent.status === "initializing") return true;
      const queue = await client.agents.ref(agent.id).queue.list();
      if (queue.items.length) return true;
    }
    cursor = result.pageInfo.nextCursor ?? undefined;
  } while (cursor);
  return false;
}
