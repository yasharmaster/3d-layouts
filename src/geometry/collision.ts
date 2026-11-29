import type { Collider } from '../core/Layer';

/**
 * Resolve a circle (player footprint) against axis-aligned plan rectangles.
 * Only colliders overlapping the vertical band [footY, headY] are considered.
 * Returns the corrected position. Pure function → unit tested.
 */
export function resolveCircle(
  x: number,
  z: number,
  radius: number,
  colliders: Collider[],
  footY = 0.3,
  headY = 1.75,
  iterations = 4,
): [number, number] {
  for (let it = 0; it < iterations; it++) {
    let moved = false;
    for (const c of colliders) {
      if (c.yMax <= footY || c.yMin >= headY) continue;
      const cx = Math.max(c.x0, Math.min(x, c.x1));
      const cz = Math.max(c.z0, Math.min(z, c.z1));
      const dx = x - cx,
        dz = z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= radius * radius) continue;
      if (d2 > 1e-12) {
        const d = Math.sqrt(d2);
        x = cx + (dx / d) * radius;
        z = cz + (dz / d) * radius;
      } else {
        // centre inside the box: push out along the axis of least penetration
        const pen = [x - c.x0 + radius, c.x1 - x + radius, z - c.z0 + radius, c.z1 - z + radius];
        const i = pen.indexOf(Math.min(...pen));
        if (i === 0) x = c.x0 - radius;
        else if (i === 1) x = c.x1 + radius;
        else if (i === 2) z = c.z0 - radius;
        else z = c.z1 + radius;
      }
      moved = true;
    }
    if (!moved) break;
  }
  return [x, z];
}

/** Even-odd point-in-polygon test on plan coordinates. */
export function pointInPolygon(x: number, z: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i],
      [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
