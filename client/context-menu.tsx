import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Dimensions,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type ViewProps,
} from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { PluginWorkspaceSnapshot as Workspace } from "@getpaseo/plugin";
import {
  useTranslation,
  type PluginSidebarViewProps,
  type ProjectRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { sidebarMessages, type SidebarTranslate } from "./messages";
import { captureActiveElement, watchContextMenu, watchMenuKeys } from "./web";

type Theme = PluginSidebarViewProps["theme"];

export type ProjectChoice = {
  project?: ProjectRef;
  hostId: string;
  name: string;
  detail: string;
  rootPath?: string;
};

export type ContextMenuPoint = {
  x: number;
  y: number;
};

export type ContextMenuTarget =
  | {
      kind: "workspace";
      key: string;
      workspace: Workspace;
      projectChoice?: ProjectChoice;
    }
  | {
      kind: "project";
      key: string;
      title: string;
      rootPath: string | null;
      noProject: boolean;
      choice?: ProjectChoice;
      idleRefs: WorkspaceRef[];
      closed: boolean;
      anyOtherUnfolded: boolean;
    }
  | {
      kind: "archive";
      key: string;
      hostId: string;
      id: string;
      title: string;
      project: string | null;
      branch?: string | null;
      archivedAt: string;
    };

export type ContextMenuState = {
  target: ContextMenuTarget;
  anchor: ContextMenuPoint | null;
  viaKeyboard?: boolean;
};

export type ContextMenuEntry =
  | { kind: "separator"; id: string }
  | {
      kind: "item";
      id: string;
      label: string;
      icon: string;
      shortcut?: string;
      hint?: string;
      danger?: boolean;
      disabledReason?: string;
      onSelect: () => void;
    };

export type ContextMenuActions = {
  isWorkspaceUnread: (workspace: Workspace) => boolean;
  renameWorkspace: (workspace: Workspace) => void;
  toggleWorkspaceRead: (workspace: Workspace, markRead: boolean) => void;
  copyValue: (value: string, label: string) => void;
  createWorkspace: (choice?: ProjectChoice) => void;
  archiveWorkspace: (workspace: Workspace) => void;
  toggleProjectFold: (key: string) => void;
  toggleOtherProjectsFold: (key: string, foldOthers: boolean) => void;
  archiveIdleWorkspaces: (refs: readonly WorkspaceRef[]) => void;
  canPreviewArchived: boolean;
  previewArchivedWorkspace: (target: Extract<ContextMenuTarget, { kind: "archive" }>) => void;
  openArchivedWorkspace: (target: Extract<ContextMenuTarget, { kind: "archive" }>) => void;
};

const VIEWPORT_MARGIN = 8;
const DEFAULT_MENU_WIDTH = 232;

export function workspaceArchiveDisabledReason(
  workspace: Workspace,
  t: SidebarTranslate,
): string | undefined {
  if (workspace.archivingAt) return t("menuDisabledArchiving");
  if (workspace.background) return t("menuDisabledBackground");
  switch (workspace.indicator) {
    case "running":
      return t("menuDisabledRunning");
    case "waiting":
      return t("menuDisabledWaiting");
    case "needs_input":
      return t("menuDisabledNeedsInput");
    default:
      return undefined;
  }
}

export function buildContextMenuEntries(
  target: ContextMenuTarget,
  actions: ContextMenuActions,
  t: SidebarTranslate,
): ContextMenuEntry[] {
  switch (target.kind) {
    case "workspace": {
      const { workspace } = target;
      const readToggleable = workspace.indicator === "done" || workspace.indicator === "failed";
      const unread = readToggleable && actions.isWorkspaceUnread(workspace);
      const entries: ContextMenuEntry[] = [
        {
          kind: "item",
          id: "rename",
          label: t("menuRename"),
          icon: "Pencil",
          onSelect: () => actions.renameWorkspace(workspace),
        },
        {
          kind: "item",
          id: "toggle-read",
          label: readToggleable ? (unread ? t("menuMarkRead") : t("menuMarkUnread")) : t("menuMarkRead"),
          icon: readToggleable ? (unread ? "Eye" : "EyeOff") : "Eye",
          disabledReason: readToggleable ? undefined : t("menuReadDisabled"),
          onSelect: () => actions.toggleWorkspaceRead(workspace, unread),
        },
        { kind: "separator", id: "sep-copy" },
        {
          kind: "item",
          id: "copy-directory",
          label: t("menuCopyDirectory"),
          icon: "Copy",
          disabledReason: workspace.directory ? undefined : t("menuNoDirectory"),
          onSelect: () => actions.copyValue(workspace.directory, t("copyLabelDirectory")),
        },
      ];
      if (workspace.branch) {
        const branch = workspace.branch;
        entries.push({
          kind: "item",
          id: "copy-branch",
          label: t("menuCopyBranch"),
          icon: "GitBranch",
          hint: branch,
          onSelect: () => actions.copyValue(branch, t("copyLabelBranch")),
        });
      }
      entries.push(
        {
          kind: "item",
          id: "new-in-project",
          label: t("menuNewInWorkspaceProject"),
          icon: "FolderPlus",
          onSelect: () => actions.createWorkspace(target.projectChoice),
        },
        { kind: "separator", id: "sep-archive" },
        {
          kind: "item",
          id: "archive",
          label: t("menuArchiveWorkspace"),
          icon: "Archive",
          shortcut: "⌘⇧S",
          danger: true,
          disabledReason: workspaceArchiveDisabledReason(workspace, t),
          onSelect: () => actions.archiveWorkspace(workspace),
        },
      );
      return entries;
    }

    case "project": {
      const entries: ContextMenuEntry[] = [
        {
          kind: "item",
          id: "project-new",
          label: target.noProject ? t("menuProjectNewNoProject") : t("menuProjectNew"),
          icon: "Plus",
          shortcut: target.noProject ? "⌘⌥N" : "⌘⇧N",
          onSelect: () => actions.createWorkspace(target.choice),
        },
        { kind: "separator", id: "sep-fold" },
        {
          kind: "item",
          id: "project-fold",
          label: target.closed ? t("menuExpandGroup") : t("menuCollapseGroup"),
          icon: target.closed ? "ChevronDown" : "ChevronRight",
          onSelect: () => actions.toggleProjectFold(target.key),
        },
        {
          kind: "item",
          id: "project-fold-others",
          label: target.anyOtherUnfolded ? t("menuCollapseOthers") : t("menuExpandAll"),
          icon: "ChevronsDownUp",
          onSelect: () => actions.toggleOtherProjectsFold(target.key, target.anyOtherUnfolded),
        },
      ];
      if (!target.noProject && target.rootPath) {
        const rootPath = target.rootPath;
        entries.push(
          { kind: "separator", id: "sep-root" },
          {
            kind: "item",
            id: "copy-project-root",
            label: t("menuCopyProjectRoot"),
            icon: "Copy",
            onSelect: () => actions.copyValue(rootPath, t("copyLabelProjectRoot")),
          },
        );
      }
      entries.push(
        { kind: "separator", id: "sep-idle-archive" },
        {
          kind: "item",
          id: "archive-idle",
          label: t("menuArchiveIdle", { count: target.idleRefs.length }),
          icon: "Archive",
          danger: true,
          disabledReason: target.idleRefs.length === 0 ? t("menuArchiveIdleDisabled") : undefined,
          onSelect: () => actions.archiveIdleWorkspaces(target.idleRefs),
        },
      );
      return entries;
    }

    case "archive": {
      const entries: ContextMenuEntry[] = [];
      if (actions.canPreviewArchived) {
        entries.push({
          kind: "item",
          id: "archive-preview",
          label: t("menuPreviewConversation"),
          icon: "Eye",
          onSelect: () => actions.previewArchivedWorkspace(target),
        });
      }
      entries.push(
        {
          kind: "item",
          id: "archive-open",
          label: actions.canPreviewArchived ? t("menuOpenHistoryPage") : t("menuOpenHistory"),
          icon: "History",
          onSelect: () => actions.openArchivedWorkspace(target),
        },
        { kind: "separator", id: "sep-archive-copy" },
        {
          kind: "item",
          id: "archive-copy-title",
          label: t("menuCopyTitle"),
          icon: "Copy",
          onSelect: () => actions.copyValue(target.title, t("copyLabelTitle")),
        },
        {
          kind: "item",
          id: "archive-copy-id",
          label: t("menuCopyWorkspaceId"),
          icon: "Hash",
          hint: target.id,
          onSelect: () => actions.copyValue(target.id, t("copyLabelWorkspaceId")),
        },
      );
      return entries;
    }
  }
}

export function clampMenuPosition(
  anchor: ContextMenuPoint,
  menuSize: { width: number; height: number },
  viewport: { width: number; height: number },
): { left: number; top: number } {
  const preferLeft =
    anchor.x + menuSize.width + VIEWPORT_MARGIN <= viewport.width
      ? anchor.x
      : anchor.x - menuSize.width >= VIEWPORT_MARGIN
        ? anchor.x - menuSize.width
        : viewport.width - menuSize.width - VIEWPORT_MARGIN;
  const preferTop =
    anchor.y + menuSize.height + VIEWPORT_MARGIN <= viewport.height
      ? anchor.y
      : anchor.y - menuSize.height >= VIEWPORT_MARGIN
        ? anchor.y - menuSize.height
        : viewport.height - menuSize.height - VIEWPORT_MARGIN;
  const maxLeft = Math.max(VIEWPORT_MARGIN, viewport.width - menuSize.width - VIEWPORT_MARGIN);
  const maxTop = Math.max(VIEWPORT_MARGIN, viewport.height - menuSize.height - VIEWPORT_MARGIN);
  return {
    left: Math.min(Math.max(preferLeft, VIEWPORT_MARGIN), maxLeft),
    top: Math.min(Math.max(preferTop, VIEWPORT_MARGIN), maxTop),
  };
}

function estimateMenuHeight(entries: readonly ContextMenuEntry[]): number {
  let height = 12;
  for (const entry of entries) {
    if (entry.kind === "separator") height += 9;
    else height += entry.disabledReason ? 46 : 32;
  }
  return height;
}

function describeTarget(
  target: ContextMenuTarget,
  t: SidebarTranslate,
): { title: string; subtitle?: string } {
  switch (target.kind) {
    case "workspace": {
      const { workspace } = target;
      const subtitle = [workspace.projectDisplayName || t("noProject"), workspace.branch]
        .filter(Boolean)
        .join(" · ");
      return {
        title: workspace.title || workspace.name,
        subtitle: subtitle || undefined,
      };
    }
    case "project":
      return {
        title: target.title,
        subtitle: target.noProject ? t("noProjectWorkspaces") : (target.rootPath ?? undefined),
      };
    case "archive":
      return {
        title: target.title,
        subtitle: t("menuArchiveSubtitle", { project: target.project || t("noProject") }),
      };
  }
}

export function ContextMenuArea({
  disabled = false,
  onOpen,
  children,
  ...rest
}: ViewProps & {
  disabled?: boolean;
  onOpen: (point: ContextMenuPoint, viaKeyboard?: boolean) => void;
}) {
  const ref = useRef<View>(null);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  useEffect(() => {
    if (disabled || !ref.current) return;
    return watchContextMenu(ref.current, (point, viaKeyboard) => onOpenRef.current(point, viaKeyboard));
  }, [disabled]);

  return (
    <View ref={ref} {...rest}>
      {children}
    </View>
  );
}

export function ContextMenu({
  state,
  entries,
  theme,
  touch,
  onClose,
}: {
  state: ContextMenuState;
  entries: readonly ContextMenuEntry[];
  theme: Theme;
  touch: boolean;
  onClose: () => void;
}) {
  const desktop = !touch && state.anchor !== null;
  const { colors, fontSize } = theme;
  const sm = fontSize?.sm ?? 12;
  const base = fontSize?.base ?? 14;
  const captionSize = Math.max(11, sm - 1);

  const { t } = useTranslation(sidebarMessages);
  const [viewport, setViewport] = useState(() => Dimensions.get("window"));
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const backdropRef = useRef<View>(null);

  const enabledItems = useMemo(
    () =>
      entries.filter(
        (entry): entry is Extract<ContextMenuEntry, { kind: "item" }> =>
          entry.kind === "item" && !entry.disabledReason,
      ),
    [entries],
  );

  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const enabledRef = useRef(enabledItems);
  enabledRef.current = enabledItems;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setMeasured(null);
    setActiveId(state.viaKeyboard ? (enabledRef.current[0]?.id ?? null) : null);
  }, [state.target.kind, state.target.key, state.anchor?.x, state.anchor?.y, state.viaKeyboard]);

  useEffect(() => {
    if (!desktop) return;
    return captureActiveElement();
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    setViewport(Dimensions.get("window"));
    const subscription = Dimensions.addEventListener("change", ({ window: next }) => {
      setViewport(next);
    });
    return () => subscription.remove();
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    return watchMenuKeys({
      onEscape: () => onCloseRef.current(),
      onMove: (delta) => {
        const items = enabledRef.current;
        if (items.length === 0) return;
        const current = activeIdRef.current;
        if (current === null) {
          setActiveId(delta === 1 ? items[0].id : items[items.length - 1].id);
          return;
        }
        const index = items.findIndex((item) => item.id === current);
        if (index < 0) {
          setActiveId(delta === 1 ? items[0].id : items[items.length - 1].id);
          return;
        }
        const next = items[(index + delta + items.length) % items.length];
        setActiveId(next.id);
      },
      onSelect: () => {
        const current = activeIdRef.current;
        if (current === null) return;
        const item = enabledRef.current.find((candidate) => candidate.id === current);
        if (!item) return;
        onCloseRef.current();
        item.onSelect();
      },
    });
  }, [desktop]);

  useEffect(() => {
    if (!desktop || !backdropRef.current) return;
    return watchContextMenu(backdropRef.current, () => onCloseRef.current());
  }, [desktop]);

  const handleSelect = (entry: Extract<ContextMenuEntry, { kind: "item" }>) => {
    if (entry.disabledReason) return;
    onClose();
    entry.onSelect();
  };

  if (desktop && state.anchor) {
    const size = measured ?? { width: DEFAULT_MENU_WIDTH, height: estimateMenuHeight(entries) };
    const position = clampMenuPosition(state.anchor, size, viewport);

    const onMenuLayout = (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      setMeasured((prev) =>
        prev && Math.abs(prev.width - width) < 0.5 && Math.abs(prev.height - height) < 0.5
          ? prev
          : { width, height },
      );
    };

    return (
      <Modal transparent animationType="none" onRequestClose={onClose}>
        <View ref={backdropRef} style={styles.desktopOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            accessible={false}
            onPress={onClose}
          />
          <View
            accessibilityRole="menu"
            onLayout={onMenuLayout}
            style={[
              styles.desktopMenu,
              {
                left: position.left,
                top: position.top,
                backgroundColor: colors.surface1,
                borderColor: colors.border,
                shadowColor: colors.foreground,
              },
            ]}
          >
            {entries.map((entry) => {
              if (entry.kind === "separator") {
                return (
                  <View
                    key={entry.id}
                    style={[styles.separator, { backgroundColor: colors.border }]}
                  />
                );
              }
              const disabled = Boolean(entry.disabledReason);
              const highlighted = !disabled && activeId === entry.id;
              const textColor = disabled
                ? colors.foregroundMuted
                : entry.danger
                  ? colors.statusDanger
                  : colors.foreground;
              const iconColor = disabled
                ? colors.foregroundMuted
                : entry.danger
                  ? colors.statusDanger
                  : highlighted
                    ? colors.foreground
                    : colors.foregroundMuted;

              return (
                <Pressable
                  key={entry.id}
                  accessibilityRole="menuitem"
                  accessibilityLabel={entry.label}
                  accessibilityState={{ disabled }}
                  disabled={disabled}
                  onHoverIn={disabled ? undefined : () => setActiveId(entry.id)}
                  onHoverOut={
                    disabled
                      ? undefined
                      : () => setActiveId((prev) => (prev === entry.id ? null : prev))
                  }
                  onPress={() => handleSelect(entry)}
                  style={[
                    styles.desktopItem,
                    highlighted && { backgroundColor: colors.surface2 },
                    disabled && styles.disabledItem,
                  ]}
                >
                  <Icon name={entry.icon} size={15} color={iconColor} />
                  <View style={styles.itemBody}>
                    <View style={styles.itemHeader}>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.itemLabel,
                          {
                            color: textColor,
                            fontSize: sm + 1,
                            lineHeight: sm + 6,
                          },
                        ]}
                      >
                        {entry.label}
                      </Text>
                      {entry.shortcut && (
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.shortcut,
                            {
                              color: colors.foregroundMuted,
                              fontSize: captionSize,
                            },
                          ]}
                        >
                          {entry.shortcut}
                        </Text>
                      )}
                      {!entry.shortcut && entry.hint && (
                        <Text
                          numberOfLines={1}
                          ellipsizeMode="middle"
                          style={[
                            styles.hint,
                            {
                              color: colors.foregroundMuted,
                              fontSize: captionSize,
                            },
                          ]}
                        >
                          {entry.hint}
                        </Text>
                      )}
                    </View>
                    {entry.disabledReason && (
                      <Text
                        numberOfLines={2}
                        style={{
                          color: colors.foregroundMuted,
                          fontSize: captionSize,
                          lineHeight: captionSize + 4,
                        }}
                      >
                        {entry.disabledReason}
                      </Text>
                    )}
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
      </Modal>
    );
  }

  const header = describeTarget(state.target, t);

  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.sheetOverlay}>
        <Pressable
          style={[StyleSheet.absoluteFill, styles.sheetBackdrop, { backgroundColor: colors.surface0 }]}
          accessible={false}
          onPress={onClose}
        />
        <View
          accessibilityRole="menu"
          style={[
            styles.sheet,
            {
              backgroundColor: colors.surface1,
              borderColor: colors.border,
            },
          ]}
        >
          <View style={[styles.grabber, { backgroundColor: colors.border }]} />
          <View style={styles.sheetHeader}>
            <Text
              numberOfLines={1}
              style={{
                color: colors.foreground,
                fontSize: base,
                lineHeight: base + 6,
                fontWeight: "600",
              }}
            >
              {header.title}
            </Text>
            {header.subtitle && (
              <Text
                numberOfLines={1}
                ellipsizeMode="middle"
                style={{
                  color: colors.foregroundMuted,
                  fontSize: sm,
                  lineHeight: sm + 4,
                }}
              >
                {header.subtitle}
              </Text>
            )}
          </View>
          <View style={[styles.sheetDivider, { backgroundColor: colors.border }]} />
          {entries.map((entry) => {
            if (entry.kind === "separator") {
              return (
                <View
                  key={entry.id}
                  style={[styles.sheetSeparator, { backgroundColor: colors.border }]}
                />
              );
            }
            const disabled = Boolean(entry.disabledReason);
            const textColor = disabled
              ? colors.foregroundMuted
              : entry.danger
                ? colors.statusDanger
                : colors.foreground;
            const iconColor = disabled
              ? colors.foregroundMuted
              : entry.danger
                ? colors.statusDanger
                : colors.foregroundMuted;

            return (
              <Pressable
                key={entry.id}
                accessibilityRole="menuitem"
                accessibilityLabel={entry.label}
                accessibilityState={{ disabled }}
                disabled={disabled}
                onPress={() => handleSelect(entry)}
                style={({ pressed }) => [
                  styles.sheetItem,
                  pressed && !disabled && { backgroundColor: colors.surface2 },
                  disabled && styles.disabledItem,
                ]}
              >
                <Icon name={entry.icon} size={18} color={iconColor} />
                <View style={styles.itemBody}>
                  <View style={styles.itemHeader}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.itemLabel,
                        {
                          color: textColor,
                          fontSize: base,
                          lineHeight: base + 6,
                        },
                      ]}
                    >
                      {entry.label}
                    </Text>
                    {entry.hint && (
                      <Text
                        numberOfLines={1}
                        ellipsizeMode="middle"
                        style={[
                          styles.hint,
                          {
                            color: colors.foregroundMuted,
                            fontSize: sm,
                          },
                        ]}
                      >
                        {entry.hint}
                      </Text>
                    )}
                  </View>
                  {entry.disabledReason && (
                    <Text
                      numberOfLines={2}
                      style={{
                        color: colors.foregroundMuted,
                        fontSize: sm,
                        lineHeight: sm + 4,
                      }}
                    >
                      {entry.disabledReason}
                    </Text>
                  )}
                </View>
              </Pressable>
            );
          })}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("cancel")}
            onPress={onClose}
            style={({ pressed }) => [
              styles.sheetCancel,
              {
                backgroundColor: colors.surface2,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <Text
              style={{
                color: colors.foreground,
                fontSize: base,
                fontWeight: "600",
              }}
            >
              {t("cancel")}
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  desktopOverlay: {
    flex: 1,
  },
  desktopMenu: {
    position: "absolute",
    minWidth: 220,
    maxWidth: 280,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 5,
    paddingHorizontal: 5,
    shadowOpacity: 0.18,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
  separator: {
    height: 1,
    marginVertical: 4,
    marginHorizontal: 4,
    opacity: 0.7,
  },
  desktopItem: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 32,
    paddingHorizontal: 8,
    paddingVertical: 5,
    gap: 8,
    borderRadius: 6,
  },
  disabledItem: {
    opacity: 0.58,
  },
  itemBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  itemHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  itemLabel: {
    flex: 1,
    fontWeight: "500",
  },
  shortcut: {
    fontVariant: ["tabular-nums"],
  },
  hint: {
    maxWidth: 104,
  },
  sheetOverlay: {
    flex: 1,
    justifyContent: "flex-end",
  },
  sheetBackdrop: {
    opacity: 0.55,
  },
  sheet: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingTop: 8,
    paddingBottom: 20,
    paddingHorizontal: 12,
  },
  grabber: {
    alignSelf: "center",
    width: 36,
    height: 4,
    borderRadius: 2,
    marginBottom: 10,
  },
  sheetHeader: {
    paddingHorizontal: 8,
    paddingBottom: 10,
    gap: 2,
  },
  sheetDivider: {
    height: 1,
    marginBottom: 4,
    opacity: 0.7,
  },
  sheetSeparator: {
    height: 1,
    marginVertical: 4,
    marginHorizontal: 8,
    opacity: 0.6,
  },
  sheetItem: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 48,
    paddingHorizontal: 10,
    paddingVertical: 10,
    gap: 12,
    borderRadius: 10,
  },
  sheetCancel: {
    marginTop: 10,
    minHeight: 48,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
});
