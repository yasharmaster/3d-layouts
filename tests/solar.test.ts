import { describe, expect, it } from 'vitest';
import { solarPosition, sunTimes, sunDirectionPlan } from '../src/sun/solarPosition';
import { SITE } from '../src/config/building';

describe('NOAA solar position', () => {
  it('matches the NREL SPA reference case (Reda & Andreas 2004) within 0.1°', () => {
    // 17 Oct 2003 12:30:30 local (UTC−7) = 19:30:30 UTC, Golden CO. SPA: zenith 50.11162°, azimuth 194.34024°.
    const p = solarPosition(new Date(Date.UTC(2003, 9, 17, 19, 30, 30)), 39.742476, -105.1786);
    expect(Math.abs(90 - p.elevation - 50.11162)).toBeLessThan(0.1);
    expect(Math.abs(p.azimuth - 194.34024)).toBeLessThan(0.1);
  });

  it('gives the expected noon geometry at Tower E', () => {
    // At solar noon elevation (geometric) = 90 − |φ − δ|; check equinox-ish and solstice dates
    for (const iso of ['2026-03-20T12:00:00+05:30', '2026-06-21T12:00:00+05:30', '2026-12-21T12:00:00+05:30']) {
      const t = sunTimes(new Date(iso), SITE.latitude, SITE.longitude, SITE.utcOffsetHours);
      const p = solarPosition(t.solarNoon, SITE.latitude, SITE.longitude);
      expect(Math.abs(p.elevationGeometric - (90 - Math.abs(SITE.latitude - p.declination)))).toBeLessThan(0.02);
      // solar noon in IST lies between 12:03 and 12:33 (longitude offset +18.99 min ± equation of time)
      const minutes = (t.solarNoon.getTime() / 60000 + 330) % 1440;
      expect(minutes).toBeGreaterThan(12 * 60 + 2);
      expect(minutes).toBeLessThan(12 * 60 + 34);
    }
  });

  it('puts the noon sun north of the site in June and south in December', () => {
    const jun = sunTimes(new Date('2026-06-21T12:00:00+05:30'), SITE.latitude, SITE.longitude, 5.5);
    const dec = sunTimes(new Date('2026-12-21T12:00:00+05:30'), SITE.latitude, SITE.longitude, 5.5);
    const pj = solarPosition(jun.solarNoon, SITE.latitude, SITE.longitude);
    const pd = solarPosition(dec.solarNoon, SITE.latitude, SITE.longitude);
    expect(pj.azimuth < 10 || pj.azimuth > 350).toBe(true);
    expect(Math.abs(pd.azimuth - 180)).toBeLessThan(10);
    expect(Math.abs(pd.elevationGeometric - 53.67)).toBeLessThan(0.1);
    expect(Math.abs(pj.elevationGeometric - 79.45)).toBeLessThan(0.1);
  });

  it('converts azimuth into the plan frame', () => {
    // sun exactly at plan-up azimuth on the horizon → points to −z
    const [x, y, z] = sunDirectionPlan(0, 8.871, 8.871);
    expect(x).toBeCloseTo(0, 9);
    expect(y).toBeCloseTo(0, 9);
    expect(z).toBeCloseTo(-1, 9);
    // 90° clockwise from plan-up → plan right (+x)
    const [x2, , z2] = sunDirectionPlan(0, 98.871, 8.871);
    expect(x2).toBeCloseTo(1, 9);
    expect(z2).toBeCloseTo(0, 9);
  });
});
