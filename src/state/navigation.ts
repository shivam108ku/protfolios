import { useSyncExternalStore } from "react";
import { PROJECTS } from "../data/projects";

export type RouteTarget =
  | { kind: "home" }
  | { kind: "about" }
  | { kind: "project"; index: number };

let currentIndex = 0;
let direction = 1;
let isOpen = false;
let currentView: "project" | "about" = "project";
let openedAt = 0;
let routeSync: ((target: RouteTarget) => void) | null = null;
let pendingNav: { index: number; direction: number } | null = null;

const listeners = new Set<() => void>();
function notify() {
  for (const fn of listeners) fn();
}

export function subscribeNav(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export const wrapProjectIndex = (index: number) =>
  ((index % PROJECTS.length) + PROJECTS.length) % PROJECTS.length;

const targetKey = (t: RouteTarget) =>
  t.kind === "project" ? `project ${wrapProjectIndex(t.index)}` : t.kind;

export function getRouteTarget(): RouteTarget {
  if (!isOpen) return { kind: "home" };
  return currentView === "about" ? { kind: "about" } : { kind: "project", index: currentIndex };
}

export function registerRouteSync(fn: (target: RouteTarget) => void) {
  routeSync = fn;
  return () => {
    if (routeSync === fn) routeSync = null;
  };
}

export function navigateTo(target: RouteTarget) {
  if (targetKey(target) === targetKey(getRouteTarget())) return;
  if (routeSync === null) {
    applyRouteTarget(target);
    return;
  }
  if (target.kind === "project") {
    pendingNav = {
      index: wrapProjectIndex(target.index),
      direction: target.index > currentIndex ? 1 : -1,
    };
  }
  routeSync(target.kind === "project" ? { kind: "project", index: wrapProjectIndex(target.index) } : target);
}

export function applyRouteTarget(target: RouteTarget) {
  if (target.kind === "project" && wrapProjectIndex(target.index) !== currentIndex) {
    const next = wrapProjectIndex(target.index);
    direction = pendingNav?.index === next ? pendingNav.direction : target.index > currentIndex ? 1 : -1;
    currentIndex = next;
    notify();
  }
  pendingNav = null;
  if (target.kind === "home") {
    setOpen(false);
  } else {
    setViewAndOpen(target.kind);
  }
}

export function selectProjectIndex(index: number) {
  if (isOpen && currentView === "project") {
    navigateTo({ kind: "project", index });
    return;
  }
  const wrapped = wrapProjectIndex(index);
  if (wrapped !== currentIndex) {
    direction = index > currentIndex ? 1 : -1;
    currentIndex = wrapped;
    notify();
  }
}

export function getProjectIndex() {
  return currentIndex;
}
export function getProjectDirection() {
  return direction;
}
export function useProjectIndex() {
  return useSyncExternalStore(subscribeNav, getProjectIndex);
}

function setOpen(next: boolean) {
  if (next !== isOpen) {
    isOpen = next;
    if (isOpen) openedAt = performance.now();
    notify();
  }
}

export function getOpenedAt() {
  return openedAt;
}

function setViewAndOpen(view: "project" | "about") {
  const switched = isOpen && currentView !== view;
  currentView = view;
  if (switched) notify();
  setOpen(true);
}

export const openCurrentProject = () => navigateTo({ kind: "project", index: currentIndex });
export const openAbout = () => navigateTo({ kind: "about" });
export const goHome = () => navigateTo({ kind: "home" });

export function getCurrentView() {
  return currentView;
}
export function useCurrentView() {
  return useSyncExternalStore(subscribeNav, getCurrentView);
}
export function getIsOpen() {
  return isOpen;
}
export function useIsOpen() {
  return useSyncExternalStore(subscribeNav, getIsOpen);
}
