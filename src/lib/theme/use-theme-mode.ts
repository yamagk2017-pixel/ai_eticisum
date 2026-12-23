"use client";

import { useSyncExternalStore } from "react";
import { getInitialThemeMode, isThemeMode, type ThemeMode } from "./mode";

function subscribeToTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

function getThemeSnapshot(): ThemeMode {
  const current = document.documentElement.dataset.theme ?? null;
  return isThemeMode(current) ? current : getInitialThemeMode();
}

const getServerThemeSnapshot = (): ThemeMode => "pop";

export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(subscribeToTheme, getThemeSnapshot, getServerThemeSnapshot);
}
