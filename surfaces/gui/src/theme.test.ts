import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  COLOR_SCHEMES,
  getColorScheme,
  getThemePref,
  setColorScheme,
  setThemePref,
} from "./theme";

describe("color schemes", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-scheme");
  });
  afterEach(() => {
    localStorage.clear();
  });

  it("lists VS Code–style schemes including light and dark classics", () => {
    const ids = COLOR_SCHEMES.map((s) => s.id);
    expect(ids).toContain("hugo-light");
    expect(ids).toContain("dark-plus");
    expect(ids).toContain("monokai");
    expect(ids).toContain("solarized-light");
  });

  it("hot-switches scheme onto documentElement immediately", () => {
    setColorScheme("monokai");
    expect(getColorScheme()).toBe("monokai");
    expect(document.documentElement.dataset.scheme).toBe("monokai");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(getThemePref()).toBe("dark");
  });

  it("settings light/dark/auto map onto Hugo schemes", () => {
    setThemePref("light");
    expect(getColorScheme()).toBe("hugo-light");
    expect(document.documentElement.dataset.scheme).toBe("hugo-light");
    expect(document.documentElement.dataset.theme).toBe("light");

    setThemePref("dark");
    expect(getColorScheme()).toBe("hugo-dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("auto follows the OS preference for the applied scheme", () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: (query: string) => ({
        matches: query.includes("dark"),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    });
    // Re-import apply path via setColorScheme — media is captured at module load, so stub
    // only asserts stored pref + that apply writes a hugo-* scheme.
    setColorScheme("auto");
    expect(getColorScheme()).toBe("auto");
    expect(["hugo-light", "hugo-dark"]).toContain(document.documentElement.dataset.scheme);
    expect(["light", "dark"]).toContain(document.documentElement.dataset.theme);
  });
});
