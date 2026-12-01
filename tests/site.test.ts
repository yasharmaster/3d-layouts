import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import type { ApartmentData, CampusSiteData, HostTowerOverlay, PlanRect } from '../src/core/types';
import { pointInPolygon } from '../src/geometry/collision';
import { buildSiteOccluders, towerRoofY, groundY, ROOF_PARAPET_M } from '../src/geometry/siteOccluders';
import { buildShellBoxes } from '../src/geometry/shell';
import { buildExteriorFaceStrips } from '../src/geometry/exteriorFaces';
import type { LayoutConfig } from '../src/config/layoutConfig';
import { computeSunHours, isSunlit } from '../src/sun/sunHours';
import { sunDirectionPlan } from '../src/sun/solarPosition';
import { SITE } from '../src/config/building';
import { CEILING_HEIGHT_M } from '../src/config/levels';
import { mergeHostTowerOverlay } from '../src/ui/campusExplorerState';

const apt: ApartmentData = JSON.parse(fs.readFileSync('public/layouts/bgsan-e-1625/apartment.json', 'utf8'));
const campusSite: CampusSiteData = JSON.parse(fs.readFileSync('public/layouts/bgsan/site.json', 'utf8'));
const hostOverlay: HostTowerOverlay = JSON.parse(fs.readFileSync('public/layouts/bgsan-e-1625/host-tower.json', 'utf8'));
const site: CampusSiteData = mergeHostTowerOverlay(campusSite, hostOverlay);

function polygonArea(pts: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i],
      q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

describe('Phase 4 site geometry & calibration', () => {
  it('reproduces the Sanction Plan total site area (60,399.33 m²) within 0.05 %', () => {
    const area = polygonArea(site.siteBoundary);
    expect(Math.abs(area - 60399.33) / 60399.33).toBeLessThan(0.0005);
  });

  it('has all 6 tower structures (8 residential towers A–H) as closed single-loop outlines', () => {
    expect(site.towers.map((t) => t.id)).toEqual(['T-E', 'T-A', 'T-BC', 'T-D', 'T-H', 'T-FG']);
    for (const t of site.towers) {
      expect(t.polygons).toHaveLength(1);
      expect(t.polygons[0].length).toBeGreaterThanOrEqual(4);
    }
  });

  it('matches Tower E Sanction Plan typical-floor built-up area (898.18 m²) within 0.5 %', () => {
    const te = site.towers.find((t) => t.id === 'T-E')!;
    expect(Math.abs(te.areaM2 - 898.18) / 898.18).toBeLessThan(0.005);
  });

  it('keeps Tower E Floor-16 neighbour massing strictly clear of all E-1625 rooms & windows', () => {
    const te = site.towers.find((t) => t.id === 'T-E')!;
    for (const b of te.hostFloor!.boxes) {
      for (const r of apt.rooms) {
        const ox = Math.min(b.x1, r.x1) - Math.max(b.x0, r.x0);
        const oz = Math.min(b.z1, r.z1) - Math.max(b.z0, r.z0);
        expect(ox > 0.001 && oz > 0.001, `Floor-16 box overlaps room ${r.id}`).toBe(false);
      }
      for (const o of apt.openings) {
        if (o.id === 'D-MAIN') continue;
        const ox = Math.min(b.x1, o.x1) - Math.max(b.x0, o.x0);
        const oz = Math.min(b.z1, o.z1) - Math.max(b.z0, o.z0);
        expect(ox > 0.001 && oz > 0.001, `Floor-16 box blocks opening ${o.id}`).toBe(false);
      }
    }
  });

  it('matches Sanction Plan inter-tower separations within CAD quantisation', () => {
    const boxRange = (id: string) => {
      const t = site.towers.find((x) => x.id === id)!;
      return {
        x0: Math.min(...t.boxes.map((b) => b.x0)),
        x1: Math.max(...t.boxes.map((b) => b.x1)),
        z0: Math.min(...t.boxes.map((b) => b.z0)),
        z1: Math.max(...t.boxes.map((b) => b.z1)),
      };
    };
    const e = boxRange('T-E'),
      d = boxRange('T-D'),
      bc = boxRange('T-BC'),
      h = boxRange('T-H'),
      fg = boxRange('T-FG');
    expect(Math.abs(d.x0 - h.x1 - 45.46)).toBeLessThan(1.0); // H to D = 45.46 m
    expect(Math.abs(d.z0 - bc.z1 - 16.0)).toBeLessThan(1.0); // BC to D = 16.00 m
    expect(Math.abs(e.z0 - d.z1 - 16.3)).toBeLessThan(1.2); // D to E = 16.30 m (chajja vs plinth)
    expect(e.x0 - fg.x1).toBeGreaterThan(66); // FG to E courtyard ~67–70 m
    // Nothing built east of Tower E -> unobstructed East Balcony view
    for (const t of site.towers) {
      if (t.id === 'T-E' || t.id === 'T-D') continue;
      expect(Math.max(...t.boxes.map((b) => b.x1))).toBeLessThan(e.x1);
    }
  });

  it('rescales tower roof & ground levels cleanly when floorToFloor changes (3.00 -> 3.15 m)', () => {
    expect(groundY({ floorNumber: 16, floorToFloor: 3.0, groundFloorHeight: 3.0 })).toBeCloseTo(-48.0, 6);
    expect(groundY({ floorNumber: 16, floorToFloor: 3.15, groundFloorHeight: 3.0 })).toBeCloseTo(-50.25, 6);
    expect(towerRoofY(27, { floorNumber: 16, floorToFloor: 3.0, groundFloorHeight: 3.0, includeParapet: false })).toBeCloseTo(36.0, 6);
    expect(towerRoofY(27, { floorNumber: 16, floorToFloor: 3.15, groundFloorHeight: 3.0, includeParapet: false })).toBeCloseTo(37.8, 6);
    expect(towerRoofY(27, { floorNumber: 16, floorToFloor: 3.0, groundFloorHeight: 3.0, includeParapet: true })).toBeCloseTo(36.0 + ROOF_PARAPET_M, 6);
  });
});

describe('Phase 4 tower shadow & sun-hours physics', () => {
  const shellBoxes = buildShellBoxes(apt).filter((b) => b.occlude).map((b) => ({ min: b.min, max: b.max }));
  const siteBoxes = buildSiteOccluders(site, apt);
  const allBoxes = [...shellBoxes, ...siteBoxes];
  const slabs = [{ y: CEILING_HEIGHT_M, polygon: apt.outline }];
  const planUp = apt.source.planNorthArrowDeg;

  it('Tower D blocks low northern sun (< 60°) on the North Balcony while East Balcony sees unobstructed eastern morning sun', () => {
    const northBalPt: [number, number, number] = [8.2, 0.02, -0.2];
    const eastBalPt: [number, number, number] = [9.2, 0.02, 9.8];

    // Due plan-up (azimuth = planUp ≈ 8.9° N) at 40° elevation: blocked by Tower D (17.4 m away, 37.2 m taller -> ~65°)
    const lowNorth = sunDirectionPlan(40, planUp, planUp);
    expect(isSunlit(northBalPt, lowNorth, shellBoxes, slabs)).toBe(true); // unblocked without Tower D
    expect(isSunlit(northBalPt, lowNorth, allBoxes, slabs)).toBe(false); // blocked by Tower D!

    // Morning sun due east-southeast (azimuth 100°, elevation 25°): unobstructed on East Balcony
    const morningEast = sunDirectionPlan(25, 100, planUp);
    expect(isSunlit(eastBalPt, morningEast, allBoxes, slabs)).toBe(true);
  });

  it('reduces June 21 sun-hours on the North Balcony when Tower D & Tower E shadows are included', () => {
    const balN = apt.rooms.find((r) => r.id === 'BALN')!;
    const samples = [{ x: (balN.x0 + balN.x1) / 2, z: (balN.z0 + balN.z1) / 2, region: 0 }];
    const jun21 = new Date('2026-06-21T12:00:00+05:30');
    const bare = computeSunHours(jun21, SITE, planUp, samples, shellBoxes, slabs, 10);
    const withSite = computeSunHours(jun21, SITE, planUp, samples, allBoxes, slabs, 10);
    expect(withSite.hours[0]).toBeGreaterThan(1.5); // still gets morning ENE + high midday sun over Tower D
    expect(withSite.hours[0]).toBeLessThan(bare.hours[0] - 1.0); // late-afternoon WNW sun blocked by Tower D & Tower E
  });
});

describe('Brigade Sanctuary exterior palette & unit exterior cladding', () => {
  const cfg: LayoutConfig = JSON.parse(fs.readFileSync('public/layouts/bgsan-e-1625/config.json', 'utf8'));

  it('configures the Brigade Sanctuary warm sandstone + terracotta + bronze exterior palette on bgsan-e-1625', () => {
    expect(cfg.exteriorPalette).toBeDefined();
    for (const val of Object.values(cfg.exteriorPalette!)) {
      expect(val).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('extracts exterior wall & balcony faces for E-1625 without ever painting into indoor rooms', () => {
    const boxes = buildShellBoxes(apt, cfg.building);
    const strips = buildExteriorFaceStrips(apt, boxes);
    expect(strips.length).toBeGreaterThan(20);
    expect(strips.some((s) => s.tone === 'primary')).toBe(true);
    expect(strips.some((s) => s.tone === 'accent')).toBe(true);

    const indoorRooms = apt.rooms.filter((r) => r.type !== 'balcony' && r.type !== 'porch');
    for (const s of strips) {
      const mid = (s.a0 + s.a1) / 2;
      const eps = 0.05;
      const tx = s.side === 'W' ? s.pos - eps : s.side === 'E' ? s.pos + eps : mid;
      const tz = s.side === 'N' ? s.pos - eps : s.side === 'S' ? s.pos + eps : mid;
      for (const r of indoorRooms) {
        const insideIndoor = tx > r.x0 + 1e-3 && tx < r.x1 - 1e-3 && tz > r.z0 + 1e-3 && tz < r.z1 - 1e-3;
        expect(insideIndoor, `Exterior strip (${s.side} at ${s.pos.toFixed(2)}) faces into indoor room ${r.id}`).toBe(false);
      }
    }
  });
});

function rectsOverlap(a: PlanRect, b: PlanRect): boolean {
  const ox = Math.min(Math.max(a.x0, a.x1), Math.max(b.x0, b.x1)) - Math.max(Math.min(a.x0, a.x1), Math.min(b.x0, b.x1));
  const oz = Math.min(Math.max(a.z0, a.z1), Math.max(b.z0, b.z1)) - Math.max(Math.min(a.z0, a.z1), Math.min(b.z0, b.z1));
  return ox > 0.05 && oz > 0.05;
}

describe('Campus Master Plan amenities schema & spatial calibration (Phase 1)', () => {
  const amenities = site.amenities ?? [];
  const parkingClusters = site.parkingClusters ?? [];
  const serviceYards = site.serviceYards ?? [];
  const walkways = site.walkways ?? [];

  it('covers every Master Plan Legend number 1..31 exactly once across amenities and courts', () => {
    const nums = [
      ...amenities.map((a) => a.number),
      ...site.courts.map((c) => c.number).filter((n): n is number => typeof n === 'number'),
    ].sort((a, b) => a - b);
    expect(nums).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));
  });

  it('places Beach Volleyball (#19) east of Futsal (#20), Cricket Nets (#22) diagonally south of Tennis (#17), and Skating Rink (#25) south of Tower E', () => {
    const futsal = site.courts.find((c) => c.kind === 'futsal')!;
    const bv = site.courts.find((c) => c.kind === 'beach-volleyball')!;
    const tennis = site.courts.find((c) => c.kind === 'tennis')!;
    const cricket = site.courts.find((c) => c.kind === 'cricket')!;
    const skating = site.courts.find((c) => c.kind === 'skating')!;
    const towerE = site.towers.find((t) => t.id === 'T-E')!;
    const towerEZMax = Math.max(...towerE.boxes.map((b) => b.z1));

    expect(futsal.number).toBe(20);
    expect(bv.number).toBe(19);
    expect(bv.x0).toBeGreaterThan(futsal.x1);

    expect(tennis.number).toBe(17);
    expect(cricket.number).toBe(22);
    expect(cricket.z0).toBeGreaterThan(tennis.z1);
    expect(Math.abs(cricket.rotationDeg ?? 0)).toBeGreaterThan(20);

    expect(skating.number).toBe(25);
    expect(skating.z0).toBeGreaterThan(towerEZMax);
  });

  it('includes Clubhouse Kid Pool, outdoor café terrace, rooftop Party Terrace, parking clusters, service yards, and walkways', () => {
    expect(site.clubhouse.kidsPool).toBeDefined();
    expect(site.clubhouse.partyTerrace).toBeDefined();
    expect(site.clubhouse.verandaPolygons?.length).toBeGreaterThanOrEqual(2);
    expect(parkingClusters.length).toBeGreaterThanOrEqual(15);
    expect(parkingClusters.reduce((sum, c) => sum + c.stalls, 0)).toBeGreaterThan(100);
    expect(serviceYards.length).toBeGreaterThanOrEqual(4);
    expect(walkways.length).toBeGreaterThanOrEqual(4);
  });

  it('keeps every amenity, court, parking cluster, and service yard inside siteBoundary and clear of Towers A–H & Clubhouse', () => {
    const buildings: { name: string; rect: PlanRect }[] = [
      ...site.towers.flatMap((t) => t.boxes.map((rect) => ({ name: t.name, rect }))),
      ...site.clubhouse.boxes.map((rect) => ({ name: site.clubhouse.name, rect })),
    ];

    for (const a of amenities) {
      expect(pointInPolygon(a.labelAt[0], a.labelAt[1], site.siteBoundary), `Amenity #${a.number} ${a.name} labelAt outside siteBoundary`).toBe(true);
      if (a.rect) {
        expect(a.rect.x1).toBeGreaterThan(a.rect.x0);
        expect(a.rect.z1).toBeGreaterThan(a.rect.z0);
        for (const b of buildings) {
          expect(rectsOverlap(a.rect, b.rect), `Amenity #${a.number} ${a.name} overlaps ${b.name}`).toBe(false);
        }
      }
      if (a.cameraFrame) {
        expect(a.cameraFrame.position[1]).toBeGreaterThan(a.cameraFrame.target[1]);
        expect(a.cameraFrame.position.every(Number.isFinite)).toBe(true);
      }
    }

    for (const c of site.courts) {
      const cx = (c.x0 + c.x1) / 2;
      const cz = (c.z0 + c.z1) / 2;
      expect(pointInPolygon(cx, cz, site.siteBoundary), `Court ${c.name} center outside siteBoundary`).toBe(true);
      for (const b of buildings) {
        expect(rectsOverlap(c, b.rect), `Court ${c.name} overlaps ${b.name}`).toBe(false);
      }
    }

    for (const p of parkingClusters) {
      expect(p.stalls).toBeGreaterThanOrEqual(1);
      for (const b of buildings) {
        expect(rectsOverlap(p, b.rect), `Parking ${p.id} overlaps ${b.name}`).toBe(false);
      }
    }

    for (const s of serviceYards) {
      for (const b of buildings) {
        expect(rectsOverlap(s, b.rect), `Service yard ${s.id} overlaps ${b.name}`).toBe(false);
      }
    }
  });
});
