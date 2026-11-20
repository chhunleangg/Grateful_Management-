import { useCallback, useState } from 'react';

const read = (key: string): string[] | null => {
  try {
    const raw = localStorage.getItem(key);
    const v: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : null;
  } catch {
    return null;
  }
};

/**
 * Which of a table's columns are hidden, remembered per browser (`storageKey`). Columns not
 * saved yet start from `defaultHidden`; `locked` columns can never be hidden.
 */
export function useColumnPrefs(
  storageKey: string,
  defaultHidden: readonly string[],
  locked: readonly string[] = [],
) {
  const [hidden, setHidden] = useState<Set<string>>(
    () => new Set(read(storageKey) ?? defaultHidden),
  );
  const save = useCallback(
    (next: Set<string>) => {
      setHidden(next);
      try {
        localStorage.setItem(storageKey, JSON.stringify([...next]));
      } catch {
        // Private window or blocked storage: the choice lasts until the page reloads.
      }
    },
    [storageKey],
  );
  const isVisible = (key: string) => locked.includes(key) || !hidden.has(key);
  const toggle = (key: string) => {
    if (locked.includes(key)) return;
    const next = new Set(hidden);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    save(next);
  };
  const setMany = (keys: string[], show: boolean) => {
    const next = new Set(hidden);
    for (const k of keys) {
      if (locked.includes(k)) continue;
      if (show) next.delete(k);
      else next.add(k);
    }
    save(next);
  };
  const reset = () => save(new Set(defaultHidden));
  const isDefault =
    hidden.size === defaultHidden.length && defaultHidden.every((k) => hidden.has(k));
  return { isVisible, toggle, setMany, reset, isDefault, locked };
}

export type ColumnPrefs = ReturnType<typeof useColumnPrefs>;
