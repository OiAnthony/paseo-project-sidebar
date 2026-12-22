import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo, ActivityIndicator, Animated, LayoutAnimation, Modal, PanResponder, Platform, Pressable, StyleSheet, Text, View,
} from "react-native";
import { copyText, Icon, ProjectIcon, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import type { PluginWorkspaceSnapshot as Workspace } from "@getpaseo/plugin";
import {
  getPaseoClient,
  useActionHandler,
  useActionScope,
  useHosts,
  useProjects,
  useRpc,
  useTranslation,
  useWorkspace,
  useWorkspaces,
  type PluginSidebarViewProps,
  type ProjectRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { formatRelativeTime, sidebarMessages, type SidebarTranslate } from "./messages";
import { archiveWorkspace, byPrompt } from "./archive";
import {
  collectGroupedProjectActivity,
  compareWorkspaceActivity,
  fetchAllHostsProjectActivity,
  mergeProjectActivity,
  projectActivityKey,
  sortProjectChoices,
} from "./project-activity";

import { useQuery } from "@tanstack/react-query";
import { historyRpc } from "../shared/history";
import {
  animateArchiveResize,
  captureActiveElement,
  focusViewElement,
  isKeyboardFocusActive,
  measureArchiveHeight,
  openNoProjectNewWorkspace,
  watchArchiveWheel,
  watchEscapeKey,
} from "./web";
import {
  buildContextMenuEntries,
  ContextMenu,
  ContextMenuArea,
  type ContextMenuPoint,
  type ContextMenuState,
  type ProjectChoice,
} from "./context-menu";
import {
  canPreviewArchivedConversation,
  useActiveArchivePreviewKey,
  type ArchivedWorkspaceItem,
} from "./archive-preview";

const archivePreviewCount = 3;
const archiveSwipeWidth = 72;
const archiveFullSwipe = archiveSwipeWidth + 48;
const fallbackIndicatorKeys: Record<
  Workspace["indicator"],
  "statusRunning" | "statusNeedsInput" | "statusFailed" | "statusWaiting" | "statusAttention" | "statusDone"
> = {
  running: "statusRunning",
  needs_input: "statusNeedsInput",
  failed: "statusFailed",
  waiting: "statusWaiting",
  attention: "statusAttention",
  done: "statusDone",
};

type Colors = PluginSidebarViewProps["theme"]["colors"];
type Choice = ProjectChoice;

type Theme = PluginSidebarViewProps["theme"];
type ArchiveTarget = Pick<
  Workspace,
  "ref" | "hostId" | "id" | "name" | "title" | "lastPromptAt" | "archivingAt" | "background"
>;
type WorkspaceSeenState =
  | { kind: "seen"; at: number }
  | { kind: "read"; at: number }
  | { kind: "unread" };

function elapsed(timestamp: string | null, now: number, t: SidebarTranslate) {
  return formatRelativeTime(timestamp, now, t, "short");
}

// The SDK exposes the foreground but omits Paseo's sidebar hover and selection fills.
function rowFill(colors: Colors, selected: boolean) {
  if (!/^#[0-9a-f]{6}$/i.test(colors.foreground)) return selected ? colors.surface2 : colors.surface1;
  const light = parseInt(colors.foreground.slice(3, 5), 16) < 128;
  const alpha = light ? (selected ? "25" : "12") : selected ? "14" : "0c";
  return colors.foreground + alpha;
}

function Tool({
  icon,
  label,
  onPress,
  colors,
}: {
  icon: string;
  label: string;
  onPress: () => void;
  colors: Colors;
}) {
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      onFocus={() => {
        if (isKeyboardFocusActive()) setFocused(true);
      }}
      onBlur={() => setFocused(false)}
      onPress={onPress}
      style={[
        styles.button,
        (hover || focused) && { backgroundColor: rowFill(colors, true) },
        focused && { borderWidth: 1, borderColor: colors.accent },
      ]}
    >
      <Icon name={icon} size={16} color={hover || focused ? colors.foreground : colors.foregroundMuted} />
    </Pressable>
  );
}

const t3StatusColors = {
  light: {
    info: "#1d4ed8",
    indigo: "#4f46e5",
    warning: "#b45309",
    error: "#b91c1c",
    success: "#047857",
    muted: "#71717a",
  },
  dark: {
    info: "#60a5fa",
    indigo: "#a5b4fc",
    warning: "#fbbf24",
    error: "#f87171",
    success: "#34d399",
    muted: "#a3a3a3",
  },
} as const;

function themeIsDark(colors: Colors) {
  const hex = colors.surface0;
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return false;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
}

function statusColor(colors: Colors, indicator: Workspace["indicator"]) {
  const palette = t3StatusColors[themeIsDark(colors) ? "dark" : "light"];
  switch (indicator) {
    case "running":
      return palette.info;
    case "needs_input":
      return palette.indigo;
    case "attention":
      return palette.warning;
    case "failed":
      return palette.error;
    case "done":
      return palette.success;
    case "waiting":
      return palette.muted;
  }
}

const T3_CIRCLE = '<circle cx="12" cy="12" r="10"/>';
const T3_SHIELD =
  '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>';

// T3 Code's filled status glyphs: a solid silhouette with the glyph cut out of it.
function t3FilledIcon(id: string, shape: string, glyph: string) {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">' +
    `<mask id="${id}"><rect width="24" height="24" fill="white"/>` +
    `<path d="${glyph}" fill="none" stroke="black" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></mask>` +
    '<g stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    `<g mask="url(#${id})">${shape}</g></g></svg>`
  );
}

function useStatusPulse(active: boolean) {
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!active) {
      opacity.stopAnimation();
      opacity.setValue(1);
      return;
    }
    let loop: Animated.CompositeAnimation | null = null;
    let cancelled = false;
    const start = () => {
      if (cancelled || loop) return;
      opacity.setValue(1);
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(opacity, { toValue: 1, duration: 800, useNativeDriver: false }),
          Animated.timing(opacity, { toValue: 0.5, duration: 200, useNativeDriver: false }),
          Animated.timing(opacity, { toValue: 0.5, duration: 800, useNativeDriver: false }),
          Animated.timing(opacity, { toValue: 1, duration: 200, useNativeDriver: false }),
        ]),
      );
      loop.start();
    };
    const stop = () => {
      loop?.stop();
      loop = null;
      opacity.setValue(1);
    };
    let cleanup: (() => void) | undefined;
    if (Platform.OS === "web") {
      const browser = globalThis as typeof globalThis & {
        matchMedia?: (query: string) => {
          matches: boolean;
          addEventListener?: (type: string, listener: () => void) => void;
          removeEventListener?: (type: string, listener: () => void) => void;
        };
      };
      const media = typeof browser.matchMedia === "function"
        ? browser.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
      if (media) {
        if (!media.matches) start();
        const onChange = () => {
          if (media.matches) stop();
          else start();
        };
        media.addEventListener?.("change", onChange);
        cleanup = () => media.removeEventListener?.("change", onChange);
      } else {
        start();
      }
    } else {
      void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
        if (!enabled) start();
      });
      const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) => {
        if (enabled) stop();
        else start();
      });
      cleanup = () => subscription.remove();
    }
    return () => {
      cancelled = true;
      cleanup?.();
      stop();
    };
  }, [active, opacity]);
  return opacity;
}

function Status({ indicator, colors }: { indicator: Workspace["indicator"]; colors: Colors }) {
  const color = statusColor(colors, indicator);
  const maskId = "s" + React.useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const pulse = useStatusPulse(indicator === "running");
  let icon: React.ReactNode;
  switch (indicator) {
    case "running":
      icon = <Icon name="CircleDashed" size={14} color={color} />;
      break;
    case "waiting":
      icon = <Icon name="CircleDotDashed" size={14} color={color} />;
      break;
    case "needs_input":
      icon = (
        <Icon
          icon={{ svg: t3FilledIcon(maskId, T3_CIRCLE, "M9.1 9a3 3 0 0 1 5.82 1c0 2-2.91 3-2.91 3M12 17h.01") }}
          size={14}
          color={color}
        />
      );
      break;
    case "attention":
      icon = <Icon icon={{ svg: t3FilledIcon(maskId, T3_SHIELD, "M12 8v4M12 16h.01") }} size={14} color={color} />;
      break;
    case "failed":
      icon = <Icon icon={{ svg: t3FilledIcon(maskId, T3_CIRCLE, "M12 7v5.5M12 16.5h.01") }} size={14} color={color} />;
      break;
    case "done":
      icon = <Icon icon={{ svg: t3FilledIcon(maskId, T3_CIRCLE, "m7.5 12 3 3 6-6") }} size={14} color={color} />;
      break;
  }
  return (
    <Animated.View style={indicator === "running" ? { opacity: pulse } : undefined}>
      {icon}
    </Animated.View>
  );
}

type VisibleStatus = { indicator: Workspace["indicator"]; label: string };

function resolveWorkspaceStatus(
  workspace: Workspace,
  seen: WorkspaceSeenState | null,
  t: SidebarTranslate,
): VisibleStatus | null {
  const indicator = workspace.indicator;
  const enteredAt = workspace.statusEnteredAt ? Date.parse(workspace.statusEnteredAt) : NaN;
  if (indicator === "failed") {
    const unseen =
      seen === null
        ? true
        : seen.kind === "unread"
          ? true
          : seen.kind === "read"
            ? !Number.isNaN(enteredAt) && enteredAt > seen.at
            : Number.isNaN(enteredAt) || enteredAt > seen.at;
    if (!unseen) return null;
  } else if (indicator === "done") {
    const unseen =
      seen === null
        ? false
        : seen.kind === "unread"
          ? true
          : !Number.isNaN(enteredAt) && enteredAt > seen.at;
    if (!unseen) return null;
  }
  return { indicator, label: workspace.indicatorLabel ?? t(fallbackIndicatorKeys[indicator]) };
}

function TrailingStatus({
  workspace,
  status,
  theme,
  now,
}: {
  workspace: Workspace;
  status: VisibleStatus;
  theme: Theme;
  now: number;
}) {
  const { t } = useTranslation(sidebarMessages);
  const { indicator, label } = status;
  const duration = indicator === "running" || indicator === "waiting"
    ? elapsed(workspace.statusEnteredAt, now, t)
    : "";
  return (
    <View style={styles.status}>
      <Status indicator={indicator} colors={theme.colors} />
      <Text
        numberOfLines={1}
        style={[styles.statusLabel, { fontSize: theme.fontSize?.sm ?? 12, color: statusColor(theme.colors, indicator) }]}
      >
        {duration ? label + " " + duration : label}
      </Text>
    </View>
  );
}

function workspaceTitleStyle(theme: Theme, hover: boolean, recede = false) {
  const fontSize = theme.fontSize?.base ?? 14;
  return {
    fontSize,
    lineHeight: fontSize + 6,
    color: theme.colors.foreground,
    fontWeight: "500" as const,
    opacity: !recede || hover ? 1 : 0.76,
  };
}

function InlineRenameInput({
  workspace,
  theme,
  onCommit,
  onCancel,
}: {
  workspace: Workspace;
  theme: Theme;
  onCommit: (workspace: Workspace, title: string | null) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation(sidebarMessages);
  const [draft, setDraft] = useState(workspace.title ?? workspace.name);
  const inputRef = useRef<React.ElementRef<typeof TextInput>>(null);
  const done = useRef(false);
  const focused = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, []);

  const commit = () => {
    if (done.current) return;
    done.current = true;
    const trimmed = draft.trim();
    const nextTitle = trimmed.length === 0 ? null : trimmed;
    if (nextTitle === workspace.title || (workspace.title === null && trimmed === workspace.name)) {
      onCancel();
      return;
    }
    onCommit(workspace, nextTitle);
  };

  const cancel = () => {
    if (done.current) return;
    done.current = true;
    onCancel();
  };

  return (
    <TextInput
      ref={inputRef}
      autoFocus
      selectTextOnFocus
      accessibilityLabel={t("renameWorkspaceLabel", { title: workspace.title || workspace.name })}
      value={draft}
      onChangeText={setDraft}
      placeholder={workspace.name}
      placeholderTextColor={theme.colors.foregroundMuted}
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={() => {
        if (focused.current) commit();
      }}
      onSubmitEditing={commit}
      onKeyPress={(event) => {
        if (event.nativeEvent.key === "Escape") {
          event.preventDefault();
          cancel();
        }
      }}
      style={[
        styles.label,
        workspaceTitleStyle(theme, true),
        styles.inlineInput,
        { borderColor: theme.colors.accent, backgroundColor: theme.colors.surface0 },
      ]}
    />
  );
}

function WorkspaceRow({
  item,
  selected,
  contextTargeted,
  editing,
  theme,
  open,
  archive,
  archiving,
  touch,
  swipeOpen,
  onSwipeOpen,
  onContextMenu,
  onCommitRename,
  onCancelRename,
  now,
  seen,
}: {
  item: WorkspaceRef;
  selected: boolean;
  contextTargeted: boolean;
  editing: boolean;
  theme: Theme;
  open: () => void;
  archiving: boolean;
  archive: (workspace: Workspace) => void;
  touch: boolean;
  swipeOpen: boolean;
  onSwipeOpen: (open: boolean) => void;
  onContextMenu: (workspace: Workspace, anchor: ContextMenuPoint | null, viaKeyboard?: boolean) => void;
  onCommitRename: (workspace: Workspace, title: string | null) => void;
  onCancelRename: () => void;
  now: number;
  seen: WorkspaceSeenState | null;
}) {
  const { t } = useTranslation(sidebarMessages);
  const workspace = useWorkspace(item);
  const [hover, setHover] = useState(false);
  const [rowFocus, setRowFocus] = useState(false);
  const [focus, setFocus] = useState(false);
  const [armed, setArmed] = useState(false);
  const translate = useRef(new Animated.Value(0)).current;
  const gesture = useRef({ offset: 0, startOffset: 0, moved: false, armed: false });
  const workspaceRef = useRef<Workspace | null>(workspace);
  workspaceRef.current = workspace;
  const latest = useRef({ archiving, touch, swipeOpen, archive, onSwipeOpen });
  latest.current = { archiving, touch, swipeOpen, archive, onSwipeOpen };

  const springTo = useCallback((to: number) => {
    Animated.spring(translate, {
      toValue: to,
      useNativeDriver: false,
      bounciness: 0,
      speed: 22,
    }).start();
  }, [translate]);

  const settle = useCallback((to: number, open: boolean) => {
    gesture.current.offset = to;
    gesture.current.armed = false;
    setArmed(false);
    springTo(to);
    latest.current.onSwipeOpen(open);
  }, [springTo]);

  const shouldSwipe = useCallback((_: unknown, g: { dx: number; dy: number }) => {
    const current = latest.current;
    if (!current.touch || current.archiving) return false;
    if (Math.abs(g.dx) < 10 || Math.abs(g.dx) <= Math.abs(g.dy) * 1.3) return false;
    return current.swipeOpen || g.dx < 0;
  }, []);

  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponderCapture: () => {
      gesture.current.moved = false;
      return false;
    },
    onMoveShouldSetPanResponder: shouldSwipe,
    onMoveShouldSetPanResponderCapture: shouldSwipe,
    onPanResponderGrant: () => {
      latest.current.onSwipeOpen(true);
      gesture.current.startOffset = gesture.current.offset;
      translate.stopAnimation((value: number) => {
        gesture.current.offset = value;
        gesture.current.startOffset = value;
      });
    },
    onPanResponderMove: (_, g) => {
      const limit = -(archiveSwipeWidth + 56);
      const next = Math.max(limit, Math.min(0, gesture.current.startOffset + g.dx));
      gesture.current.moved = true;
      translate.setValue(next);
      const nextArmed = next <= -archiveFullSwipe;
      if (nextArmed !== gesture.current.armed) {
        gesture.current.armed = nextArmed;
        setArmed(nextArmed);
      }
    },
    onPanResponderRelease: (_, g) => {
      const limit = -(archiveSwipeWidth + 56);
      const next = Math.max(limit, Math.min(0, gesture.current.startOffset + g.dx));
      const target = workspaceRef.current;
      if (next <= -archiveFullSwipe && !latest.current.archiving && target) {
        settle(-archiveSwipeWidth, true);
        latest.current.archive(target);
        return;
      }
      if (next <= -archiveSwipeWidth / 2) settle(-archiveSwipeWidth, true);
      else settle(0, false);
    },
    onPanResponderTerminate: () => {
      gesture.current.armed = false;
      setArmed(false);
      settle(gesture.current.offset, gesture.current.offset !== 0);
    },
    onPanResponderTerminationRequest: () => false,
  }), [settle, shouldSwipe, translate]);

  const wasArchiving = useRef(archiving);
  useEffect(() => {
    if (wasArchiving.current && !archiving && gesture.current.offset !== 0) {
      settle(0, false);
    }
    wasArchiving.current = archiving;
  }, [archiving, settle]);

  useEffect(() => {
    if (!swipeOpen && gesture.current.offset !== 0) {
      gesture.current.offset = 0;
      gesture.current.armed = false;
      setArmed(false);
      springTo(0);
    }
  }, [swipeOpen, springTo]);

  if (!workspace) return null;
  const { colors, fontSize } = theme;
  const title = workspace.title || workspace.name;
  const timestamp = workspace.lastPromptAt ?? workspace.createdAt;
  const status = resolveWorkspaceStatus(workspace, seen, t);
  const pointer = Platform.OS === "web";
  const inlineEditing = !touch && editing;
  const showAction = !touch && !inlineEditing && (archiving || hover || focus);
  const rowBackground = selected || hover ? rowFill(colors, selected) : "transparent";
  const revealWidth = translate.interpolate({
    inputRange: [-archiveSwipeWidth, 0],
    outputRange: [archiveSwipeWidth, 0],
    extrapolate: "clamp",
  });
  const press = () => {
    if (gesture.current.moved || gesture.current.offset !== 0) {
      gesture.current.moved = false;
      if (gesture.current.offset !== 0) settle(0, false);
      return;
    }
    open();
  };
  return (
    <ContextMenuArea
      disabled={touch || inlineEditing}
      onOpen={(point, viaKeyboard) => onContextMenu(workspace, point, viaKeyboard)}
      style={touch ? styles.swipeWrap : undefined}
      onPointerEnter={pointer ? () => setHover(true) : undefined}
      onPointerLeave={pointer ? () => setHover(false) : undefined}
    >
      <Animated.View
        style={[
          styles.row,
          touch && styles.touchRow,
          (contextTargeted || rowFocus) && { borderColor: colors.accent },
          { backgroundColor: rowBackground, transform: [{ translateX: translate }] },
        ]}
        {...(touch ? responder.panHandlers : {})}
      >
        {inlineEditing ? (
          <InlineRenameInput
            workspace={workspace}
            theme={theme}
            onCommit={onCommitRename}
            onCancel={onCancelRename}
          />
        ) : (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[title, status?.label].filter(Boolean).join(", ")}
              accessibilityState={{ selected }}
              onFocus={() => {
                if (isKeyboardFocusActive()) setRowFocus(true);
              }}
              onBlur={() => setRowFocus(false)}
              delayLongPress={380}
              onLongPress={
                touch
                  ? () => {
                      if (gesture.current.moved || gesture.current.offset !== 0) return;
                      onContextMenu(workspace, null);
                    }
                  : undefined
              }
              onPress={press}
              style={styles.main}
            >
              <Text
                numberOfLines={1}
                style={[styles.label, workspaceTitleStyle(theme, hover)]}
              >
                {title}
              </Text>
            </Pressable>
            <View style={styles.trailing}>
              <View style={[styles.trailingContent, { opacity: showAction ? 0 : 1 }]}>
                {status ? (
                  <TrailingStatus workspace={workspace} status={status} theme={theme} now={now} />
                ) : (
                  <Text style={{ fontSize: fontSize?.sm ?? 12, color: colors.foregroundMuted }}>
                    {elapsed(timestamp, now, t)}
                  </Text>
                )}
              </View>
              {!touch && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("archiveWorkspaceLabel", { title })}
                  disabled={archiving}
                  onPress={() => archive(workspace)}
                  onFocus={() => setFocus(true)}
                  onBlur={() => setFocus(false)}
                  style={[styles.button, { position: "absolute", opacity: showAction ? 1 : 0 }]}
                >
                  {archiving ? (
                    <ActivityIndicator size={14} color={colors.foregroundMuted} />
                  ) : (
                    <Icon name="Archive" size={16} color={colors.foregroundMuted} />
                  )}
                </Pressable>
              )}
            </View>
          </>
        )}
      </Animated.View>
      {touch && (
        <Animated.View style={[styles.actionRail, { width: revealWidth }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("archiveWorkspaceLabel", { title })}
            disabled={archiving}
            onPress={() => archive(workspace)}
            style={styles.swipeAction}
          >
            <View
              style={[
                styles.swipeBadge,
                { backgroundColor: colors.accent, transform: [{ scale: armed ? 1.08 : 1 }] },
              ]}
            >
              {archiving ? (
                <ActivityIndicator size={14} color={colors.accentForeground} />
              ) : (
                <Icon name="Archive" size={15} color={colors.accentForeground} />
              )}
            </View>
            <Text
              numberOfLines={1}
              style={{
                fontSize: Math.max(10, (fontSize?.sm ?? 12) - 1),
                lineHeight: (fontSize?.sm ?? 12) + 3,
                color: armed ? colors.accent : colors.foregroundMuted,
                fontWeight: "500",
              }}
            >
              {archiving ? t("archiving") : armed ? t("releaseToArchive") : t("archiveAction")}
            </Text>
          </Pressable>
        </Animated.View>
      )}
    </ContextMenuArea>
  );
}

function RenameModal({
  workspace,
  theme,
  onCancel,
  onSave,
}: {
  workspace: Workspace;
  theme: Theme;
  onCancel: () => void;
  onSave: (title: string | null) => void;
}) {
  const { t } = useTranslation(sidebarMessages);
  const [draft, setDraft] = useState(workspace.title ?? workspace.name);
  const { colors, fontSize } = theme;
  const base = fontSize?.base ?? 14;
  const sm = fontSize?.sm ?? 12;
  const submit = () => {
    const trimmed = draft.trim();
    const nextTitle = trimmed.length === 0 ? null : trimmed;
    if (nextTitle === workspace.title || (workspace.title === null && trimmed === workspace.name)) {
      onCancel();
      return;
    }
    onSave(nextTitle);
  };
  return (
    <Modal transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.pickerOverlay}>
        <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={onCancel} />
        <View style={[styles.picker, { height: "auto", backgroundColor: colors.surface1, borderColor: colors.border }]}>
          <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: base, fontWeight: "600" }}>
            {t("renameWorkspaceTitle")}
          </Text>
          <View
            style={[
              styles.row,
              {
                minHeight: 42,
                backgroundColor: colors.surface0,
                borderColor: colors.border,
              },
            ]}
          >
            <TextInput
              autoFocus
              selectTextOnFocus
              value={draft}
              onChangeText={setDraft}
              placeholder={workspace.name}
              placeholderTextColor={colors.foregroundMuted}
              onSubmitEditing={submit}
              style={[styles.label, styles.input, { color: colors.foreground, fontSize: base }]}
            />
          </View>
          <Text style={{ color: colors.foregroundMuted, fontSize: sm }}>{t("renameWorkspaceHint")}</Text>
          <View style={[styles.header, { justifyContent: "flex-end", gap: 8 }]}>
            <Pressable
              accessibilityRole="button"
              style={[styles.row, { minHeight: 44, paddingHorizontal: 14 }]}
              onPress={onCancel}
            >
              <Text style={{ color: colors.foreground, fontSize: base }}>{t("cancel")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              style={[
                styles.row,
                { minHeight: 44, paddingHorizontal: 16, backgroundColor: colors.accent },
              ]}
              onPress={submit}
            >
              <Text style={{ color: colors.accentForeground, fontSize: base, fontWeight: "600" }}>{t("save")}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function ProjectPicker({
  choices,
  theme,
  create,
  close,
}: {
  choices: Choice[];
  theme: Theme;
  create: (choice: Choice) => void;
  close: () => void;
}) {
  const { t } = useTranslation(sidebarMessages);
  const [search, setSearch] = useState("");
  const [index, setIndex] = useState(0);
  const list = useRef<React.ElementRef<typeof ScrollView>>(null);
  const query = search.trim().toLowerCase();
  const filtered = choices.filter((c) => (c.name + " " + c.detail).toLowerCase().includes(query));
  const { colors, fontSize } = theme;
  const normal = { color: colors.foreground, fontSize: fontSize?.base ?? 14 };
  const muted = { color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 };
  const rowHeight = normal.fontSize + muted.fontSize + 16;
  const listHeight = useRef(0);
  useEffect(() => captureActiveElement(), []);
  return (
    <Modal transparent onRequestClose={close}>
      <View style={styles.pickerOverlay}>
        <Pressable style={StyleSheet.absoluteFill} accessible={false} onPress={close} />
        <View style={[styles.picker, { backgroundColor: colors.surface1, borderColor: colors.border }]}>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={[styles.label, normal, { fontWeight: "600" }]}>
              {t("chooseProject")}
            </Text>
            <Tool icon="X" label={t("close")} colors={colors} onPress={close} />
          </View>
          <View
            style={[styles.row, { backgroundColor: colors.surface1, borderWidth: 1, borderColor: colors.border }]}
          >
            <Icon name="Search" size={16} color={colors.foregroundMuted} />
            <TextInput
              autoFocus
              placeholder={t("chooseProjectPlaceholder")}
              placeholderTextColor={colors.foregroundMuted}
              style={[styles.label, normal, styles.input]}
              value={search}
              onChangeText={(value) => {
                setSearch(value);
                setIndex(0);
                list.current?.scrollTo({ y: 0, animated: false });
              }}
              onKeyPress={(event) => {
                const key = event.nativeEvent.key;
                if (key === "Escape") close();
                if (!filtered.length || (key !== "ArrowDown" && key !== "ArrowUp")) return;
                event.preventDefault();
                const next = (index + (key === "ArrowDown" ? 1 : -1) + filtered.length) % filtered.length;
                setIndex(next);
                const visibleRows = Math.floor(listHeight.current / rowHeight);
                const firstRow = Math.max(0, next - Math.floor(visibleRows / 2));
                list.current?.scrollTo({ y: firstRow * rowHeight, animated: false });
              }}
              onSubmitEditing={() => {
                if (filtered[index]) create(filtered[index]);
              }}
            />
          </View>
          <ScrollView
            ref={list}
            keyboardShouldPersistTaps="handled"
            style={{ flex: 1, minHeight: 0 }}
            onLayout={(event) => {
              listHeight.current = event.nativeEvent.layout.height;
            }}
          >
            {filtered.map((choice, i) => (
              <Pressable
                key={choice.project?.key ?? choice.hostId}
                onHoverIn={() => setIndex(i)}
                style={[
                  styles.row,
                  { height: rowHeight, backgroundColor: index === i ? rowFill(colors, true) : "transparent" },
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected: index === i }}
                onPress={() => create(choice)}
              >
                {choice.project ? (
                  <ProjectIcon project={choice.project} />
                ) : (
                  <Icon name="SquareDashed" size={16} color={colors.foregroundMuted} />
                )}
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={normal}>
                    {choice.name}
                  </Text>
                  <Text numberOfLines={1} ellipsizeMode="middle" style={muted}>
                    {choice.detail}
                  </Text>
                </View>
                {index === i && <Icon name="CornerDownLeft" size={14} color={colors.foregroundMuted} />}
              </Pressable>
            ))}
            {!filtered.length && <Text style={muted}>{t("noMatchingProjects")}</Text>}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function AndroidArchiveList({
  availableHeight,
  rows,
  theme,
  reducedMotion,
}: {
  availableHeight: number;
  rows: React.ReactElement[];
  theme: Theme;
  reducedMotion: React.RefObject<boolean>;
}) {
  const { t } = useTranslation(sidebarMessages);
  const list = useRef<React.ElementRef<typeof ScrollView>>(null);
  const offset = useRef(new Animated.Value(0)).current;
  const [previewHeight, setPreviewHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(32);
  const [open, setOpen] = useState(false);
  const preview = Math.min(previewHeight, Math.max(0, availableHeight * 0.45 - footerHeight));
  const full = Math.min(contentHeight, Math.max(0, availableHeight * 0.65 - footerHeight));
  const travel = Math.max(0, full - preview);
  const height = travel > 0
    ? offset.interpolate({ inputRange: [0, travel], outputRange: [preview, full], extrapolate: "clamp" })
    : preview;
  const color = theme.colors.foregroundMuted;

  return (
    <View>
      <Animated.View style={{ height, overflow: "hidden" }}>
        {/* Anchor the native viewport so resizing the clip never moves the touch target. */}
        <View style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: full }}>
          <ScrollView
            ref={list}
            contentContainerStyle={{ paddingTop: travel }}
            scrollEventThrottle={16}
            keyboardShouldPersistTaps="handled"
            overScrollMode="never"
            onScroll={({ nativeEvent }) => {
              const y = nativeEvent.contentOffset.y;
              offset.setValue(y);
              if (open !== (y > 0)) setOpen(y > 0);
            }}
          >
            <View onLayout={event => setContentHeight(event.nativeEvent.layout.height)}>
              <View onLayout={event => setPreviewHeight(event.nativeEvent.layout.height)}>
                {rows.slice(0, archivePreviewCount)}
              </View>
              {rows.slice(archivePreviewCount)}
            </View>
          </ScrollView>
        </View>
      </Animated.View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={styles.header}
        onLayout={event => setFooterHeight(event.nativeEvent.layout.height)}
        onPress={() => list.current?.scrollTo({ y: open ? 0 : travel, animated: !reducedMotion.current })}
      >
        <Icon name={open ? "ChevronUp" : "ChevronDown"} size={16} color={color} />
        <Text style={{ color, fontSize: theme.fontSize?.sm ?? 12 }}>{open ? t("showLess") : t("showMore")}</Text>
      </Pressable>
    </View>
  );
}

export function Sidebar({
  active,
  navigation,
  dismiss,
  theme,
  layout,
  openArchivePreview,
}: PluginSidebarViewProps & {
  openArchivePreview?: (item: ArchivedWorkspaceItem) => void;
}) {
  const { t } = useTranslation(sidebarMessages);
  const colors = theme.colors;
  const hosts = useHosts().filter((host) => host.status === "online");
  const onlineHostIdsKey = hosts
    .map((host) => host.serverId)
    .sort()
    .join("\0");
  const onlineHostIds = useMemo(
    () => (onlineHostIdsKey ? onlineHostIdsKey.split("\0") : []),
    [onlineHostIdsKey],
  );
  const current = useWorkspace(active.workspace ?? "");
  const [search, setSearch] = useState("");
  const [picker, setPicker] = useState(false);

  const [folded, setFolded] = useState(new Set<string>());
  const listHistory = useRpc(historyRpc);
  const history = useQuery({
    queryKey: ["paseo-project-sidebar", "history"],
    queryFn: () => listHistory({}),
    refetchInterval: 30000,
  });
  const projectActivity = useQuery({
    queryKey: ["paseo-project-sidebar", "project-activity", ...onlineHostIds],
    queryFn: () => fetchAllHostsProjectActivity(onlineHostIds, getPaseoClient),
    enabled: onlineHostIds.length > 0,
    staleTime: 30000,
  });
  const [showAllArchives, setShowAllArchives] = useState(false);
  const toast = useToast();
  const [searching, setSearching] = useState(false);
  const [hoveredProject, setHoveredProject] = useState<string | null>(null);
  const touch = layout.compact || layout.platform !== "web";
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const [seenAt, setSeenAt] = useState<Record<string, WorkspaceSeenState>>(() =>
    active.workspace ? { [active.workspace.key]: { kind: "seen", at: Date.now() } } : {},
  );
  const markSeen = useCallback((key: string) => {
    setSeenAt((old) => ({ ...old, [key]: { kind: "seen", at: Date.now() } }));
  }, []);
  const toggleWorkspaceRead = useCallback((workspace: Workspace, markRead: boolean) => {
    const key = workspace.ref.key;
    if (markRead) {
      const enteredAt = workspace.statusEnteredAt ? Date.parse(workspace.statusEnteredAt) : NaN;
      const at = Number.isNaN(enteredAt) ? Date.now() : Math.max(Date.now(), enteredAt);
      setSeenAt((old) => ({ ...old, [key]: { kind: "read", at } }));
    } else {
      setSeenAt((old) => ({ ...old, [key]: { kind: "unread" } }));
    }
  }, []);
  useEffect(() => {
    if (active.workspace?.key) markSeen(active.workspace.key);
  }, [active.workspace?.key, markSeen]);
  const [created, setCreated] = useState<{ hostId: string; id: string } | null>(null);
  const [confirmation, setConfirmation] = useState<{ workspace: ArchiveTarget; directory: string } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const activeArchivePreviewKey = useActiveArchivePreviewKey();
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<Workspace | null>(null);
  const cancelConfirmRef = useRef<unknown>(null);

  useEffect(() => {
    if (!confirmation) return;
    const restoreFocus = captureActiveElement();
    const stopEscape = watchEscapeKey(() => setConfirmation(null));
    const timer = setTimeout(() => focusViewElement(cancelConfirmRef.current), 0);
    return () => {
      clearTimeout(timer);
      stopEscape?.();
      restoreFocus();
    };
  }, [confirmation]);
  const [archiving, setArchiving] = useState<string | null>(null);
  const [swiped, setSwiped] = useState<string | null>(null);
  const pending = useRef(false);
  const selected = useRef(active.workspace?.key);
  selected.current = active.workspace?.key;
  const query = search.trim().toLowerCase();
  const noProjectLabel = t("noProject");
  const groups = useWorkspaces({
    orderBy: byPrompt,
    where: (w) => !w.background && !w.archivingAt &&
      [w.name, w.title, w.projectDisplayName ?? noProjectLabel].join(" ").toLowerCase().includes(query),
    groupBy: (w) => ({
      key: w.project?.key ?? "none:" + w.hostId,
      title: w.projectDisplayName ?? noProjectLabel,
    }),
  });
  const idleGroups = useWorkspaces({
    orderBy: byPrompt,
    where: (w) =>
      !w.background &&
      !w.archivingAt &&
      !["running", "waiting", "needs_input"].includes(w.indicator),
    groupBy: (w) => ({
      key: w.project?.key ?? "none:" + w.hostId,
      title: w.projectDisplayName ?? noProjectLabel,
    }),
  });
  const idleRefsByGroup = useMemo(() => {
    const map = new Map<string, WorkspaceRef[]>();
    for (const group of idleGroups) {
      map.set(group.key, [...group.items]);
    }
    return map;
  }, [idleGroups]);
  const activeProjectGroups = useWorkspaces({
    orderBy: compareWorkspaceActivity,
    where: (w) => !w.background && !w.archivingAt && Boolean(w.projectId),
    groupBy: (w) => ({
      key: projectActivityKey(w.hostId, w.projectId),
      title: w.lastPromptAt ?? w.createdAt ?? "",
    }),
  });
  const activeProjectActivity = useMemo(
    () => collectGroupedProjectActivity(activeProjectGroups),
    [activeProjectGroups],
  );
  const mergedProjectActivity = useMemo(
    () => mergeProjectActivity(activeProjectActivity, projectActivity.data),
    [activeProjectActivity, projectActivity.data],
  );
  const projects = useProjects({
    orderBy: "displayName",
    groupBy: (p) => ({ key: p.ref.key, title: p.displayName + "\n" + p.rootPath }),
  });
  const projectChoices: Choice[] = projects.map((group) => {
    const project = group.items[0];
    const [name, path] = group.title!.split("\n");
    const host = hosts.find((h) => h.serverId === project.hostId);
    return {
      project,
      hostId: project.hostId,
      name,
      detail: (host?.label ?? project.hostId) + " · " + path,
      rootPath: path,
    };
  });
  const choices: Choice[] = [
    ...sortProjectChoices(projectChoices, mergedProjectActivity),
    ...hosts.map((host) => ({ name: noProjectLabel, detail: host.label, hostId: host.serverId })),
  ];

  const folders = groups.map((group) => ({ ...group, closed: !query && folded.has(group.key) }));
  const order = folders.flatMap((group) => (group.closed ? [] : group.items));
  const scope = useActionScope("sidebar", { active: !contextMenu && !renaming });

  useEffect(() => {
    if (!created) return;
    const target = groups.flatMap((group) => group.items).find((w) => w.id === created.id && w.hostId === created.hostId);
    if (target) {
      setCreated(null);
      navigation.openWorkspace(target);
    }
  }, [created, groups, navigation]);

  function pick(show: boolean) {
    setSearch("");
    setShowAllArchives(false);
    setPicker(show);
    setSearching(false);
    if (show && onlineHostIds.length > 0) void projectActivity.refetch();
  }

  async function run(operation: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    try {
      await operation();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      pending.current = false;
    }
  }

  function create(choice?: Choice) {
    if (!choice) return pick(true);
    pick(false);
    if (choice.project) return navigation.openProject(choice.project);
    if (openNoProjectNewWorkspace(choice.hostId)) {
      dismiss();
      return;
    }
    void run(async () => {
      const api = getPaseoClient(choice.hostId);
      // managed_directory was added after the minimum supported SDK.
      const source = { kind: "managed_directory" } as const;
      try {
        const workspace = await api.workspaces.create({
          source: source as unknown as Parameters<typeof api.workspaces.create>[0]["source"],
        });
        setCreated({ hostId: choice.hostId, id: workspace.id });
      } catch (error) {
        if (
          error instanceof Error &&
          /projectless workspaces|Invalid discriminator value.*directory/i.test(error.message)
        ) {
          throw new Error(t("noProjectUpgradeError"));
        }
        throw error;
      }
    });
  }

  function archive(workspace: ArchiveTarget, directory: string | null = null) {
    if (picker || (confirmation && directory === null) || workspace.archivingAt || workspace.background) return;
    void run(async () => {
      setConfirmation(null);
      setArchiving(workspace.ref.key);
      try {
        const client = getPaseoClient(workspace.hostId);
        const result = await archiveWorkspace(client, workspace, directory, t);
        if (result.confirmationRequired) {
          setConfirmation({ workspace, directory: result.directory });
          return;
        }
        void history.refetch();
        if (onlineHostIds.length > 0) void projectActivity.refetch();
        if (selected.current === workspace.ref.key) {
          const position = order.findIndex((w) => w.key === workspace.ref.key);
          const next = order[position + 1] ?? order[position - 1];
          if (next) navigation.openWorkspace(next);
        }
      } finally {
        setArchiving(null);
      }
    });
  }

  function archiveIdleWorkspaces(refs: readonly WorkspaceRef[]) {
    if (picker || confirmation || !refs.length) return;
    void run(async () => {
      const archivedKeys = new Set<string>();
      try {
        for (const ref of refs) {
          const client = getPaseoClient(ref.hostId);
          const snapshot = await client.workspaces.ref(ref.id).refresh();
          if (!snapshot || snapshot.archivingAt || snapshot.background) continue;
          const target: ArchiveTarget = {
            ref,
            hostId: ref.hostId,
            id: ref.id,
            name: snapshot.name,
            title: snapshot.title ?? null,
            lastPromptAt: snapshot.lastUserMessageAt
              ? new Date(snapshot.lastUserMessageAt).toISOString()
              : null,
            archivingAt: snapshot.archivingAt ?? null,
            background: Boolean(snapshot.background),
          };
          setArchiving(ref.key);
          const result = await archiveWorkspace(client, target, null, t);
          if (result.confirmationRequired) {
            setConfirmation({ workspace: target, directory: result.directory });
            return;
          }
          archivedKeys.add(ref.key);
          if (selected.current === ref.key) {
            const position = order.findIndex((w) => w.key === ref.key);
            const next =
              order.slice(position + 1).find((w) => !archivedKeys.has(w.key)) ??
              [...order.slice(0, Math.max(0, position))].reverse().find((w) => !archivedKeys.has(w.key));
            if (next) navigation.openWorkspace(next);
          }
        }
      } finally {
        setArchiving(null);
        if (archivedKeys.size > 0) {
          void history.refetch();
          if (onlineHostIds.length > 0) void projectActivity.refetch();
          toast.show(t("archivedCount", { count: archivedKeys.size }));
        }
      }
    });
  }

  function commitRename(workspace: Workspace, title: string | null) {
    setRenaming(null);
    void run(async () => {
      await getPaseoClient(workspace.hostId).workspaces.ref(workspace.id).setTitle(title);
    });
  }

  function copyValue(value: string, label: string) {
    void copyText(value)
      .then(() => {
        toast.show(t("copiedValue", { label }));
      })
      .catch((error) => {
        toast.error(error instanceof Error ? error.message : t("copyFailed"));
      });
  }

  const activeKeys = new Set(groups.flatMap(group => group.items.map(item => item.key)));
  const archives = (history.data ?? []).filter(item =>
    !activeKeys.has(JSON.stringify([item.hostId, item.id])) &&
    (item.title + " " + (item.project ?? noProjectLabel)).toLowerCase().includes(query),
  );
  const canPreviewArchive = canPreviewArchivedConversation() && Boolean(openArchivePreview);
  const openArchivedWorkspace = useCallback(
    (item: Pick<ArchivedWorkspaceItem, "hostId" | "id">) => {
      const key = JSON.stringify([item.hostId, item.id]);
      navigation.openWorkspace({ kind: "workspace", key, hostId: item.hostId, id: item.id });
    },
    [navigation],
  );
  const previewArchive = useCallback(
    (item: ArchivedWorkspaceItem) => {
      if (canPreviewArchive && openArchivePreview) {
        openArchivePreview(item);
        if (layout.compact) dismiss();
      } else {
        openArchivedWorkspace(item);
      }
    },
    [canPreviewArchive, dismiss, layout.compact, openArchivePreview, openArchivedWorkspace],
  );

  function moveWorkspace(delta: -1 | 1) {
    if (picker || confirmation || contextMenu || renaming) return;
    if (activeArchivePreviewKey && archives.length > 0) {
      const position = archives.findIndex(
        (item) => JSON.stringify([item.hostId, item.id]) === activeArchivePreviewKey,
      );
      const start = position < 0 && delta === -1 ? 0 : position;
      const target = archives[(start + delta + archives.length) % archives.length];
      if (JSON.stringify([target.hostId, target.id]) !== activeArchivePreviewKey) {
        previewArchive(target);
      }
      return;
    }
    if (!order.length) return;
    const position = order.findIndex((item) => item.key === active.workspace?.key);
    const start = position < 0 && delta === -1 ? 0 : position;
    const target = order[(start + delta + order.length) % order.length];
    if (target.key !== active.workspace?.key) navigation.openWorkspace(target);
  }

  useActionHandler("previous", () => moveWorkspace(-1), { scope });
  useActionHandler("next", () => moveWorkspace(1), { scope });
  useActionHandler("pick", () => pick(true), { scope });
  useActionHandler(
    "local",
    () => {
      if (current?.project) create(choices.find((c) => c.project?.key === current.project?.key));
      else pick(true);
    },
    { scope },
  );
  useActionHandler(
    "standalone",
    () => {
      const hostId = current?.hostId ?? (hosts.length === 1 ? hosts[0].serverId : null);
      create(choices.find((c) => !c.project && c.hostId === hostId));
    },
    { scope },
  );
  useActionHandler(
    "archive",
    () => {
      if (current) archive(current);
    },
    { scope },
  );

  function fold(key: string) {
    setFolded((old) => {
      const next = new Set(old);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  function toggleOtherProjectsFold(key: string, foldOthers: boolean) {
    setFolded((old) => {
      const next = new Set(old);
      if (foldOthers) {
        next.delete(key);
        for (const folder of folders) {
          if (folder.key !== key) next.add(folder.key);
        }
      } else {
        for (const folder of folders) {
          next.delete(folder.key);
        }
      }
      return next;
    });
  }
  function row(ref: WorkspaceRef) {
    return (
      <WorkspaceRow
        key={ref.key}
        item={ref}
        selected={ref.key === active.workspace?.key}
        contextTargeted={contextMenu?.target.kind === "workspace" && contextMenu.target.key === ref.key}
        editing={renaming?.ref.key === ref.key}
        theme={theme}
        now={now}
        seen={seenAt[ref.key] ?? null}
        touch={touch}
        swipeOpen={swiped === ref.key}
        onSwipeOpen={(open) => setSwiped((old) => (open ? ref.key : old === ref.key ? null : old))}
        onContextMenu={(workspace, anchor, viaKeyboard) => {
          setSwiped(null);
          const projectKey = workspace.project?.key ?? "none:" + workspace.hostId;
          const projectChoice = choices.find((c) => (c.project?.key ?? "none:" + c.hostId) === projectKey);
          setContextMenu({
            target: { kind: "workspace", key: ref.key, workspace, projectChoice },
            anchor,
            viaKeyboard,
          });
        }}
        onCommitRename={commitRename}
        onCancelRename={() => setRenaming(null)}
        open={() => {
          setSwiped(null);
          markSeen(ref.key);
          navigation.openWorkspace(ref);
          pick(false);
        }}
        archive={archive}
        archiving={archiving === ref.key}
      />
    );
  }
  const muted = {
    color: colors.foregroundMuted,
    fontSize: theme.fontSize?.sm ?? 12,
    lineHeight: (theme.fontSize?.sm ?? 12) + 4,
  };
  const normal = { color: colors.foreground, fontSize: theme.fontSize?.base ?? 14 };
  const [hoveredArchive, setHoveredArchive] = useState<string | null>(null);
  const expanded = !!query || !folded.has("archive");
  const hasMore = archives.length > archivePreviewCount;
  const showingAll = hasMore && showAllArchives;
  const [sidebarHeight, setSidebarHeight] = useState(0);
  const androidScroll = Platform.OS === "android" && hasMore;
  const visibleArchives = showingAll || androidScroll ? archives : archives.slice(0, archivePreviewCount);
  const archiveRows = visibleArchives.map(item => {
    const { hostId, id } = item;
    const key = JSON.stringify([hostId, id]);
    const hover = hoveredArchive === key;
    const selected = active.workspace?.key === key || activeArchivePreviewKey === key;
    const targeted = contextMenu?.target.kind === "archive" && contextMenu.target.key === key;
    const focused = focusedKey === "archive:" + key;
    const openArchiveMenu = (anchor: ContextMenuPoint | null, viaKeyboard?: boolean) => {
      setContextMenu({
        target: {
          kind: "archive",
          key,
          hostId,
          id,
          title: item.title,
          project: item.project,
          branch: item.branch ?? null,
          archivedAt: item.archivedAt,
        },
        anchor,
        viaKeyboard,
      });
    };
    return (
      <ContextMenuArea
        key={key}
        disabled={touch}
        onOpen={(point, viaKeyboard) => openArchiveMenu(point, viaKeyboard)}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            canPreviewArchive
              ? t("previewArchivedWorkspace", { title: item.title })
              : t("viewArchivedWorkspace", { title: item.title })
          }
          accessibilityState={{ selected }}
          delayLongPress={380}
          onLongPress={touch ? () => openArchiveMenu(null) : undefined}
          onHoverIn={() => setHoveredArchive(key)}
          onHoverOut={() => setHoveredArchive(null)}
          onFocus={() => {
            if (isKeyboardFocusActive()) setFocusedKey("archive:" + key);
          }}
          onBlur={() => setFocusedKey((prev) => (prev === "archive:" + key ? null : prev))}
          onPress={() => previewArchive(item)}
          style={[
            styles.row,
            (targeted || focused) && { borderColor: colors.accent },
            { backgroundColor: selected || hover || focused ? rowFill(colors, selected) : "transparent" },
          ]}
        >
          <Icon name="Archive" size={15} color={colors.foregroundMuted} />
          <View style={styles.label}>
            <Text numberOfLines={1} style={workspaceTitleStyle(theme, hover, true)}>{item.title}</Text>
            <Text numberOfLines={1} style={muted}>{item.project ?? noProjectLabel}</Text>
          </View>
          <Text style={muted}>{elapsed(item.archivedAt, now, t)}</Text>
        </Pressable>
      </ContextMenuArea>
    );
  });
  const contextMenuEntries = contextMenu
    ? buildContextMenuEntries(
        contextMenu.target,
        {
          isWorkspaceUnread: (workspace) =>
            resolveWorkspaceStatus(workspace, seenAt[workspace.ref.key] ?? null, t) !== null,
          renameWorkspace: (workspace) => setRenaming(workspace),
          toggleWorkspaceRead,
          copyValue,
          createWorkspace: create,
          archiveWorkspace: (workspace) => archive(workspace),
          toggleProjectFold: fold,
          toggleOtherProjectsFold,
          archiveIdleWorkspaces,
          canPreviewArchived: canPreviewArchive,
          previewArchivedWorkspace: previewArchive,
          openArchivedWorkspace,
        },
        t,
      )
    : [];
  const archiveArea = useRef<View>(null);
  const archiveViewport = useRef<View>(null);
  const previousHeight = useRef<number | undefined>(undefined);
  const wheel = useRef({ previewHeight: 0, startHeight: 0, pendingDelta: 0 });
  const scrollY = useRef(0);
  const reducedMotion = useRef(true);
  const swipeStart = useRef<{ pageX: number; pageY: number } | null>(null);
  useEffect(() => {
    if (Platform.OS === "web") return;
    const update = (enabled: boolean) => { reducedMotion.current = enabled; };
    void AccessibilityInfo.isReduceMotionEnabled().then(update);
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", update);
    return () => subscription.remove();
  }, []);
  const toggleArchiveSize = useCallback(() => {
    if (!archiveArea.current) return;
    previousHeight.current = measureArchiveHeight(archiveArea.current);
    if (Platform.OS !== "web" && !reducedMotion.current) {
      LayoutAnimation.configureNext({ duration: 200, update: { type: "easeInEaseOut" } });
    }
    setShowAllArchives(!showingAll);
  }, [showingAll]);
  useLayoutEffect(() => {
    const from = previousHeight.current;
    previousHeight.current = undefined;
    if (!expanded || !hasMore) {
      scrollY.current = 0;
      wheel.current.pendingDelta = 0;
      return;
    }
    const area = archiveArea.current;
    const viewport = archiveViewport.current;
    if (!area || !viewport) return;
    if (!showingAll) wheel.current.previewHeight = measureArchiveHeight(area) ?? 0;
    const stopAnimation = from === undefined ? undefined : animateArchiveResize(area, viewport, from);
    const stopWheel = watchArchiveWheel(area, viewport, {
      state: wheel.current,
      showingAll,
      atTop: () => scrollY.current <= 0,
      setExpanded: setShowAllArchives,
      stopAnimation,
    });
    return () => {
      stopAnimation?.();
      stopWheel?.();
    };
  }, [expanded, hasMore, showingAll, archives.length]);
  return (
    <View
      style={styles.container}
      onLayout={Platform.OS === "android" ? event => setSidebarHeight(event.nativeEvent.layout.height) : undefined}
    >
      {confirmation && (
        <Modal transparent onRequestClose={() => setConfirmation(null)}>
          <View style={styles.pickerOverlay}>
            <View style={[styles.picker, { height: "auto", backgroundColor: colors.surface1, borderColor: colors.border }]}>
              <Text accessibilityRole="header" style={[normal, { fontWeight: "600" }]}>
                {t("confirmArchiveTitle", { title: confirmation.workspace.title || confirmation.workspace.name })}
              </Text>
              <Text style={normal}>{t("confirmArchiveBody")}</Text>
              <Text style={muted} selectable>{confirmation.directory}</Text>
              <View style={[styles.header, { justifyContent: "flex-end" }]}>
                <Pressable
                  ref={(node) => {
                    cancelConfirmRef.current = node;
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t("confirmArchiveCancel")}
                  onFocus={() => {
                    if (isKeyboardFocusActive()) setFocusedKey("confirm-cancel");
                  }}
                  onBlur={() => setFocusedKey((prev) => (prev === "confirm-cancel" ? null : prev))}
                  style={[
                    styles.row,
                    focusedKey === "confirm-cancel" && { borderColor: colors.accent },
                  ]}
                  onPress={() => setConfirmation(null)}
                >
                  <Text style={normal}>{t("cancel")}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("confirmArchiveOk")}
                  onFocus={() => {
                    if (isKeyboardFocusActive()) setFocusedKey("confirm-ok");
                  }}
                  onBlur={() => setFocusedKey((prev) => (prev === "confirm-ok" ? null : prev))}
                  style={[
                    styles.row,
                    focusedKey === "confirm-ok" && { borderColor: colors.accent },
                  ]}
                  onPress={() => archive(confirmation.workspace, confirmation.directory)}
                >
                  <Text style={[normal, { color: colors.statusDanger }]}>{t("confirmArchiveOk")}</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
      )}
      {picker && (
        <ProjectPicker choices={choices} theme={theme} create={create} close={() => setPicker(false)} />
      )}
      {contextMenu && (
        <ContextMenu
          state={contextMenu}
          entries={contextMenuEntries}
          theme={theme}
          touch={touch}
          onClose={() => setContextMenu(null)}
        />
      )}
      {touch && renaming && (
        <RenameModal
          workspace={renaming}
          theme={theme}
          onCancel={() => setRenaming(null)}
          onSave={(title) => commitRename(renaming, title)}
        />
      )}
      <View style={styles.header}>
        {searching ? (
          <>
            <Icon name="Search" size={14} color={colors.foregroundMuted} />
            <TextInput
              value={search}
              autoFocus
              placeholder={t("searchWorkspacesPlaceholder")}
              placeholderTextColor={colors.foregroundMuted}
              style={[styles.label, normal, styles.input]}
              onChangeText={(value) => {
                setSearch(value);
                setShowAllArchives(false);
              }}
              onKeyPress={(event) => {
                const key = event.nativeEvent.key;
                if (key === "Escape") pick(false);
              }}
              onSubmitEditing={() => {
                if (order[0]) {
                  navigation.openWorkspace(order[0]);
                  pick(false);
                }
              }}
            />
            <Tool icon="X" label={t("cancel")} colors={colors} onPress={() => pick(false)} />
          </>
        ) : (
          <>
            <Text style={[styles.label, muted]}>{t("workspaces")}</Text>
            <Tool icon="ListFilter" label={t("searchWorkspaces")} colors={colors} onPress={() => setSearching(true)} />
            <Tool icon="SquarePen" label={t("shortcutPick")} colors={colors} onPress={() => pick(true)} />
          </>
        )}
      </View>
      <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
        {folders.map((folder) => {
          const { closed } = folder;
          const hostId = folder.items[0].hostId;
          const host = hosts.find((h) => h.serverId === hostId);
          const choice = choices.find((c) => (c.project?.key ?? "none:" + c.hostId) === folder.key);
          const hover = hoveredProject === folder.key;
          const projectTargeted =
            contextMenu?.target.kind === "project" && contextMenu.target.key === folder.key;
          const noProject = folder.key.startsWith("none:") || !choice?.project;
          const visibleKeys = new Set(folder.items.map((item) => item.key));
          const idleRefs = (idleRefsByGroup.get(folder.key) ?? []).filter((ref) =>
            visibleKeys.has(ref.key),
          );
          const anyOtherUnfolded = folders.some((other) => other.key !== folder.key && !other.closed);
          const openProjectMenu = (anchor: ContextMenuPoint | null, viaKeyboard?: boolean) => {
            setContextMenu({
              target: {
                kind: "project",
                key: folder.key,
                title: folder.title ?? noProjectLabel,
                rootPath: noProject ? null : (choice?.rootPath ?? null),
                noProject,
                choice,
                idleRefs,
                closed,
                anyOtherUnfolded,
              },
              anchor,
              viaKeyboard,
            });
          };
          const projectFocused = focusedKey === "project:" + folder.key;
          return (
            <View key={folder.key} style={styles.group}>
              <ContextMenuArea
                disabled={touch}
                onOpen={(point, viaKeyboard) => openProjectMenu(point, viaKeyboard)}
                style={[
                  styles.project,
                  (hover || projectFocused) && { backgroundColor: rowFill(colors, false) },
                  (projectTargeted || projectFocused) && { borderColor: colors.accent },
                ]}
                onPointerEnter={() => setHoveredProject(folder.key)}
                onPointerLeave={() => setHoveredProject(null)}
              >
                <Pressable
                  onPress={() => fold(folder.key)}
                  delayLongPress={380}
                  onLongPress={touch ? () => openProjectMenu(null) : undefined}
                  onFocus={() => {
                    if (isKeyboardFocusActive()) setFocusedKey("project:" + folder.key);
                  }}
                  onBlur={() => setFocusedKey((prev) => (prev === "project:" + folder.key ? null : prev))}
                  style={styles.main}
                  accessibilityRole="button"
                  accessibilityLabel={folder.title ?? ""}
                  accessibilityState={{ expanded: !closed }}
                >
                  {choice?.project ? (
                    <ProjectIcon project={choice.project} />
                  ) : (
                    <Icon name="SquareDashed" size={16} color={colors.foregroundMuted} />
                  )}
                  <Text
                    style={[styles.label, muted, { fontSize: muted.fontSize + 1, fontWeight: "500" }]}
                    numberOfLines={1}
                  >
                    {folder.title}
                  </Text>
                  {hosts.length > 1 && (
                    <Text numberOfLines={1} style={[muted, { maxWidth: "38%" }]}>
                      {host?.label}
                    </Text>
                  )}
                  {(hover || closed || touch) && (
                    <Icon
                      name={closed ? "ChevronRight" : "ChevronDown"}
                      size={14}
                      color={colors.foregroundMuted}
                    />
                  )}
                </Pressable>
                <Tool
                  icon="Plus"
                  label={t("newInProject", { title: folder.title ?? noProjectLabel })}
                  colors={colors}
                  onPress={() => create(choice)}
                />
              </ContextMenuArea>
              {!closed && folder.items.map(row)}
            </View>
          );
        })}
        {!folders.length && (
          <Text style={[muted, { padding: 8 }]}>
            {query ? t("noMatchingActiveWorkspaces") : t("noActiveWorkspaces")}
          </Text>
        )}
      </ScrollView>
      <Pressable
        onPress={() => {
          setShowAllArchives(false);
          fold("archive");
          if (!expanded) void history.refetch();
        }}
        onFocus={() => {
          if (isKeyboardFocusActive()) setFocusedKey("archive-header");
        }}
        onBlur={() => setFocusedKey((prev) => (prev === "archive-header" ? null : prev))}
        style={[
          styles.header,
          styles.focusableHeader,
          focusedKey === "archive-header" && { borderColor: colors.accent, backgroundColor: rowFill(colors, false) },
        ]}
        accessibilityRole="button"
        accessibilityLabel={t("archivedSummary", { count: archives.length })}
        accessibilityState={{ expanded }}
      >
        <Text style={[styles.label, muted]}>{t("archived")}</Text>
        <Text style={muted}>{archives.length}</Text>
        <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={14} color={colors.foregroundMuted} />
      </Pressable>
      {expanded && history.isError && (
        <Pressable onPress={() => void history.refetch()} accessibilityRole="button" style={styles.row}>
          <Text style={muted}>{t("archivedLoadError")}</Text>
        </Pressable>
      )}
      {expanded && androidScroll && (
        <AndroidArchiveList
          key={query}
          availableHeight={sidebarHeight}
          rows={archiveRows}
          theme={theme}
          reducedMotion={reducedMotion}
        />
      )}
      {expanded && !androidScroll && (
        <View
          ref={archiveArea}
          style={{ maxHeight: showingAll ? "65%" : "45%", flexShrink: 1 }}
          onTouchStart={({ nativeEvent: { touches, pageX, pageY } }) => {
            swipeStart.current = hasMore && touches.length === 1 ? { pageX, pageY } : null;
          }}
          onTouchMove={({ nativeEvent: { pageX, pageY } }) => {
            const start = swipeStart.current;
            if (!start || !hasMore) return;
            const distance = showingAll ? pageY - start.pageY : start.pageY - pageY;
            if ((showingAll && scrollY.current > 0) || distance < 0) {
              swipeStart.current = { pageX, pageY };
              return;
            }
            if (distance > (showingAll ? 24 : 10) && distance > Math.abs(pageX - start.pageX)) {
              swipeStart.current = null;
              toggleArchiveSize();
            }
          }}
        >
          <View style={{ flexGrow: 1, flexShrink: 1, overflow: "hidden" }}>
            <View ref={archiveViewport} style={{ flexShrink: 1 }}>
              <ScrollView
                style={{ flexGrow: 1, flexShrink: 1, minHeight: 0 }}
                scrollEventThrottle={16}
                onScroll={({ nativeEvent }) => { scrollY.current = nativeEvent.contentOffset.y; }}
                keyboardShouldPersistTaps="handled"
              >
                {archiveRows}
              </ScrollView>
            </View>
          </View>
          {hasMore && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={showingAll ? t("collapseArchivedList") : t("expandArchivedList")}
              accessibilityState={{ expanded: showingAll }}
              onFocus={() => {
                if (isKeyboardFocusActive()) setFocusedKey("archive-more");
              }}
              onBlur={() => setFocusedKey((prev) => (prev === "archive-more" ? null : prev))}
              style={[
                styles.header,
                styles.focusableHeader,
                focusedKey === "archive-more" && { borderColor: colors.accent, backgroundColor: rowFill(colors, false) },
              ]}
              onPress={toggleArchiveSize}
            >
              <Icon name={showingAll ? "ChevronUp" : "ChevronDown"} size={16} color={colors.foregroundMuted} />
              <Text style={muted}>{showingAll ? t("showLess") : t("showMore")}</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, minHeight: 0, paddingHorizontal: 8 },
  pickerOverlay: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
    backgroundColor: "rgba(0, 0, 0, 0.5)",
  },
  picker: {
    width: "100%",
    maxWidth: 520,
    height: 364,
    flexShrink: 1,
    padding: 12,
    gap: 9,
    borderWidth: 1,
    borderRadius: 12,
  },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, minHeight: 32, gap: 6 },
  focusableHeader: { borderWidth: 1, borderColor: "transparent", borderRadius: 8 },
  group: { paddingTop: 6, paddingBottom: 10 },
  project: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 30,
    marginBottom: 2,
    paddingHorizontal: 8,
    gap: 8,
    borderWidth: 1,
    borderColor: "transparent",
    borderRadius: 8,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 36,
    paddingHorizontal: 8,
    gap: 8,
    borderWidth: 1,
    borderColor: "transparent",
    borderRadius: 8,
  },
  touchRow: { minHeight: 56, userSelect: "none" },
  main: { flex: 1, flexDirection: "row", alignItems: "center", alignSelf: "stretch", gap: 8 },
  label: { flex: 1 },
  input: { padding: 0, outlineWidth: 0 },
  inlineInput: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
    borderRadius: 6,
    outlineWidth: 0,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  trailing: { minWidth: 24, alignItems: "flex-end", justifyContent: "center", paddingRight: 4 },
  trailingContent: { alignItems: "flex-end", justifyContent: "center" },
  status: { flexDirection: "row", alignItems: "center", gap: 4 },
  statusLabel: { fontWeight: "500", fontVariant: ["tabular-nums"] },
  button: { width: 24, height: 24, alignItems: "center", justifyContent: "center", borderRadius: 6 },
  swipeWrap: { borderRadius: 8, overflow: "hidden" },
  actionRail: { position: "absolute", top: 0, right: 0, bottom: 0, alignItems: "flex-end", overflow: "hidden" },
  swipeAction: {
    width: archiveSwipeWidth,
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  swipeBadge: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
});
