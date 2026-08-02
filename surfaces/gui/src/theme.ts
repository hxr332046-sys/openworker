// Appearance: named color schemes (VS Code–style) plus Light / Dark / Auto.
// Prefs live in localStorage only — per-device, applied before the sidecar is reachable.
// index.html sets data-theme / data-scheme inline pre-paint with the same keys.
import { useEffect, useState } from "react";

export type ThemePref = "light" | "dark" | "auto";

export type ColorSchemeId =
  | "auto"
  | "hugo-light"
  | "quiet-light"
  | "solarized-light"
  | "hugo-dark"
  | "dark-plus"
  | "monokai"
  | "solarized-dark"
  | "one-dark";

export type ColorScheme = {
  id: ColorSchemeId;
  label: string;
  mode: "light" | "dark" | "auto";
  /** Two swatch colors for the picker (paper + accent). */
  swatch: [string, string];
};

export const COLOR_SCHEMES: ColorScheme[] = [
  { id: "auto", label: "跟随系统", mode: "auto", swatch: ["#f5f6f7", "#131417"] },
  { id: "hugo-light", label: "Hugo 浅色", mode: "light", swatch: ["#f5f6f7", "#2563eb"] },
  { id: "quiet-light", label: "Quiet Light", mode: "light", swatch: ["#f5f5f5", "#7a3e9d"] },
  { id: "solarized-light", label: "Solarized Light", mode: "light", swatch: ["#fdf6e3", "#268bd2"] },
  { id: "hugo-dark", label: "Hugo 深色", mode: "dark", swatch: ["#131417", "#4c8dff"] },
  { id: "dark-plus", label: "Dark+", mode: "dark", swatch: ["#1e1e1e", "#007acc"] },
  { id: "monokai", label: "Monokai", mode: "dark", swatch: ["#272822", "#a6e22e"] },
  { id: "solarized-dark", label: "Solarized Dark", mode: "dark", swatch: ["#002b36", "#268bd2"] },
  { id: "one-dark", label: "One Dark", mode: "dark", swatch: ["#282c34", "#61afef"] },
];

const KEY = "openwork-theme";
const SCHEME_KEY = "openwork-color-scheme";
const PREF_EVENT = "openwork:theme-pref";
const SCHEME_EVENT = "openwork:color-scheme";
const media = window.matchMedia?.("(prefers-color-scheme: dark)");

const SCHEME_IDS = new Set(COLOR_SCHEMES.map((s) => s.id));

function isSchemeId(v: string | null): v is ColorSchemeId {
  return !!v && SCHEME_IDS.has(v as ColorSchemeId);
}

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "auto";
  } catch {
    return "auto";
  }
}

export function getColorScheme(): ColorSchemeId {
  try {
    const v = localStorage.getItem(SCHEME_KEY);
    if (isSchemeId(v)) return v;
    // Migrate legacy light/dark/auto-only prefs into a scheme id.
    const pref = getThemePref();
    return pref === "light" ? "hugo-light" : pref === "dark" ? "hugo-dark" : "auto";
  } catch {
    return "auto";
  }
}

function resolveScheme(id: ColorSchemeId): { schemeId: ColorSchemeId; dark: boolean } {
  if (id === "auto") {
    const dark = !!media?.matches;
    return { schemeId: dark ? "hugo-dark" : "hugo-light", dark };
  }
  const meta = COLOR_SCHEMES.find((s) => s.id === id) || COLOR_SCHEMES[1];
  return { schemeId: meta.id, dark: meta.mode === "dark" };
}

function applyScheme(id: ColorSchemeId) {
  const { schemeId, dark } = resolveScheme(id);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.scheme = schemeId;
  // Keep the native Windows/Linux title bar in sync (otherwise it stays white on dark UI).
  void import("./tauri").then(({ setWindowTheme }) => setWindowTheme(dark)).catch(() => {});
}

function applyPref(pref: ThemePref) {
  // Settings ▸ 浅色/深色/自动 maps onto the Hugo defaults (or system follow).
  const id: ColorSchemeId =
    pref === "light" ? "hugo-light" : pref === "dark" ? "hugo-dark" : "auto";
  applyScheme(id);
}

export function setThemePref(pref: ThemePref) {
  try {
    if (pref === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
    const id: ColorSchemeId =
      pref === "light" ? "hugo-light" : pref === "dark" ? "hugo-dark" : "auto";
    if (id === "auto") localStorage.setItem(SCHEME_KEY, "auto");
    else localStorage.setItem(SCHEME_KEY, id);
  } catch {
    /* private mode etc. — still applies for this session */
  }
  applyPref(pref);
  window.dispatchEvent(new CustomEvent(PREF_EVENT));
  window.dispatchEvent(new CustomEvent(SCHEME_EVENT));
}

export function setColorScheme(id: ColorSchemeId) {
  try {
    localStorage.setItem(SCHEME_KEY, id);
    // Keep the coarse pref in sync so Settings ▸ 主题 reflects the pick.
    if (id === "auto") localStorage.removeItem(KEY);
    else {
      const meta = COLOR_SCHEMES.find((s) => s.id === id);
      localStorage.setItem(KEY, meta?.mode === "dark" ? "dark" : "light");
    }
  } catch {
    /* best effort */
  }
  applyScheme(id);
  window.dispatchEvent(new CustomEvent(PREF_EVENT));
  window.dispatchEvent(new CustomEvent(SCHEME_EVENT));
}

/** Call once at startup: applies the stored scheme and follows OS appearance while in auto. */
export function initTheme() {
  applyScheme(getColorScheme());
  media?.addEventListener("change", () => {
    if (getColorScheme() === "auto") applyScheme("auto");
  });
}

/** The settings control's hook — stays in sync if the pref changes elsewhere. */
export function useThemePref(): [ThemePref, (p: ThemePref) => void] {
  const [pref, setPref] = useState<ThemePref>(getThemePref);
  useEffect(() => {
    const sync = () => setPref(getThemePref());
    window.addEventListener(PREF_EVENT, sync);
    return () => window.removeEventListener(PREF_EVENT, sync);
  }, []);
  return [pref, setThemePref];
}

export function useColorScheme(): [ColorSchemeId, (id: ColorSchemeId) => void] {
  const [scheme, setScheme] = useState<ColorSchemeId>(getColorScheme);
  useEffect(() => {
    const sync = () => setScheme(getColorScheme());
    window.addEventListener(SCHEME_EVENT, sync);
    window.addEventListener(PREF_EVENT, sync);
    return () => {
      window.removeEventListener(SCHEME_EVENT, sync);
      window.removeEventListener(PREF_EVENT, sync);
    };
  }, []);
  return [scheme, setColorScheme];
}
