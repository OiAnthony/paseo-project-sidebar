import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import {
  getPaseoClient,
  useActionHandler,
  useActionScope,
  useTranslation,
  type PluginScreenParams,
  type PluginScreenProps,
} from "@getpaseo/plugin/client";
import { AgentChat, Icon, ScrollView, Shortcut } from "@getpaseo/plugin/client/ui";
import { formatRelativeTime, sidebarMessages } from "./messages";
import {
  focusViewElement,
  isKeyboardFocusActive,
  shouldDeclineEnterAction,
  watchTablistKeys,
} from "./web";

export type ArchivedWorkspaceItem = {
  hostId: string;
  id: string;
  title: string;
  project: string | null;
  branch?: string | null;
  archivedAt: string;
};

export const ARCHIVE_PREVIEW_SCREEN_ID = "archive-preview";

let activePreviewKey: string | null = null;
const previewListeners = new Set<() => void>();

function setActivePreviewKey(next: string | null) {
  if (activePreviewKey === next) return;
  activePreviewKey = next;
  for (const listener of previewListeners) listener();
}

function subscribeActivePreviewKey(listener: () => void) {
  previewListeners.add(listener);
  return () => {
    previewListeners.delete(listener);
  };
}

export function useActiveArchivePreviewKey(): string | null {
  return useSyncExternalStore(
    subscribeActivePreviewKey,
    () => activePreviewKey,
    () => null,
  );
}

export function canPreviewArchivedConversation(): boolean {
  return typeof AgentChat === "function";
}

export function toArchivePreviewParams(item: ArchivedWorkspaceItem): PluginScreenParams {
  return {
    hostId: item.hostId,
    workspaceId: item.id,
    title: item.title,
    project: item.project ?? "",
    branch: item.branch ?? "",
    archivedAt: item.archivedAt,
  };
}

function accentTint(accent: string, fallback: string): string {
  return /^#[0-9a-f]{6}$/i.test(accent) ? accent + "1f" : fallback;
}

export function ArchivePreviewScreen({ theme, host, params, navigation }: PluginScreenProps) {
  const { t } = useTranslation(sidebarMessages);
  const { colors, fontSize } = theme;
  const sm = fontSize?.sm ?? 12;
  const base = fontSize?.base ?? 14;
  const hostId = params.hostId || host.id;
  const workspaceId = params.workspaceId || "";
  const title = params.title || workspaceId || t("previewDefaultTitle");
  const project = params.project || t("noProject");
  const branch = params.branch || "";
  const archivedAt = params.archivedAt || "";
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [focusedControl, setFocusedControl] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const tablistRef = useRef<View>(null);
  const tabRefs = useRef<Record<string, unknown>>({});

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setSelectedAgentId(null);
    setFocusedControl(null);
  }, [hostId, workspaceId]);

  useEffect(() => {
    const key = hostId && workspaceId ? JSON.stringify([hostId, workspaceId]) : null;
    setActivePreviewKey(key);
    return () => {
      if (activePreviewKey === key) setActivePreviewKey(null);
    };
  }, [hostId, workspaceId]);

  const agentsQuery = useQuery({
    queryKey: ["paseo-project-sidebar", "archive-preview-agents", hostId, workspaceId],
    enabled: Boolean(hostId && workspaceId),
    queryFn: async () => {
      const client = getPaseoClient(hostId);
      const result = await client.agents.list({
        filter: {
          workspaceId,
          includeArchived: true,
          excludeSubagents: true,
        },
        sort: [{ key: "updated_at", direction: "desc" }],
        page: { limit: 20 },
      });
      return result.entries
        .map((entry) => entry.agent)
        .filter((agent) => !agent.background && !agent.internal);
    },
    staleTime: 30000,
  });

  const agents = agentsQuery.data ?? [];
  const activeAgentId =
    selectedAgentId && agents.some((agent) => agent.id === selectedAgentId)
      ? selectedAgentId
      : (agents[0]?.id ?? null);

  const openWorkspaceHistory = useCallback(() => {
    if (!navigation || !workspaceId) return;
    navigation.openWorkspace({ workspaceId, serverId: hostId });
  }, [hostId, navigation, workspaceId]);
  const canOpenWorkspace = Boolean(navigation && workspaceId);

  const stepSession = useCallback(
    (delta: -1 | 1, focusTarget = false) => {
      if (agents.length < 2) return;
      const currentIndex = agents.findIndex((agent) => agent.id === activeAgentId);
      const start = currentIndex < 0 ? 0 : currentIndex;
      const nextAgent = agents[(start + delta + agents.length) % agents.length];
      setSelectedAgentId(nextAgent.id);
      if (focusTarget) focusViewElement(tabRefs.current[nextAgent.id]);
    },
    [activeAgentId, agents],
  );

  const jumpSession = useCallback(
    (index: number, focusTarget = false) => {
      const target = agents[index];
      if (!target) return;
      setSelectedAgentId(target.id);
      if (focusTarget) focusViewElement(tabRefs.current[target.id]);
    },
    [agents],
  );

  const previewScope = useActionScope("archive-preview", { active: Boolean(workspaceId) });
  useEffect(() => {
    if (agents.length < 2 || !tablistRef.current) return;
    return watchTablistKeys(tablistRef.current, {
      onPrev: () => stepSession(-1, true),
      onNext: () => stepSession(1, true),
      onFirst: () => jumpSession(0, true),
      onLast: () => jumpSession(agents.length - 1, true),
    });
  }, [agents.length, jumpSession, stepSession]);
  useActionHandler(
    "archive.restore",
    () => {
      if (!canOpenWorkspace || shouldDeclineEnterAction()) return { handled: false };
      openWorkspaceHistory();
    },
    { scope: previewScope, enabled: canOpenWorkspace },
  );
  useActionHandler(
    "archive.prev-session",
    () => {
      if (agents.length < 2) return { handled: false };
      stepSession(-1);
    },
    { scope: previewScope, enabled: agents.length > 1 },
  );
  useActionHandler(
    "archive.next-session",
    () => {
      if (agents.length < 2) return { handled: false };
      stepSession(1);
    },
    { scope: previewScope, enabled: agents.length > 1 },
  );

  const onControlFocus = (id: string) => () => {
    if (isKeyboardFocusActive()) setFocusedControl(id);
  };
  const onControlBlur = (id: string) => () => {
    setFocusedControl((prev) => (prev === id ? null : prev));
  };
  const focusRingStyle = (id: string) =>
    focusedControl === id ? { borderColor: colors.accent, borderWidth: 2 } : undefined;

  const archivedLabel = formatRelativeTime(archivedAt, now, t, "ago");
  const statusText = archivedLabel ? t("previewStatusWithTime", { time: archivedLabel }) : t("archived");
  const metaText = [project, branch].filter(Boolean).join(" · ");
  const hasShortcutBadge = typeof Shortcut === "function";

  if (!workspaceId) {
    return (
      <View
        accessibilityLiveRegion="polite"
        style={[styles.container, styles.state, { backgroundColor: colors.surface0 }]}
      >
        <Icon name="Archive" size={20} color={colors.foregroundMuted} />
        <Text style={{ color: colors.foregroundMuted, fontSize: base }}>{t("previewNoWorkspace")}</Text>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.surface0 }]}>
      {agents.length > 1 && (
        <View style={styles.tabsStrip}>
          <View
            ref={tablistRef}
            accessibilityRole="tablist"
            accessibilityLabel={t("previewTablistLabel")}
            style={styles.tabsInner}
          >
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.tabsContent}
            >
              {agents.map((agent, index) => {
                const active = agent.id === activeAgentId;
                const label =
                  agent.title?.trim() || agent.provider || t("previewSessionFallback", { index: index + 1 });
                const tabId = "tab:" + agent.id;
                return (
                  <Pressable
                    key={agent.id}
                    ref={(node) => {
                      tabRefs.current[agent.id] = node;
                    }}
                    accessibilityRole="tab"
                    accessibilityLabel={[
                      label,
                      agent.provider,
                      t("previewSessionPosition", { index: index + 1, total: agents.length }),
                    ]
                      .filter(Boolean)
                      .join(", ")}
                    accessibilityState={{ selected: active }}
                    onFocus={onControlFocus(tabId)}
                    onBlur={onControlBlur(tabId)}
                    onPress={() => setSelectedAgentId(agent.id)}
                    style={[
                      styles.tab,
                      {
                        backgroundColor: active ? colors.surface2 : "transparent",
                        borderColor: active ? colors.accent : colors.border,
                      },
                      focusRingStyle(tabId),
                    ]}
                  >
                    <Icon
                      name="MessageSquare"
                      size={12}
                      color={active ? colors.foreground : colors.foregroundMuted}
                    />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.tabLabel,
                        {
                          color: active ? colors.foreground : colors.foregroundMuted,
                          fontSize: sm,
                          fontWeight: active ? "600" : "500",
                        },
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>
      )}

      <View style={styles.body}>
        {!canPreviewArchivedConversation() ? (
          <View accessibilityLiveRegion="polite" style={styles.state}>
            <Icon name="Archive" size={20} color={colors.foregroundMuted} />
            <Text style={{ color: colors.foregroundMuted, fontSize: base }}>
              {t("previewUnsupported")}
            </Text>
            {canOpenWorkspace && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("previewRestoreLabel", { title })}
                onFocus={onControlFocus("fallback-restore")}
                onBlur={onControlBlur("fallback-restore")}
                onPress={openWorkspaceHistory}
                style={[
                  styles.stateButton,
                  { backgroundColor: colors.accent, borderColor: colors.accent },
                  focusRingStyle("fallback-restore"),
                ]}
              >
                <Text style={{ color: colors.accentForeground, fontSize: sm, fontWeight: "500" }}>
                  {t("previewRestore")}
                </Text>
              </Pressable>
            )}
          </View>
        ) : agentsQuery.isPending ? (
          <View
            accessibilityLiveRegion="polite"
            accessibilityLabel={t("previewLoadingLabel")}
            style={styles.state}
          >
            <ActivityIndicator size="small" color={colors.foregroundMuted} />
            <Text style={{ color: colors.foregroundMuted, fontSize: sm }}>{t("previewLoading")}</Text>
          </View>
        ) : agentsQuery.isError ? (
          <View
            accessibilityRole="alert"
            accessibilityLiveRegion="assertive"
            style={styles.state}
          >
            <Icon name="CircleAlert" size={20} color={colors.statusDanger} />
            <Text style={{ color: colors.foreground, fontSize: base, fontWeight: "500" }}>
              {t("previewErrorTitle")}
            </Text>
            <Text
              style={[
                styles.stateDetail,
                { color: colors.foregroundMuted, fontSize: sm },
              ]}
            >
              {agentsQuery.error instanceof Error
                ? agentsQuery.error.message
                : String(agentsQuery.error)}
            </Text>
            <View style={styles.stateActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("previewRetryLabel")}
                onFocus={onControlFocus("error-retry")}
                onBlur={onControlBlur("error-retry")}
                onPress={() => void agentsQuery.refetch()}
                style={[
                  styles.stateButton,
                  { backgroundColor: colors.surface2, borderColor: colors.border },
                  focusRingStyle("error-retry"),
                ]}
              >
                <Text style={{ color: colors.foreground, fontSize: sm, fontWeight: "500" }}>
                  {t("retry")}
                </Text>
              </Pressable>
              {canOpenWorkspace && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("previewRestoreLabel", { title })}
                  onFocus={onControlFocus("error-restore")}
                  onBlur={onControlBlur("error-restore")}
                  onPress={openWorkspaceHistory}
                  style={[
                    styles.stateButton,
                    { backgroundColor: colors.accent, borderColor: colors.accent },
                    focusRingStyle("error-restore"),
                  ]}
                >
                  <Text style={{ color: colors.accentForeground, fontSize: sm, fontWeight: "500" }}>
                    {t("previewRestore")}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        ) : !activeAgentId ? (
          <View accessibilityLiveRegion="polite" style={styles.state}>
            <Icon name="MessageSquareOff" size={20} color={colors.foregroundMuted} />
            <Text style={{ color: colors.foregroundMuted, fontSize: base }}>
              {t("previewEmpty")}
            </Text>
            {canOpenWorkspace && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("previewRestoreLabel", { title })}
                onFocus={onControlFocus("empty-restore")}
                onBlur={onControlBlur("empty-restore")}
                onPress={openWorkspaceHistory}
                style={[
                  styles.stateButton,
                  { backgroundColor: colors.surface2, borderColor: colors.border },
                  focusRingStyle("empty-restore"),
                ]}
              >
                <Text style={{ color: colors.foreground, fontSize: sm, fontWeight: "500" }}>
                  {t("previewRestore")}
                </Text>
              </Pressable>
            )}
          </View>
        ) : (
          <View style={styles.chat}>
            <AgentChat
              key={activeAgentId}
              agentId={activeAgentId}
              hostId={hostId}
              composer={false}
            />
          </View>
        )}
      </View>

      {activeAgentId && (
        <View pointerEvents="box-none" style={styles.dockAnchor}>
          <View
            pointerEvents="auto"
            accessibilityRole="toolbar"
            accessibilityLabel={t("previewToolbarLabel")}
            style={[
              styles.dock,
              {
                backgroundColor: colors.surface1,
                borderColor: colors.border,
                shadowColor: colors.foreground,
              },
            ]}
          >
            <View style={styles.dockStatus}>
              <View
                accessible={false}
                importantForAccessibility="no-hide-descendants"
                style={[styles.dockDot, { backgroundColor: colors.statusWarning }]}
              />
              <Text
                numberOfLines={1}
                style={{ color: colors.foreground, fontSize: sm, fontWeight: "500" }}
              >
                {statusText}
              </Text>
              {metaText.length > 0 && (
                <Text
                  numberOfLines={1}
                  ellipsizeMode="middle"
                  style={[styles.dockMeta, { color: colors.foregroundMuted, fontSize: sm }]}
                >
                  {"· " + metaText}
                </Text>
              )}
            </View>
            {canOpenWorkspace && (
              <>
                <View
                  accessible={false}
                  style={[styles.dockSep, { backgroundColor: colors.border }]}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("previewRestoreLabel", { title })}
                  accessibilityHint={t("previewRestoreHint")}
                  onFocus={onControlFocus("dock-restore")}
                  onBlur={onControlBlur("dock-restore")}
                  onPress={openWorkspaceHistory}
                  style={({ pressed }) => [
                    styles.dockButton,
                    {
                      backgroundColor: accentTint(colors.accent, colors.surface2),
                      borderColor:
                        focusedControl === "dock-restore" ? colors.accent : "transparent",
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                >
                  <Icon name="RotateCcw" size={12} color={colors.accent} />
                  <Text style={{ color: colors.accent, fontSize: sm, fontWeight: "600" }}>
                    {t("previewRestore")}
                  </Text>
                  {hasShortcutBadge && <Shortcut action="archive.restore" />}
                </Pressable>
              </>
            )}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    minHeight: 0,
    position: "relative",
  },
  tabsStrip: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
    flexShrink: 0,
  },
  tabsInner: {
    width: "100%",
    maxWidth: 680,
    alignSelf: "center",
  },
  tabsContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  tab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    maxWidth: 240,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1,
    borderRadius: 7,
  },
  tabLabel: {
    flexShrink: 1,
  },
  body: {
    flex: 1,
    minHeight: 0,
  },
  chat: {
    flex: 1,
    minHeight: 0,
  },
  state: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 10,
  },
  stateDetail: {
    textAlign: "center",
    maxWidth: 360,
  },
  stateActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
  },
  stateButton: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderWidth: 1,
    borderRadius: 8,
  },
  dockAnchor: {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 14,
    alignItems: "center",
  },
  dock: {
    flexDirection: "row",
    alignItems: "center",
    maxWidth: "100%",
    gap: 8,
    paddingLeft: 14,
    paddingRight: 7,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    shadowOpacity: 0.16,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  dockStatus: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  dockDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    flexShrink: 0,
  },
  dockMeta: {
    flexShrink: 1,
  },
  dockSep: {
    width: 1,
    height: 14,
    flexShrink: 0,
  },
  dockButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderWidth: 1.5,
    borderRadius: 999,
    flexShrink: 0,
  },
});
