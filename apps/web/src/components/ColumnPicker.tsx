import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { ColumnPrefs } from './useColumnPrefs';
import s from './ColumnPicker.module.css';

export interface PickerGroup {
  key: string;
  label: string;
  /** The group's accent (a CSS colour), shown on its heading. */
  color?: string;
  columns: { key: string; label: string }[];
}

/**
 * "Columns" button: a popover listing the table's columns under their groups, each with a
 * checkbox. A group's own checkbox shows or hides all of it. Locked columns stay ticked.
 */
export function ColumnPicker({ groups, prefs }: { groups: PickerGroup[]; prefs: ColumnPrefs }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const all = groups.flatMap((g) => g.columns);
  const shown = all.filter((c) => prefs.isVisible(c.key)).length;

  return (
    <div className={s.wrap} ref={box}>
      <button
        type="button"
        className={s.trigger}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M9 4v16M15 4v16" />
        </svg>
        Columns
        {shown < all.length && (
          <span className={s.count}>
            {shown}/{all.length}
          </span>
        )}
      </button>
      {open && (
        <div className={s.panel} role="dialog" aria-label="Show columns">
          {groups.map((g) => {
            const keys = g.columns.map((c) => c.key);
            const on = keys.filter((k) => prefs.isVisible(k)).length;
            const free = keys.filter((k) => !prefs.locked.includes(k));
            return (
              <fieldset
                key={g.key}
                className={s.group}
                style={g.color ? ({ '--group-color': g.color } as CSSProperties) : undefined}
              >
                <label className={s.groupHead}>
                  <input
                    type="checkbox"
                    checked={on === keys.length}
                    ref={(el) => {
                      if (el) el.indeterminate = on > 0 && on < keys.length;
                    }}
                    disabled={free.length === 0}
                    onChange={(e) => prefs.setMany(free, e.target.checked)}
                  />
                  {g.label}
                </label>
                {g.columns.map((c) => (
                  <label key={c.key} className={s.item}>
                    <input
                      type="checkbox"
                      checked={prefs.isVisible(c.key)}
                      disabled={prefs.locked.includes(c.key)}
                      onChange={() => prefs.toggle(c.key)}
                    />
                    {c.label}
                  </label>
                ))}
              </fieldset>
            );
          })}
          <button
            type="button"
            className={s.reset}
            disabled={prefs.isDefault}
            onClick={prefs.reset}
          >
            Reset to default
          </button>
        </div>
      )}
    </div>
  );
}
