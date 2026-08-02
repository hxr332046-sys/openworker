import { useEffect, useRef, useState } from "react";
import { COLOR_SCHEMES, useColorScheme, type ColorSchemeId } from "../theme";
import { Icon } from "./Icon";

/** Topbar style button — opens a compact scheme menu for hot-switching backgrounds. */
export function ThemePicker() {
  const [scheme, setScheme] = useColorScheme();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  const pick = (id: ColorSchemeId) => {
    setScheme(id);
    setOpen(false);
  };

  return (
    <div className="relative" ref={rootRef} data-testid="theme-picker">
      <button
        type="button"
        className={"topbar-icon-btn" + (open ? " text-ink bg-paper" : "")}
        data-testid="theme-picker-btn"
        aria-label="风格选择"
        aria-haspopup="menu"
        aria-expanded={open}
        title="风格选择"
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="palette" size={16} />
      </button>
      {open && (
        <div
          className="absolute right-0 top-9 z-50 w-56 rounded-xl border border-line bg-panel shadow-xl py-1.5"
          role="menu"
          data-testid="theme-picker-menu"
        >
          <div className="px-3 pt-1 pb-1.5 text-[10.5px] uppercase tracking-[0.06em] text-faint font-semibold">
            风格
          </div>
          {COLOR_SCHEMES.map((s) => {
            const active = scheme === s.id;
            return (
              <button
                key={s.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                data-testid={`theme-scheme-${s.id}`}
                className={
                  "w-full flex items-center gap-2.5 px-3 py-1.5 text-[12.5px] text-left hover:bg-paper " +
                  (active ? "text-ink font-medium" : "text-ink")
                }
                onClick={() => pick(s.id)}
              >
                <span
                  className="w-5 h-5 rounded-md border border-line shrink-0 overflow-hidden flex"
                  aria-hidden
                >
                  <span className="flex-1" style={{ background: s.swatch[0] }} />
                  <span className="w-2" style={{ background: s.swatch[1] }} />
                </span>
                <span className="flex-1 truncate">{s.label}</span>
                {active && <span className="text-accent text-[12px]">✓</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
