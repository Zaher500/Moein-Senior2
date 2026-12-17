import { describe, expect, it } from 'vitest';
import { iconPaths } from './iconPaths';

// Icon renders every path in viewBox "0 -960 960 960". A path drawn for another grid (the old
// 24 × 24 Material Icons files) is still valid SVG but shrinks to an invisible speck, so check
// that each path starts inside the 960-unit box.
describe('iconPaths', () => {
  it.each(Object.entries(iconPaths))('%s is drawn on the 960-unit grid', (_name, d) => {
    // A leading 'm' is absolute too: SVG treats the first moveto of a path as absolute.
    const start = d.match(/^[Mm]\s*(-?[\d.]+)[\s,]*(-?[\d.]+)/);
    expect(start, 'path should start with an absolute moveto').not.toBeNull();
    const [x, y] = [Number(start![1]), Number(start![2])];
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x).toBeLessThanOrEqual(960);
    expect(y).toBeGreaterThanOrEqual(-960);
    expect(y).toBeLessThanOrEqual(0);
  });
});
