import { useState } from 'react';

interface Seen {
  key: string | null;
  present: ReadonlySet<string>;
  added: ReadonlySet<string>;
}

/**
 * Items that appeared in a list after it was first shown (a new course, an uploaded lecture, a
 * lecture brought back by Undo), so only they get the enter animation. The first list (from the
 * server or the cache) never animates. `ids` undefined = the list is not loaded yet.
 */
export function useAddedIds(ids: readonly string[] | undefined): ReadonlySet<string> {
  const key = ids ? ids.join('\n') : null;
  const [seen, setSeen] = useState<Seen>(() => ({ key, present: new Set(ids), added: new Set() }));
  if (key === seen.key) return seen.added;

  // The list changed: derive the new state during render (React re-renders at once).
  const present = new Set(ids);
  const added = new Set<string>();
  if (seen.key !== null) {
    for (const id of present) if (seen.added.has(id) || !seen.present.has(id)) added.add(id);
  }
  const next = { key, present, added };
  setSeen(next);
  return next.added;
}
