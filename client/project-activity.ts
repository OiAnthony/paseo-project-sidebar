import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import type { getPaseoClient, Group, ProjectRef, WorkspaceRef } from "@getpaseo/plugin/client";

const AGENT_PAGE_LIMIT = 100;
const MAX_AGENT_PAGES = 50;

export type ProjectActivityMap = ReadonlyMap<string, number>;

export type HostActivityClient = Pick<ReturnType<typeof getPaseoClient>, "projects" | "agents">;

export function projectActivityKey(hostId: string, projectId: string): string {
  return hostId + "\0" + projectId;
}

export function parseActivityTimestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

export function recordProjectActivity(
  map: Map<string, number>,
  hostId: string,
  projectId: string,
  timestamp: string | null | undefined,
): void {
  if (!hostId || !projectId) return;
  const parsed = parseActivityTimestamp(timestamp);
  if (parsed === null) return;
  const key = projectActivityKey(hostId, projectId);
  const existing = map.get(key);
  if (existing === undefined || parsed > existing) map.set(key, parsed);
}

export function compareWorkspaceActivity(
  left: Pick<PluginWorkspaceSnapshot, "ref" | "lastPromptAt" | "createdAt">,
  right: Pick<PluginWorkspaceSnapshot, "ref" | "lastPromptAt" | "createdAt">,
): number {
  const leftTime = parseActivityTimestamp(left.lastPromptAt ?? left.createdAt) ?? -Infinity;
  const rightTime = parseActivityTimestamp(right.lastPromptAt ?? right.createdAt) ?? -Infinity;
  return rightTime - leftTime || left.ref.key.localeCompare(right.ref.key);
}

export function collectGroupedProjectActivity(
  groups: readonly Pick<Group<WorkspaceRef>, "key" | "title">[],
): Map<string, number> {
  const activity = new Map<string, number>();
  for (const group of groups) {
    const parsed = parseActivityTimestamp(group.title);
    if (parsed === null) continue;
    const existing = activity.get(group.key);
    if (existing === undefined || parsed > existing) activity.set(group.key, parsed);
  }
  return activity;
}

export function mergeProjectActivity(
  ...maps: readonly (ProjectActivityMap | undefined)[]
): Map<string, number> {
  const merged = new Map<string, number>();
  for (const map of maps) {
    if (!map) continue;
    for (const [key, value] of map) {
      const existing = merged.get(key);
      if (existing === undefined || value > existing) merged.set(key, value);
    }
  }
  return merged;
}

export async function fetchHostProjectActivity(
  hostId: string,
  client: HostActivityClient,
): Promise<Map<string, number>> {
  const { projects } = await client.projects.list();
  const projectIdByKey = new Map<string, string>();
  const projectIdByRoot = new Map<string, string>();
  for (const project of projects) {
    if (project.projectKey) projectIdByKey.set(project.projectKey, project.projectId);
    if (project.projectRootPath) projectIdByRoot.set(project.projectRootPath, project.projectId);
  }

  const activity = new Map<string, number>();
  if (projects.length === 0) return activity;

  let cursor: string | undefined;
  for (let page = 0; page < MAX_AGENT_PAGES; page++) {
    const result = await client.agents.list({
      filter: { includeArchived: true },
      sort: [{ key: "updated_at", direction: "desc" }],
      page: { limit: AGENT_PAGE_LIMIT, cursor },
    });
    for (const entry of result.entries) {
      if (entry.agent.background || entry.agent.internal) continue;
      const projectId =
        projectIdByKey.get(entry.project.projectKey) ??
        (entry.project.checkout.mainRepoRoot
          ? projectIdByRoot.get(entry.project.checkout.mainRepoRoot)
          : undefined) ??
        projectIdByRoot.get(entry.project.checkout.cwd);
      if (!projectId) continue;
      recordProjectActivity(
        activity,
        hostId,
        projectId,
        entry.agent.lastUserMessageAt ?? entry.agent.createdAt,
      );
    }
    const nextCursor = result.pageInfo.nextCursor ?? undefined;
    if (!nextCursor || nextCursor === cursor) break;
    cursor = nextCursor;
  }

  return activity;
}

export async function fetchAllHostsProjectActivity(
  hostIds: readonly string[],
  getClient: (hostId: string) => HostActivityClient,
): Promise<Map<string, number>> {
  const results = await Promise.allSettled(
    hostIds.map(async (hostId) => fetchHostProjectActivity(hostId, getClient(hostId))),
  );
  const maps: ProjectActivityMap[] = [];
  let firstError: unknown;
  for (const result of results) {
    if (result.status === "fulfilled") maps.push(result.value);
    else if (firstError === undefined) firstError = result.reason;
  }
  if (hostIds.length > 0 && maps.length === 0) throw firstError;
  return mergeProjectActivity(...maps);
}

export function sortProjectChoices<T extends { project?: ProjectRef; name: string }>(
  choices: readonly T[],
  activity: ProjectActivityMap,
): T[] {
  return [...choices].sort((left, right) => {
    const leftTime = left.project
      ? activity.get(projectActivityKey(left.project.hostId, left.project.id))
      : undefined;
    const rightTime = right.project
      ? activity.get(projectActivityKey(right.project.hostId, right.project.id))
      : undefined;
    if (leftTime !== rightTime) {
      if (leftTime === undefined) return 1;
      if (rightTime === undefined) return -1;
      return rightTime - leftTime;
    }
    return (
      left.name.localeCompare(right.name) ||
      (left.project?.key ?? "").localeCompare(right.project?.key ?? "")
    );
  });
}
