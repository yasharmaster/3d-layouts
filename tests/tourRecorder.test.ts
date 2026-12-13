import { describe, expect, it } from 'vitest';
import {
  CAMPUS_TOUR_DURATION_MS,
  buildCampusTourKeyframes,
  evaluateOrbitTurntableAt,
  evaluateTourTimelineAt,
  pickSupportedVideoMimeType,
  scaleCameraForAspect,
  smootherStep01,
} from '../src/ui/tourRecorder';
import { isOverheadTopPose } from '../src/ui/viewControlsMath';

describe('Choreographed 3D video tour timeline & MediaRecorder helpers', () => {
  it('prefers VP9/WebM when supported and falls back cleanly to MP4 or WebM', () => {
    expect(pickSupportedVideoMimeType((m) => m === 'video/webm;codecs=vp9')).toEqual({
      mimeType: 'video/webm;codecs=vp9',
      extension: 'webm',
    });
    expect(pickSupportedVideoMimeType((m) => m.startsWith('video/mp4'))).toEqual({
      mimeType: 'video/mp4;codecs=avc1.42E01E',
      extension: 'mp4',
    });
    expect(pickSupportedVideoMimeType(undefined)).toEqual({
      mimeType: 'video/webm',
      extension: 'webm',
    });
  });

  it('evaluates smooth C2 quintic easing monotonically between 0 and 1', () => {
    expect(smootherStep01(-0.5)).toBe(0);
    expect(smootherStep01(0)).toBe(0);
    expect(smootherStep01(0.5)).toBeCloseTo(0.5, 6);
    expect(smootherStep01(1)).toBe(1);
    expect(smootherStep01(1.5)).toBe(1);
    expect(smootherStep01(0.25)).toBeLessThan(0.25);
    expect(smootherStep01(0.75)).toBeGreaterThan(0.75);
  });

  it('widens wide-site frames on 1:1 square viewports while leaving widescreen 16:9 untouched', () => {
    const pos: [number, number, number] = [-165, 195, 225];
    const tgt: [number, number, number] = [-95, 12, -12];

    const wide16x9 = scaleCameraForAspect(pos, tgt, 16 / 9, true);
    expect(wide16x9).toEqual(pos);

    const square1x1 = scaleCameraForAspect(pos, tgt, 1.0, true);
    const dist16x9 = Math.hypot(wide16x9[0] - tgt[0], wide16x9[1] - tgt[1], wide16x9[2] - tgt[2]);
    const dist1x1 = Math.hypot(square1x1[0] - tgt[0], square1x1[1] - tgt[1], square1x1[2] - tgt[2]);
    expect(dist1x1 / dist16x9).toBeCloseTo(1.38, 3);

    // Close-up amenity shots remain unscaled even on 1:1 square
    expect(scaleCameraForAspect(pos, tgt, 1.0, false)).toEqual(pos);
  });

  it('keeps the entire 16s campus tour above ground and free of abrupt telephoto top-view FOV snaps', () => {
    expect(CAMPUS_TOUR_DURATION_MS).toBe(16_000);
    const kf = buildCampusTourKeyframes();
    expect(kf[0].at).toBe(0);
    expect(kf[kf.length - 1].at).toBe(1);

    for (let i = 0; i <= 160; i++) {
      const p = i / 160;
      const sample = evaluateTourTimelineAt(kf, p, { yGroundM: 0, aspect: 1.0 });
      expect(sample.position[1]).toBeGreaterThan(35);
      expect(sample.sunMinutes).toBeGreaterThanOrEqual(450);
      expect(sample.sunMinutes).toBeLessThanOrEqual(1020);
      // Must never flip into exact vertical overhead telephoto mode mid-flight
      expect(isOverheadTopPose(sample.position, sample.target)).toBe(false);
    }
  });

  it('completes a closed 360-degree solar turntable loop for generic orbit scenes', () => {
    const start = evaluateOrbitTurntableAt([20, 18, 25], [0, 2, 0], 0);
    const mid = evaluateOrbitTurntableAt([20, 18, 25], [0, 2, 0], 0.5);
    const end = evaluateOrbitTurntableAt([20, 18, 25], [0, 2, 0], 1);

    expect(end.position[0]).toBeCloseTo(start.position[0], 5);
    expect(end.position[2]).toBeCloseTo(start.position[2], 5);
    expect(mid.sunMinutes).toBeGreaterThan(start.sunMinutes);
  });
});
