import { describe, expect, it } from 'vitest';
import { createAssetResolvers, resolveRootBaseUrl } from '../src/config/layoutConfig';
import { isSunlit } from '../src/sun/sunHours';

describe('Multi-layout asset URL resolution', () => {
  it('resolves root, layout, and shared URLs identically with or without trailing slash', () => {
    const cases = [
      'https://yasharmaster.github.io/3d-layouts/bgsan-e-1625/',
      'https://yasharmaster.github.io/3d-layouts/bgsan-e-1625',
      'https://yasharmaster.github.io/3d-layouts/bgsan-e-1625/index.html',
      'https://yasharmaster.github.io/3d-layouts/bgsan-e-1625/#m=w&x=5&z=9',
    ];
    for (const href of cases) {
      const root = resolveRootBaseUrl(href, 'bgsan-e-1625');
      expect(root.href).toBe('https://yasharmaster.github.io/3d-layouts/');
      const r = createAssetResolvers(href, 'bgsan-e-1625');
      expect(r.layoutUrl('config.json').href).toBe('https://yasharmaster.github.io/3d-layouts/layouts/bgsan-e-1625/config.json');
      expect(r.sharedUrl('interiors/catalog.json').href).toBe('https://yasharmaster.github.io/3d-layouts/shared/interiors/catalog.json');
    }
  });

  it('resolves local Vite dev URLs cleanly', () => {
    const r = createAssetResolvers('http://localhost:5173/jaipur-26x46-west-facing/', 'jaipur-26x46-west-facing');
    expect(r.hubUrl).toBe('http://localhost:5173/');
    expect(r.layoutUrl('apartment.json').href).toBe('http://localhost:5173/layouts/jaipur-26x46-west-facing/apartment.json');
    expect(r.sharedUrl('interiors/catalog.json').href).toBe('http://localhost:5173/shared/interiors/catalog.json');
  });
});

describe('Roof-slab OTS cutouts in sun-hours ray caster', () => {
  it('lets sunlight pass through an OTS cutout hole while solid roof blocks adjacent points', () => {
    const slab = {
      y: 3.2,
      polygon: [
        [0, 0],
        [8, 0],
        [8, 14],
        [0, 14],
      ] as [number, number][],
      holes: [
        [
          [5, 0],
          [7, 0],
          [7, 2],
          [5, 2],
        ] as [number, number][],
      ],
    };
    const zenith: [number, number, number] = [0, 1, 0];
    // Inside solid roof → blocked
    expect(isSunlit([2, 0.02, 5], zenith, [], [slab])).toBe(false);
    // Directly under OTS cutout → sunlit!
    expect(isSunlit([6, 0.02, 1], zenith, [], [slab])).toBe(true);
  });
});
