import { useCallback, useEffect, useState } from "react";
import { createBrowserStore, type KeyValueStore } from "../storage";

export type ThemeName = "dark" | "light";

export const THEME_KEY = "lulu.v1.theme";
/** O painel abre escuro: combina com a interface do Premiere e do DaVinci. */
export const DEFAULT_THEME: ThemeName = "dark";

export function normalizeTheme(value: unknown): ThemeName {
  return value === "light" ? "light" : DEFAULT_THEME;
}

/** Nunca lança: armazenamento pode estar bloqueado no painel. */
export function loadTheme(store: KeyValueStore): ThemeName {
  try {
    return normalizeTheme(store.getItem(THEME_KEY));
  } catch {
    return DEFAULT_THEME;
  }
}

export function saveTheme(store: KeyValueStore, theme: ThemeName): void {
  try {
    store.setItem(THEME_KEY, theme);
  } catch {
    // Sem armazenamento: o tema vale só até fechar o painel.
  }
}

export function applyTheme(theme: ThemeName, root: HTMLElement | undefined = typeof document === "undefined" ? undefined : document.documentElement): void {
  if (!root) return;
  root.setAttribute("data-theme", theme);
  root.style.colorScheme = theme;
}

export function useTheme(): { theme: ThemeName; toggle: () => void } {
  const [store] = useState(() => createBrowserStore());
  const [theme, setTheme] = useState<ThemeName>(() => loadTheme(store));
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);
  const toggle = useCallback(() => {
    setTheme((current) => {
      const next: ThemeName = current === "dark" ? "light" : "dark";
      saveTheme(store, next);
      return next;
    });
  }, [store]);
  return { theme, toggle };
}
