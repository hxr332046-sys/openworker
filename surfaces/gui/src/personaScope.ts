// A persona is "project-scoped" only when it's code-family: an explicit directory the user
// picks, sessions grouped by project in the sidebar. Everything else (knowledge, chat) runs on
// a transparent per-conversation scratch dir, with real folders added as roots when needed —
// no folder gate, ever. (The old workspace enum — git/project/deliverable/none — collapsed
// into family; owner decision 2026-07-03, UX-DECISIONS §16.)
import { BRAND_ASSISTANT } from "./brand";

export function isProjectScoped(p?: { workspace?: string; family?: string }): boolean {
  return p?.family === "code";
}

// Persona naming: product is Hugo; personas are an assistant family. Backend ids stay
// ("cowork", "code", …) — this file is display-only.

// Short label for the sidebar + top bar.
export function shortPersonaName(name?: string, id?: string): string {
  if (id === "cowork") return BRAND_ASSISTANT;
  const n = (name || id || "").trim();
  const stripped = n.replace(/\s*coworker$/i, "").trim() || n;
  if (/^code$/i.test(stripped)) return "代码";
  if (/^ops$/i.test(stripped)) return "运维";
  if (/^chat$/i.test(stripped)) return "聊天";
  return stripped;
}

// Full family name for the persona detail page.
export function fullPersonaName(name?: string, id?: string): string {
  if (id === "cowork") return `${BRAND_ASSISTANT}`;
  const n = (name || id || "").trim();
  if (id === "chat" || !n) return n || "聊天";
  const base = n.replace(/\s*coworker$/i, "").trim() || n;
  if (/^code$/i.test(base)) return "代码助手";
  if (/^ops$/i.test(base)) return "运维助手";
  return /助手$/.test(base) ? base : `${base}助手`;
}
