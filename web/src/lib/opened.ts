// Which collapsed boxes the user opened (#46). Like the zoom, this is how one person looks at the map, not part of it,
// so it is kept in the browser's local storage, per reviewed folder (ADR 0012).

const KEY = 'vugent.opened.';

/** The paths of the boxes opened in the reviewed folder `name`; none when storage is blocked or holds nonsense. */
export function loadOpened(name: string): Set<string> {
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(KEY + name) ?? '[]',
    );
    return new Set(
      Array.isArray(stored)
        ? stored.filter((path): path is string => typeof path === 'string')
        : [],
    );
  } catch {
    return new Set();
  }
}

/** Remembers the opened boxes of the reviewed folder `name`. */
export function rememberOpened(name: string, opened: ReadonlySet<string>) {
  try {
    if (opened.size === 0) {
      localStorage.removeItem(KEY + name);
    } else {
      localStorage.setItem(KEY + name, JSON.stringify([...opened].sort()));
    }
  } catch {
    // Not remembered, but the box still opens.
  }
}
