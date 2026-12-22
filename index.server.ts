import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { historyRpc } from "./shared/history";

const workspaces = z.array(z.object({
  workspaceId: z.string(),
  projectId: z.string().nullish(),
  displayName: z.string(),
  title: z.string().nullish(),
  branch: z.string().nullish(),
  archivedAt: z.iso.datetime().nullish(),
  background: z.boolean().optional(),
}));
const projects = z.array(z.object({
  projectId: z.string(),
  displayName: z.string(),
  customName: z.string().nullish(),
}));

async function readWorkspacesFile(dir: string) {
  try {
    return await readFile(join(dir, "workspaces.v2.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return readFile(join(dir, "workspaces.json"), "utf8");
    }
    throw error;
  }
}

export async function listHistory() {
  const dir = join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "projects");
  const [serverId, workspaceData, projectData] = await Promise.all([
    readFile(join(dir, "..", "server-id"), "utf8"),
    readWorkspacesFile(dir),
    readFile(join(dir, "projects.json"), "utf8"),
  ]);
  const names = new Map(projects.parse(JSON.parse(projectData)).map(p => [p.projectId, p.customName || p.displayName]));
  return workspaces.parse(JSON.parse(workspaceData))
    .flatMap(w => w.archivedAt && !w.background ? [{
      hostId: serverId.trim(),
      id: w.workspaceId,
      title: w.title || w.displayName,
      project: w.projectId ? (names.get(w.projectId) ?? w.displayName) : "无项目",
      branch: w.branch ?? null,
      archivedAt: w.archivedAt,
    }] : [])
    .sort((a, b) => b.archivedAt.localeCompare(a.archivedAt));
}

export default function contribute(server: PluginServerContext) {
  server.handle(historyRpc, listHistory);
  return () => {};
}
