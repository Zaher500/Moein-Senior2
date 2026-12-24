import { useEffect, useState } from 'react';
import { SKELETON_AFTER_MS } from './stageMotion';

/** Once shown, the skeleton stays at least this long, so it is never a flash. */
const AT_LEAST_MS = 350;

/** True while the skeleton is on screen: only after a really slow load, and then not too briefly. */
export function useLateSkeleton(loading: boolean, key: number): boolean {
  const [shown, setShown] = useState<{ key: number; at: number } | null>(null);
  const visible = shown?.key === key;
  const at = visible ? shown.at : null;
  useEffect(() => {
    if (loading === (at !== null)) return;
    const timer = loading
      ? window.setTimeout(() => setShown({ key, at: Date.now() }), SKELETON_AFTER_MS)
      : window.setTimeout(() => setShown(null), Math.max(0, (at ?? 0) + AT_LEAST_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [loading, key, at]);
  return visible;
}
