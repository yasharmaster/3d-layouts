export type Vec3 = [number, number, number];

export interface TourKeyframe {
  /** Normalized timeline position in `[0, 1]`. */
  at: number;
  /** Camera position in ground-relative world metres (`y` above ground plane). */
  position: Vec3;
  /** Orbit look-at target in ground-relative world metres. */
  target: Vec3;
  /** Solar clock time in minutes since midnight `[0, 1439]`. */
  sunMinutes: number;
  /** Whether to widen distance on narrow/square viewports so full-site shots stay unclipped. */
  wideSiteFrame?: boolean;
}

export interface EvaluatedTourSample {
  position: Vec3;
  target: Vec3;
  sunMinutes: number;
}

export const CAMPUS_TOUR_DURATION_MS = 16_000;
export const GENERIC_ORBIT_TOUR_DURATION_MS = 10_000;

const MIME_CANDIDATES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
] as const;

/** Selects the best supported `MediaRecorder` video MIME type and matching file extension. */
export function pickSupportedVideoMimeType(
  isTypeSupported?: (mime: string) => boolean,
): { mimeType: string; extension: 'webm' | 'mp4' } {
  if (typeof isTypeSupported === 'function') {
    for (const candidate of MIME_CANDIDATES) {
      if (isTypeSupported(candidate)) {
        return {
          mimeType: candidate,
          extension: candidate.startsWith('video/mp4') ? 'mp4' : 'webm',
        };
      }
    }
  }
  return { mimeType: 'video/webm', extension: 'webm' };
}

/** Quintic C2 smoothstep (`6t^5 - 15t^4 + 10t^3`) so camera flights ease gently without jerk at waypoints. */
export function smootherStep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * c * (c * (c * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/**
 * Widens camera distance for narrow or `1:1` square viewports (`aspect < 1.38`) on full-campus shots
 * so all 8 towers, Eco-Park pond, and Clubhouse fit inside the frame without horizontal edge clipping.
 */
export function scaleCameraForAspect(position: Vec3, target: Vec3, aspect: number, wideSiteFrame: boolean): Vec3 {
  if (!wideSiteFrame) return position;
  const safeAspect = Number.isFinite(aspect) && aspect > 0.2 ? aspect : 1;
  const scale = Math.min(1.55, Math.max(1, 1.38 / safeAspect));
  if (scale <= 1.001) return position;
  return [
    target[0] + (position[0] - target[0]) * scale,
    target[1] + (position[1] - target[1]) * scale,
    target[2] + (position[2] - target[2]) * scale,
  ];
}

/**
 * Curated 16-second 5-beat campus tour timeline:
 * 1. Full-campus morning-to-afternoon winter-solstice shadow sweep (`07:45 -> 16:35`)
 * 2. Low flight across Eco-Park pond into Clubhouse & pools
 * 3. Arc across North Spine into Central Courtyard & floodlit sports courts
 * 4. High-altitude bird's-eye Master Plan overview (preserving 50° perspective without FOV snap)
 * 5. Return to golden-hour Full Campus hero frame (`16:05`)
 */
export function buildCampusTourKeyframes(): TourKeyframe[] {
  return [
    {
      at: 0.0,
      target: [-102, 13, -14],
      position: [-184, 198, 218],
      sunMinutes: 465, // 07:45 morning shadows
      wideSiteFrame: true,
    },
    {
      at: 0.26,
      target: [-96, 12, -12],
      position: [-122, 184, 232],
      sunMinutes: 995, // 16:35 long afternoon tower shadows
      wideSiteFrame: true,
    },
    {
      at: 0.44,
      target: [-210, 6, -42],
      position: [-292, 60, 26],
      sunMinutes: 615, // 10:15 crisp morning pond & clubhouse light
      wideSiteFrame: false,
    },
    {
      at: 0.57,
      target: [-182, 7, -48],
      position: [-244, 52, -56],
      sunMinutes: 735, // 12:15 overhead pool & clubhouse courtyard light
      wideSiteFrame: false,
    },
    {
      at: 0.72,
      target: [-26, 5, 46],
      position: [48, 66, 118],
      sunMinutes: 890, // 14:50 afternoon sports & courtyard light
      wideSiteFrame: false,
    },
    {
      at: 0.85,
      target: [-114, 2, -16],
      position: [-114, 308, 62],
      sunMinutes: 935, // 15:35 high bird's-eye Master Plan framing
      wideSiteFrame: true,
    },
    {
      at: 1.0,
      target: [-96, 12, -12],
      position: [-162, 192, 224],
      sunMinutes: 965, // 16:05 golden-hour Full Campus finale
      wideSiteFrame: true,
    },
  ];
}

/**
 * Evaluates a sorted `TourKeyframe[]` timeline at normalized progress `progress01` in `[0, 1]`,
 * offsetting ground-relative `y` coordinates by `yGroundM` and compensating for viewport `aspect`.
 */
export function evaluateTourTimelineAt(
  keyframes: readonly TourKeyframe[],
  progress01: number,
  opts: { yGroundM?: number; aspect?: number } = {},
): EvaluatedTourSample {
  if (keyframes.length === 0) {
    throw new Error('Tour timeline requires at least one keyframe');
  }
  const yGnd = opts.yGroundM ?? 0;
  const aspect = opts.aspect ?? 1.777;
  const p = Math.max(0, Math.min(1, progress01));

  let idx = 0;
  while (idx < keyframes.length - 2 && p > keyframes[idx + 1].at) {
    idx++;
  }

  const a = keyframes[idx];
  const b = keyframes[Math.min(keyframes.length - 1, idx + 1)];
  const span = Math.max(1e-6, b.at - a.at);
  const localT = a === b ? 0 : smootherStep01((p - a.at) / span);

  const posA = scaleCameraForAspect(a.position, a.target, aspect, Boolean(a.wideSiteFrame));
  const posB = scaleCameraForAspect(b.position, b.target, aspect, Boolean(b.wideSiteFrame));

  const rawPos = lerpVec3(posA, posB, localT);
  const rawTgt = lerpVec3(a.target, b.target, localT);

  return {
    position: [rawPos[0], yGnd + rawPos[1], rawPos[2]],
    target: [rawTgt[0], yGnd + rawTgt[1], rawTgt[2]],
    sunMinutes: Math.round(lerp(a.sunMinutes, b.sunMinutes, localT)),
  };
}

/** Builds a smooth 360-degree solar turntable around `center` for non-campus orbit views. */
export function evaluateOrbitTurntableAt(
  initialPos: Vec3,
  target: Vec3,
  progress01: number,
): EvaluatedTourSample {
  const p = Math.max(0, Math.min(1, progress01));
  const dx = initialPos[0] - target[0];
  const dz = initialPos[2] - target[2];
  const radius = Math.max(8, Math.hypot(dx, dz));
  const startAngle = Math.atan2(dx, dz);
  const angle = startAngle + p * Math.PI * 2;
  const sunMinutes = Math.round(480 + Math.sin(p * Math.PI) * 510);

  return {
    position: [target[0] + Math.sin(angle) * radius, initialPos[1], target[2] + Math.cos(angle) * radius],
    target: [...target],
    sunMinutes,
  };
}
