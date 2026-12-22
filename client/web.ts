import { Platform, type View } from "react-native";

type WheelInput = {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  timeStamp: number;
  preventDefault(): void;
  ctrlKey: boolean;
  shiftKey: boolean;
};

type SidebarElement = {
  style: { height: string; minHeight: string };
  addEventListener(type: "wheel", listener: (event: WheelInput) => void, options: { passive: false }): void;
  removeEventListener(type: "wheel", listener: (event: WheelInput) => void): void;
  getBoundingClientRect(): { height: number };
  animate(
    frames: { height?: string; maxHeight?: string; minHeight?: string }[],
    options: { duration: number; easing: string },
  ): { cancel(): void };
};

type ArchiveWheelState = {
  previewHeight: number;
  startHeight: number;
  pendingDelta: number;
};

type ArchiveWheelOptions = {
  state: ArchiveWheelState;
  showingAll: boolean;
  atTop: () => boolean;
  setExpanded: (expanded: boolean) => void;
  stopAnimation: (() => void) | undefined;
};

export function watchArchiveWheel(view: View, viewport: View, options: ArchiveWheelOptions) {
  if (Platform.OS !== "web") return;
  const { state, showingAll, atTop, setExpanded, stopAnimation } = options;
  const element = view as unknown as SidebarElement;
  const list = viewport as unknown as SidebarElement;
  let height: number | undefined;
  let fullHeight = 0;
  let upward = 0;
  let lastEvent = 0;

  function releaseHeight() {
    element.style.height = "";
    list.style.minHeight = "";
    height = undefined;
  }

  function resize(delta: number) {
    if (height === undefined) {
      const current = element.getBoundingClientRect().height;
      stopAnimation?.();
      fullHeight = element.getBoundingClientRect().height;
      height = delta > 0 ? state.startHeight : current;
      list.style.minHeight = list.getBoundingClientRect().height + "px";
    }
    const range = fullHeight - state.previewHeight;
    // A single wheel notch should reveal only part of even a one-row expansion.
    const step = Math.min(60, range / 3);
    height += Math.max(-step, Math.min(step, delta));
    if (height <= state.previewHeight + 0.5 && delta < 0) {
      setExpanded(false);
    } else if (height >= fullHeight - 0.5) {
      releaseHeight();
    } else {
      element.style.height = height + "px";
    }
  }

  function onWheel(event: WheelInput) {
    const { deltaX, deltaY, deltaMode, timeStamp, ctrlKey, shiftKey } = event;
    if (ctrlKey || shiftKey || Math.abs(deltaY) <= Math.abs(deltaX)) return;
    const delta = deltaMode === 2 ? Math.sign(deltaY) * 60 : deltaY * (deltaMode === 1 ? 16 : 1);
    if (!showingAll) {
      if (delta < 0) return;
      event.preventDefault();
      state.startHeight = element.getBoundingClientRect().height;
      state.pendingDelta += delta;
      setExpanded(true);
      return;
    }
    if (height === undefined) {
      if (delta > 0 || !atTop()) {
        upward = 0;
        return;
      }
      if (timeStamp - lastEvent > 160) upward = 0;
      lastEvent = timeStamp;
      upward -= delta;
      if (upward < 24) return;
      event.preventDefault();
      resize(-upward);
      upward = 0;
      return;
    }
    event.preventDefault();
    resize(delta);
  }

  if (showingAll && state.pendingDelta > 0) {
    resize(state.pendingDelta);
  }
  state.pendingDelta = 0;
  element.addEventListener("wheel", onWheel, { passive: false });
  return () => {
    element.removeEventListener("wheel", onWheel);
    releaseHeight();
  };
}

export function measureArchiveHeight(view: View) {
  if (Platform.OS !== "web") return;
  return (view as unknown as SidebarElement).getBoundingClientRect().height;
}

export function animateArchiveResize(view: View, viewport: View, from: number) {
  if (Platform.OS !== "web") return;
  const browser = globalThis as typeof globalThis & { matchMedia(query: string): { matches: boolean } };
  if (browser.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const element = view as unknown as SidebarElement;
  const to = element.getBoundingClientRect().height;
  if (from === to) return;
  const timing = { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" };
  const list = viewport as unknown as SidebarElement;
  // Only the clip should grow. A shrinking scroll viewport creates transient overflow.
  const size = { minHeight: list.getBoundingClientRect().height + "px" };
  const hold = list.animate([size, size], timing);
  const animation = element.animate(
    [from, to].map(height => ({ height: height + "px", maxHeight: height + "px" })),
    timing,
  );
  return () => {
    animation.cancel();
    hold.cancel();
  };
}

type BrowserNavigation = typeof globalThis & {
  location?: { pathname: string; search: string };
  history?: { pushState?: (data: unknown, unused: string, url?: string | null) => void };
  dispatchEvent?: (event: unknown) => boolean;
  PopStateEvent?: new (type: string) => unknown;
  Event?: new (type: string) => unknown;
};

// Paseo's sidebar-view navigation API only provides openProject(ref) and exposes no route helper for noProject=1.
export function openNoProjectNewWorkspace(hostId: string): boolean {
  if (Platform.OS !== "web") return false;
  const browser = globalThis as BrowserNavigation;
  const history = browser.history;
  const EventCtor = browser.PopStateEvent ?? browser.Event;
  if (
    !history ||
    typeof history.pushState !== "function" ||
    typeof browser.dispatchEvent !== "function" ||
    typeof EventCtor !== "function"
  ) {
    return false;
  }
  const route = "/new?serverId=" + encodeURIComponent(hostId) + "&noProject=1";
  if (browser.location && browser.location.pathname + browser.location.search === route) return true;
  history.pushState(null, "", route);
  browser.dispatchEvent(new EventCtor("popstate"));
  return true;
}

type ContextMenuInput = {
  clientX: number;
  clientY: number;
  preventDefault(): void;
  stopPropagation(): void;
};

type FocusableDomElement = {
  focus?: (options?: { preventScroll?: boolean }) => void;
  isConnected?: boolean;
  matches?: (selector: string) => boolean;
  getBoundingClientRect?: () => { left: number; top: number; right: number; bottom: number; width: number; height: number };
};

type ContextMenuElement = FocusableDomElement & {
  addEventListener?: (
    type: "contextmenu" | "keydown",
    listener: (event: ContextMenuInput | KeyInput) => void,
  ) => void;
  removeEventListener?: (
    type: "contextmenu" | "keydown",
    listener: (event: ContextMenuInput | KeyInput) => void,
  ) => void;
};

type KeyInput = {
  key: string;
  shiftKey?: boolean;
  preventDefault(): void;
  stopPropagation?: () => void;
};

type BrowserGlobal = typeof globalThis & {
  document?: { activeElement?: FocusableDomElement | null };
  addEventListener?: (
    type: "keydown" | "pointerdown" | "mousedown",
    listener: (event: KeyInput) => void,
    options?: boolean | { capture?: boolean },
  ) => void;
  removeEventListener?: (
    type: "keydown" | "pointerdown" | "mousedown",
    listener: (event: KeyInput) => void,
    options?: boolean | { capture?: boolean },
  ) => void;
};

let modalityTracked = false;
let keyboardModality = false;

function ensureModalityTracking() {
  if (modalityTracked || Platform.OS !== "web") return;
  const target = globalThis as BrowserGlobal;
  if (typeof target.addEventListener !== "function") return;
  modalityTracked = true;
  target.addEventListener(
    "keydown",
    (event) => {
      if (
        event.key === "Tab" ||
        event.key === "Escape" ||
        event.key === "Home" ||
        event.key === "End" ||
        event.key === "ContextMenu" ||
        event.key === "F10" ||
        event.key.startsWith("Arrow")
      ) {
        keyboardModality = true;
      }
    },
    true,
  );
  const onPointer = () => {
    keyboardModality = false;
  };
  target.addEventListener("pointerdown", onPointer, true);
  target.addEventListener("mousedown", onPointer, true);
}

export function isKeyboardFocusActive(): boolean {
  if (Platform.OS !== "web") return false;
  ensureModalityTracking();
  return keyboardModality;
}

const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable="true"]';
const INTERACTIVE_SELECTOR =
  'button, a[href], [role="button"], [role="link"], [role="tab"], [role="combobox"], [role="menuitem"]';

export function shouldDeclineEnterAction(): boolean {
  if (Platform.OS !== "web") return false;
  ensureModalityTracking();
  const active = (globalThis as BrowserGlobal).document?.activeElement;
  if (!active || typeof active.matches !== "function") return false;
  if (active.matches(EDITABLE_SELECTOR)) return true;
  if (keyboardModality && active.matches(INTERACTIVE_SELECTOR)) return true;
  return false;
}

export function captureActiveElement(): () => void {
  if (Platform.OS !== "web") return () => {};
  const active = (globalThis as BrowserGlobal).document?.activeElement;
  if (!active || typeof active.focus !== "function") return () => {};
  return () => {
    setTimeout(() => {
      if (active.isConnected !== false) active.focus?.({ preventScroll: true });
    }, 0);
  };
}

export function focusViewElement(view: unknown): void {
  if (Platform.OS !== "web" || !view) return;
  const element = view as FocusableDomElement;
  if (typeof element.focus === "function") {
    element.focus({ preventScroll: true });
  }
}

export function watchContextMenu(
  view: View,
  onOpen: (point: { x: number; y: number }, viaKeyboard: boolean) => void,
): (() => void) | undefined {
  if (Platform.OS !== "web") return;
  ensureModalityTracking();
  const element = view as unknown as ContextMenuElement;
  if (typeof element.addEventListener !== "function" || typeof element.removeEventListener !== "function") {
    return;
  }
  const onContextMenu = (event: ContextMenuInput | KeyInput) => {
    const pointer = event as ContextMenuInput;
    pointer.preventDefault();
    pointer.stopPropagation();
    onOpen({ x: pointer.clientX, y: pointer.clientY }, false);
  };
  const onKeyDown = (event: ContextMenuInput | KeyInput) => {
    const keyEvent = event as KeyInput;
    if (keyEvent.key !== "ContextMenu" && !(keyEvent.shiftKey && keyEvent.key === "F10")) return;
    keyEvent.preventDefault();
    keyEvent.stopPropagation?.();
    const rect = element.getBoundingClientRect?.();
    const point = rect
      ? { x: rect.left + Math.min(rect.width * 0.5, 160), y: rect.bottom }
      : { x: 16, y: 16 };
    onOpen(point, true);
  };
  element.addEventListener("contextmenu", onContextMenu);
  element.addEventListener("keydown", onKeyDown);
  return () => {
    element.removeEventListener?.("contextmenu", onContextMenu);
    element.removeEventListener?.("keydown", onKeyDown);
  };
}

export function watchTablistKeys(
  view: View,
  handlers: {
    onPrev: () => void;
    onNext: () => void;
    onFirst: () => void;
    onLast: () => void;
  },
): (() => void) | undefined {
  if (Platform.OS !== "web") return;
  const element = view as unknown as ContextMenuElement;
  if (typeof element.addEventListener !== "function" || typeof element.removeEventListener !== "function") {
    return;
  }
  const listener = (event: ContextMenuInput | KeyInput) => {
    const keyEvent = event as KeyInput;
    switch (keyEvent.key) {
      case "ArrowLeft":
        keyEvent.preventDefault();
        handlers.onPrev();
        break;
      case "ArrowRight":
        keyEvent.preventDefault();
        handlers.onNext();
        break;
      case "Home":
        keyEvent.preventDefault();
        handlers.onFirst();
        break;
      case "End":
        keyEvent.preventDefault();
        handlers.onLast();
        break;
    }
  };
  element.addEventListener("keydown", listener);
  return () => {
    element.removeEventListener?.("keydown", listener);
  };
}

export function watchEscapeKey(onEscape: () => void): (() => void) | undefined {
  if (Platform.OS !== "web") return;
  const target = globalThis as BrowserGlobal;
  if (typeof target.addEventListener !== "function" || typeof target.removeEventListener !== "function") {
    return;
  }
  const listener = (event: KeyInput) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation?.();
    onEscape();
  };
  target.addEventListener("keydown", listener, true);
  return () => {
    target.removeEventListener?.("keydown", listener, true);
  };
}

export function watchMenuKeys(handlers: {
  onEscape: () => void;
  onMove: (delta: -1 | 1) => void;
  onSelect: () => void;
}): (() => void) | undefined {
  if (Platform.OS !== "web") return;
  const target = globalThis as BrowserGlobal;
  if (typeof target.addEventListener !== "function" || typeof target.removeEventListener !== "function") {
    return;
  }
  const listener = (event: KeyInput) => {
    switch (event.key) {
      case "Escape":
        event.preventDefault();
        event.stopPropagation?.();
        handlers.onEscape();
        break;
      case "ArrowDown":
        event.preventDefault();
        event.stopPropagation?.();
        handlers.onMove(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        event.stopPropagation?.();
        handlers.onMove(-1);
        break;
      case "Enter":
        event.preventDefault();
        event.stopPropagation?.();
        handlers.onSelect();
        break;
    }
  };
  target.addEventListener("keydown", listener, true);
  return () => {
    target.removeEventListener?.("keydown", listener, true);
  };
}
