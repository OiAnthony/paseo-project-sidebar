import React from "react";
import type { PluginClientContext, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import {
  ARCHIVE_PREVIEW_SCREEN_ID,
  ArchivePreviewScreen,
  toArchivePreviewParams,
  type ArchivedWorkspaceItem,
} from "./client/archive-preview";
import { Sidebar } from "./client/sidebar";

const shortcuts = [
  ["pick", "选择项目新建", "Mod+N"],
  ["local", "在当前项目新建", "Mod+Shift+N"],
  ["standalone", "无项目新建", "Mod+Alt+N"],
  ["archive", "归档工作区", "Mod+Shift+S"],
  ["previous", "上一个工作区", "Cmd+["],
  ["next", "下一个工作区", "Cmd+]"],
] as const;

const archivePreviewShortcuts = [
  ["archive.restore", "前往恢复归档工作区", "Enter"],
  ["archive.prev-session", "上一个归档对话", "Alt+ArrowLeft"],
  ["archive.next-session", "下一个归档对话", "Alt+ArrowRight"],
] as const;

export default function contribute(client: PluginClientContext) {
  const openArchivePreview = (item: ArchivedWorkspaceItem) => {
    client.openScreen({
      screenId: ARCHIVE_PREVIEW_SCREEN_ID,
      params: toArchivePreviewParams(item),
    });
  };
  function ProjectSidebar(props: PluginSidebarViewProps) {
    return <Sidebar {...props} openArchivePreview={openArchivePreview} />;
  }
  const cleanups = [
    client.addScreen({
      id: ARCHIVE_PREVIEW_SCREEN_ID,
      title: (params) => params.title || "已归档对话",
      Component: ArchivePreviewScreen,
    }),
    client.addSidebarView({ id: "project-sidebar", title: "Project Sidebar", Component: ProjectSidebar }),
  ];
  for (const [id, title, combo] of shortcuts) {
    cleanups.push(client.addAction({ id, title, context: "global" }));
    cleanups.push(client.addKeybinding({ action: id, combo, when: { scope: "sidebar" } }));
  }
  for (const [id, title, combo] of archivePreviewShortcuts) {
    cleanups.push(client.addAction({ id, title, context: "global" }));
    cleanups.push(client.addKeybinding({ action: id, combo, when: { scope: "archive-preview" } }));
  }
  return () => cleanups.reverse().forEach(remove => remove());
}
