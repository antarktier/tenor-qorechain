import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  window.addEventListener("popstate", fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("popstate", fn);
  };
};

export function navigate(path: string) {
  if (location.pathname === path) return;
  history.pushState(null, "", path);
  listeners.forEach((fn) => fn());
}

export const usePath = () => useSyncExternalStore(subscribe, () => location.pathname);
