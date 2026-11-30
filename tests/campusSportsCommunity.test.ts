import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import * as THREE from 'three';
import type { CampusSiteData } from '../src/core/types';
import type { LayoutConfig } from '../src/config/layoutConfig';
import { createCampusMaterials } from '../src/layers/site/amenities/sharedMaterials';
import { buildOutdoorGym, buildSportsCourtsGroup } from '../src/layers/site/amenities/sportsBuilders';
import {
  buildAmphitheatre,
  buildChildrensPlayArea,
  buildCognitivePlay,
  buildCommunityGathering,
  buildFlagPost,
  buildGazebos,
  buildLeisurePavilions,
  buildReflexologyWalkway,
  buildSeniorCitizenCourt,
  buildTotLot,
} from '../src/layers/site/amenities/communityAndPlayBuilders';

const site: CampusSiteData = JSON.parse(fs.readFileSync('public/layouts/bgsan-e-1625/site.json', 'utf8'));
const cfg: LayoutConfig = JSON.parse(fs.readFileSync('public/layouts/bgsan-e-1625/config.json', 'utf8'));
const yGnd = -48;

function assertFiniteGeometry(obj: THREE.Object3D, label: string): THREE.Box3 {
  let meshCount = 0;
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      meshCount++;
      const pos = child.geometry.getAttribute('position');
      expect(pos.count, `${label} mesh has vertices`).toBeGreaterThan(0);
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i)), `${label} finite X`).toBe(true);
        expect(Number.isFinite(pos.getY(i)), `${label} finite Y`).toBe(true);
        expect(Number.isFinite(pos.getZ(i)), `${label} finite Z`).toBe(true);
      }
    }
  });
  expect(meshCount, `${label} produced meshes`).toBeGreaterThan(0);
  const box = new THREE.Box3().setFromObject(obj);
  expect(box.isEmpty(), `${label} non-empty Box3`).toBe(false);
  return box;
}

describe('Phase 3: 3D sports courts & Outdoor Gym builders', () => {
  const mats = createCampusMaterials(cfg.exteriorPalette!);

  it('builds all 6 sports courts with realistic 3D enclosures, hoops, nets, cages, floodlights & Tennis-Basketball bleachers', () => {
    const group = buildSportsCourtsGroup(site.courts, yGnd, mats);
    assertFiniteGeometry(group, 'sports-courts');

    const byId = (id: string) => group.getObjectByName(`site:court:${id}`)!;

    // #17 Tennis Court: 8.0 m floodlight poles
    const tennisBox = assertFiniteGeometry(byId('tennis'), 'tennis');
    expect(tennisBox.max.y - yGnd).toBeGreaterThan(7.8);

    // #18 Basketball Court: 8.0 m floodlights + hoops >= 3.9 m
    const bballBox = assertFiniteGeometry(byId('basketball'), 'basketball');
    expect(bballBox.max.y - yGnd).toBeGreaterThan(7.8);

    // #19 Beach Volleyball Court: 3.6 m east ball-stop fence + 2.6 m net posts
    const bvBox = assertFiniteGeometry(byId('beach-volleyball'), 'beach-volleyball');
    expect(bvBox.max.y - yGnd).toBeGreaterThan(3.5);
    expect(bvBox.max.y - yGnd).toBeLessThan(4.5);

    // #20 Futsal Court: 4.5 m cage + 8.0 m floodlights
    const futsalBox = assertFiniteGeometry(byId('futsal'), 'futsal');
    expect(futsalBox.max.y - yGnd).toBeGreaterThan(7.8);

    // #22 Cricket Practice Nets: rotated ~-35.2° with 4.0 m practice cage
    const cricketObj = byId('cricket');
    expect(Math.abs(cricketObj.rotation.y)).toBeGreaterThan(0.5);
    const cricketBox = assertFiniteGeometry(cricketObj, 'cricket');
    expect(cricketBox.max.y - yGnd).toBeCloseTo(4.2, 0.3);

    // #25 Skating Rink: 1.1 m perimeter guardrail + south spectator terrace
    const skatingBox = assertFiniteGeometry(byId('skating'), 'skating');
    expect(skatingBox.max.y - yGnd).toBeGreaterThan(1.2);
    expect(skatingBox.max.y - yGnd).toBeLessThan(1.6);
  });

  it('builds #23 Outdoor Gym with 2.5 m calisthenics rig and rubberized pad', () => {
    const gym = site.amenities!.find((a) => a.number === 23)!;
    const grp = buildOutdoorGym(gym, yGnd, mats);
    const box = assertFiniteGeometry(grp, 'outdoor-gym');
    expect(box.max.y - yGnd).toBeGreaterThan(2.4);
    expect(box.max.y - yGnd).toBeLessThan(3.0);
  });
});

describe('Phase 3: 3D community, play & leisure builders', () => {
  const mats = createCampusMaterials(cfg.exteriorPalette!);
  const byNum = (n: number) => site.amenities!.find((a) => a.number === n)!;

  it('builds #15 Amphitheatre (5 stepped tiers + 3.6 m stage backdrop) and #14 Community Gathering', () => {
    const ampBox = assertFiniteGeometry(buildAmphitheatre(byNum(15), yGnd, mats), 'amphitheatre');
    expect(ampBox.max.y - yGnd).toBeGreaterThan(3.4);
    expect(ampBox.max.y - yGnd).toBeLessThan(4.2);

    const cgBox = assertFiniteGeometry(buildCommunityGathering(byNum(14), yGnd, mats), 'community-gathering');
    expect(cgBox.max.y - yGnd).toBeGreaterThan(3.8);
  });

  it('builds #16 Childrens Play Area, #11 Tot Lot, and #12 Cognitive Play Area cleanly', () => {
    const cpBox = assertFiniteGeometry(buildChildrensPlayArea(byNum(16), yGnd, mats), 'childrens-play');
    expect(cpBox.max.y - yGnd).toBeGreaterThan(4.0);

    const tlBox = assertFiniteGeometry(buildTotLot(byNum(11), yGnd, mats), 'tot-lot');
    expect(tlBox.max.y - yGnd).toBeGreaterThan(1.5);

    const cogBox = assertFiniteGeometry(buildCognitivePlay(byNum(12), yGnd, mats), 'cognitive-play');
    expect(cogBox.max.y - yGnd).toBeGreaterThan(1.6);
  });

  it('builds #13 Flag Post (~9.7 m mast), #7 Senior Court, #8 Reflexology, #9 Leisure Pavilions & all 3 #21 Gazebos', () => {
    const flagBox = assertFiniteGeometry(buildFlagPost(byNum(13), yGnd, mats), 'flag-post');
    expect(flagBox.max.y - yGnd).toBeGreaterThan(9.5);
    expect(flagBox.max.y - yGnd).toBeLessThan(10.5);

    const senBox = assertFiniteGeometry(buildSeniorCitizenCourt(byNum(7), yGnd, mats), 'senior-court');
    expect(senBox.max.y - yGnd).toBeGreaterThan(3.1);

    const refBox = assertFiniteGeometry(buildReflexologyWalkway(byNum(8), yGnd, mats), 'reflexology');
    expect(refBox.max.y - yGnd).toBeGreaterThan(0.95);

    const pavBox = assertFiniteGeometry(buildLeisurePavilions(byNum(9), yGnd, mats), 'leisure-pavilions');
    expect(pavBox.max.y - yGnd).toBeGreaterThan(3.2);
    // Covers full North Spine through H-D edge
    expect(pavBox.max.x - pavBox.min.x).toBeGreaterThan(70);

    const gzBox = assertFiniteGeometry(buildGazebos(byNum(21), yGnd, mats), 'gazebos');
    expect(gzBox.max.y - yGnd).toBeGreaterThan(3.8);
    // Spans from central courtyard (-61.5) to east of Beach Volleyball (+62)
    expect(gzBox.max.x - gzBox.min.x).toBeGreaterThan(120);
  });
});
