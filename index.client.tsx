import React from "react";
import type { PluginClientContext, PluginSidebarViewProps } from "@getpaseo/plugin/client";
import {
  ARCHIVE_PREVIEW_SCREEN_ID,
  ArchivePreviewScreen,
  toArchivePreviewParams,
  type ArchivedWorkspaceItem,
} from "./client/archive-preview";
import { sidebarMessages } from "./client/messages";
import { Sidebar } from "./client/sidebar";

const shortcuts = [
  ["pick", sidebarMessages.message("shortcutPick"), "Mod+N"],
  ["local", sidebarMessages.message("shortcutLocal"), "Mod+Shift+N"],
  ["standalone", sidebarMessages.message("shortcutStandalone"), "Mod+Alt+N"],
  ["archive", sidebarMessages.message("shortcutArchive"), "Mod+Shift+S"],
  ["previous", sidebarMessages.message("shortcutPrevious"), "Cmd+["],
  ["next", sidebarMessages.message("shortcutNext"), "Cmd+]"],
] as const;

const archivePreviewShortcuts = [
  ["archive.restore", sidebarMessages.message("shortcutArchiveRestore"), "Enter"],
  ["archive.prev-session", sidebarMessages.message("shortcutArchivePrevSession"), "Alt+ArrowLeft"],
  ["archive.next-session", sidebarMessages.message("shortcutArchiveNextSession"), "Alt+ArrowRight"],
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
      title: (params) => params.title || sidebarMessages.message("previewDefaultTitle"),
      Component: ArchivePreviewScreen,
    }),
    client.addSidebarView({
      id: "project-sidebar",
      title: sidebarMessages.message("sidebarTitle"),
      Component: ProjectSidebar,
    }),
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
