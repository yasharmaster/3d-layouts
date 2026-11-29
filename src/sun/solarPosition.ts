/**
 * Solar position — NOAA "General Solar Position" algorithm (the NOAA Solar Calculator spreadsheet formulas,
 * after Jean Meeus, "Astronomical Algorithms"). Stated accuracy ≈ 0.01° for dates 1800–2100 (not counting
 * atmospheric refraction variability), far below anything visible in the model.
 *
 * All angles in degrees. Azimuth is clockwise from true north (0 = N, 90 = E, 180 = S, 270 = W).
 */

const rad = Math.PI / 180;
const deg = 180 / Math.PI;

export interface SolarPosition {
  /** Apparent elevation above the horizon, refraction-corrected (deg). */
  elevation: number;
  /** Geometric elevation, no refraction (deg). */
  elevationGeometric: number;
  /** Azimuth clockwise from true north (deg). */
  azimuth: number;
  /** Solar declination (deg). */
  declination: number;
  /** Equation of time (minutes). */
  equationOfTime: number;
  /** Hour angle (deg), negative before solar noon. */
  hourAngle: number;
}

/** Julian Day from a JS Date (UTC based). */
export function julianDay(date: Date): number {
  return date.getTime() / 86400000 + 2440587.5;
}

export function solarPosition(date: Date, latitude: number, longitude: number): SolarPosition {
  const jd = julianDay(date);
  const jc = (jd - 2451545) / 36525;

  const geomMeanLong = mod(280.46646 + jc * (36000.76983 + jc * 0.0003032), 360);
  const geomMeanAnom = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const eccent = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);
  const eqCtr =
    Math.sin(geomMeanAnom * rad) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) +
    Math.sin(2 * geomMeanAnom * rad) * (0.019993 - 0.000101 * jc) +
    Math.sin(3 * geomMeanAnom * rad) * 0.000289;
  const trueLong = geomMeanLong + eqCtr;
  const omega = 125.04 - 1934.136 * jc;
  const appLong = trueLong - 0.00569 - 0.00478 * Math.sin(omega * rad);
  const meanObliq = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
  const obliqCorr = meanObliq + 0.00256 * Math.cos(omega * rad);
  const declination = Math.asin(Math.sin(obliqCorr * rad) * Math.sin(appLong * rad)) * deg;

  const y = Math.tan((obliqCorr / 2) * rad) ** 2;
  const L = geomMeanLong * rad;
  const M = geomMeanAnom * rad;
  const equationOfTime =
    4 *
    deg *
    (y * Math.sin(2 * L) -
      2 * eccent * Math.sin(M) +
      4 * eccent * y * Math.sin(M) * Math.cos(2 * L) -
      0.5 * y * y * Math.sin(4 * L) -
      1.25 * eccent * eccent * Math.sin(2 * M));

  // minutes past UTC midnight
  const utcMinutes =
    date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60 + date.getUTCMilliseconds() / 60000;
  const trueSolarTime = mod(utcMinutes + equationOfTime + 4 * longitude, 1440);
  const hourAngle = trueSolarTime / 4 < 0 ? trueSolarTime / 4 + 180 : trueSolarTime / 4 - 180;

  const latR = latitude * rad;
  const decR = declination * rad;
  const cosZen = clamp(
    Math.sin(latR) * Math.sin(decR) + Math.cos(latR) * Math.cos(decR) * Math.cos(hourAngle * rad),
    -1,
    1,
  );
  const zenith = Math.acos(cosZen) * deg;
  const elevationGeometric = 90 - zenith;

  let azimuth: number;
  const denom = Math.cos(latR) * Math.sin(zenith * rad);
  if (Math.abs(denom) < 1e-12) {
    azimuth = 180;
  } else {
    const a = Math.acos(clamp((Math.sin(latR) * Math.cos(zenith * rad) - Math.sin(decR)) / denom, -1, 1)) * deg;
    azimuth = hourAngle > 0 ? mod(a + 180, 360) : mod(540 - a, 360);
  }

  return {
    elevation: elevationGeometric + refraction(elevationGeometric),
    elevationGeometric,
    azimuth,
    declination,
    equationOfTime,
    hourAngle,
  };
}

/** Atmospheric refraction correction (deg) per NOAA spreadsheet. */
export function refraction(elev: number): number {
  if (elev > 85) return 0;
  const te = Math.tan(elev * rad);
  let arcsec: number;
  if (elev > 5) arcsec = 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5;
  else if (elev > -0.575) arcsec = 1735 + elev * (-518.2 + elev * (103.4 + elev * (-12.79 + elev * 0.711)));
  else arcsec = -20.772 / te;
  return arcsec / 3600;
}

/**
 * Sunrise / sunset / solar noon for the local civil date containing `date`, found numerically
 * (sunrise/sunset = apparent upper limb on the horizon: geometric centre at −0.833°).
 */
export function sunTimes(
  date: Date,
  latitude: number,
  longitude: number,
  utcOffsetHours: number,
): { sunrise: Date | null; sunset: Date | null; solarNoon: Date; noonElevation: number } {
  const localMidnightUtc = localMidnight(date, utcOffsetHours);
  const at = (min: number) => new Date(localMidnightUtc + min * 60000);
  const elev = (min: number) => solarPosition(at(min), latitude, longitude).elevationGeometric + 0.833;
  // solar noon: maximise elevation by golden-section on [6h, 18h] local
  let a = 360,
    b = 1080;
  const g = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 60; i++) {
    const c = b - g * (b - a),
      d = a + g * (b - a);
    if (elev(c) > elev(d)) b = d;
    else a = c;
  }
  const noonMin = (a + b) / 2;
  const root = (lo: number, hi: number) => {
    let flo = elev(lo);
    const fhi = elev(hi);
    if (Math.sign(flo) === Math.sign(fhi)) return null;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      const fm = elev(mid);
      if (Math.sign(fm) === Math.sign(flo)) {
        lo = mid;
        flo = fm;
      } else hi = mid;
    }
    return at((lo + hi) / 2);
  };
  return {
    sunrise: root(0, noonMin),
    sunset: root(noonMin, 1440),
    solarNoon: at(noonMin),
    noonElevation: solarPosition(at(noonMin), latitude, longitude).elevation,
  };
}

/** UTC epoch ms of local midnight for the civil date of `date` in a fixed-offset zone. */
export function localMidnight(date: Date, utcOffsetHours: number): number {
  const offMs = utcOffsetHours * 3600000;
  const local = date.getTime() + offMs;
  return Math.floor(local / 86400000) * 86400000 - offMs;
}

/**
 * Unit vector pointing TOWARDS the sun in the apartment's plan frame
 * (x → plan right, y up, z → plan down), given the azimuth of "plan up".
 */
export function sunDirectionPlan(elevation: number, azimuth: number, planUpAzimuth: number): [number, number, number] {
  const a = (azimuth - planUpAzimuth) * rad;
  const e = elevation * rad;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
}

function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}
function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
