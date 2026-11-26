import { fnv1a, type Rng } from '../sim/prng';

export type Precipitation = 'none' | 'drizzle' | 'rain' | 'heavy';

export interface Conditions {
  /** Local solar time in hours, 0..24 (e.g. 13.5). */
  timeOfDay: number;
  /** Day of year, 1..365, used for solar declination. */
  dayOfYear: number;
  /** Site latitude in degrees (default 48.2, Vienna / FSA area). */
  latitudeDeg: number;
  /** Sky cloud cover, 0 (clear) .. 1 (overcast). */
  cloudCover: number;
  precipitation: Precipitation;
  /** Surface water depth/coverage, 0 (dry) .. 1 (standing water). May be > 0 after rain stops. */
  trackWetness: number;
  /** Meteorological visibility [m], e.g. 20000 clear, 150 dense fog. */
  fogVisibilityM: number;
  /** Wind speed [m/s]. */
  windSpeed: number;
  /** Direction wind comes FROM [deg], 0 = +x, 90 = +y (left). */
  windDirDeg: number;
  /** Air temperature [°C]. */
  airTempC: number;
  /** Track surface temperature [°C]. */
  trackTempC: number;
}

export const DEFAULT_CONDITIONS: Conditions = {
  timeOfDay: 13.0,
  dayOfYear: 172,
  latitudeDeg: 48.2,
  cloudCover: 0.15,
  precipitation: 'none',
  trackWetness: 0,
  fogVisibilityM: 20000,
  windSpeed: 3.0,
  windDirDeg: 240,
  airTempC: 24,
  trackTempC: 34,
};

export interface ConditionPreset {
  id: string;
  label: string;
  conditions: Conditions;
}

export const CONDITION_PRESETS: ConditionPreset[] = [
  {
    id: 'sunny-noon',
    label: 'Sunny noon',
    conditions: { ...DEFAULT_CONDITIONS },
  },
  {
    id: 'overcast',
    label: 'Overcast',
    conditions: {
      ...DEFAULT_CONDITIONS,
      timeOfDay: 14.0,
      cloudCover: 0.85,
      fogVisibilityM: 12000,
      windSpeed: 4.5,
      airTempC: 19,
      trackTempC: 22,
    },
  },
  {
    id: 'golden-hour',
    label: 'Golden hour',
    conditions: {
      ...DEFAULT_CONDITIONS,
      timeOfDay: 19.35,
      cloudCover: 0.25,
      fogVisibilityM: 15000,
      windSpeed: 2.0,
      airTempC: 21,
      trackTempC: 25,
    },
  },
  {
    id: 'dusk',
    label: 'Dusk',
    conditions: {
      ...DEFAULT_CONDITIONS,
      timeOfDay: 20.3,
      cloudCover: 0.35,
      fogVisibilityM: 9000,
      windSpeed: 2.2,
      airTempC: 17,
      trackTempC: 19,
    },
  },
  {
    id: 'night',
    label: 'Night (floodlit)',
    conditions: {
      ...DEFAULT_CONDITIONS,
      timeOfDay: 23.0,
      cloudCover: 0.2,
      fogVisibilityM: 12000,
      windSpeed: 1.5,
      airTempC: 14,
      trackTempC: 15,
    },
  },
  {
    id: 'light-rain',
    label: 'Light rain',
    conditions: {
      ...DEFAULT_CONDITIONS,
      timeOfDay: 16.0,
      cloudCover: 0.88,
      precipitation: 'drizzle',
      trackWetness: 0.55,
      fogVisibilityM: 3500,
      windSpeed: 5.5,
      windDirDeg: 210,
      airTempC: 16,
      trackTempC: 16,
    },
  },
  {
    id: 'heavy-rain',
    label: 'Heavy rain',
    conditions: {
      ...DEFAULT_CONDITIONS,
      timeOfDay: 17.4,
      cloudCover: 0.98,
      precipitation: 'heavy',
      trackWetness: 1.0,
      fogVisibilityM: 900,
      windSpeed: 9.5,
      windDirDeg: 225,
      airTempC: 14,
      trackTempC: 14,
    },
  },
  {
    id: 'dense-fog',
    label: 'Dense fog',
    conditions: {
      ...DEFAULT_CONDITIONS,
      timeOfDay: 8.5,
      cloudCover: 0.78,
      precipitation: 'none',
      trackWetness: 0.2,
      fogVisibilityM: 150,
      windSpeed: 1.2,
      airTempC: 11,
      trackTempC: 12,
    },
  },
  {
    id: 'drying-track',
    label: 'Drying track',
    conditions: {
      ...DEFAULT_CONDITIONS,
      timeOfDay: 15.2,
      cloudCover: 0.45,
      precipitation: 'none',
      trackWetness: 0.4,
      fogVisibilityM: 14000,
      windSpeed: 4.0,
      airTempC: 20,
      trackTempC: 24,
    },
  },
];

const DEG = Math.PI / 180;

/**
 * Pure solar position approximation from local solar time, day of year, and latitude.
 * Returns solar elevation [-90..90 deg] and azimuth [0..360 deg, clockwise from north].
 */
export function sunPosition(c: Pick<Conditions, 'timeOfDay' | 'dayOfYear' | 'latitudeDeg'>): {
  elevationDeg: number;
  azimuthDeg: number;
} {
  const lat = Math.max(-89.9, Math.min(89.9, c.latitudeDeg)) * DEG;
  const decl = 23.44 * DEG * Math.sin(((2 * Math.PI) / 365) * (c.dayOfYear - 81));
  const hourAngle = (c.timeOfDay - 12) * 15 * DEG;

  const sinEl = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(hourAngle);
  const el = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  const cosEl = Math.cos(el);

  let az = 0;
  if (Math.abs(cosEl) > 1e-6) {
    const cosAz = (Math.sin(decl) - Math.sin(lat) * sinEl) / (Math.cos(lat) * cosEl);
    az = Math.acos(Math.max(-1, Math.min(1, cosAz)));
    if (Math.sin(hourAngle) > 0) az = 2 * Math.PI - az;
  }
  return {
    elevationDeg: el / DEG,
    azimuthDeg: ((az / DEG) % 360 + 360) % 360,
  };
}

/**
 * Tire-road friction multiplier from surface conditions.
 * Plausible defaults, tune with team data:
 *  - Dry (wetness 0): 1.00
 *  - Damp/wet (wetness 0.6): 0.72 (linear from 1.00)
 *  - Standing water (wetness 1.0): 0.55 (linear from 0.72)
 *  - Cold track (< 10 °C): additional x0.95
 */
export function gripScale(c: Pick<Conditions, 'trackWetness' | 'trackTempC'>): number {
  const w = Math.max(0, Math.min(1, c.trackWetness));
  const wetMul = w <= 0.6 ? 1.0 - (0.28 / 0.6) * w : 0.72 - (0.17 / 0.4) * (w - 0.6);
  const tempMul = c.trackTempC < 10 ? 0.95 : 1.0;
  return wetMul * tempMul;
}

/**
 * Deterministic domain-randomization sampler weighted toward realistic event mixes:
 * 55% dry, 25% damp/wet, 10% fog, 10% dusk/night.
 */
export function randomConditions(rng: Rng): Conditions {
  const bucket = rng.next();
  const dayOfYear = Math.floor(rng.range(110, 265));
  const latitudeDeg = DEFAULT_CONDITIONS.latitudeDeg;
  const windSpeed = +rng.range(0.5, 11).toFixed(1);
  const windDirDeg = Math.round(rng.range(0, 360));

  if (bucket < 0.55) {
    // Dry daytime
    const timeOfDay = +rng.range(9.0, 18.5).toFixed(2);
    const cloudCover = +rng.range(0.05, 0.75).toFixed(2);
    const trackWetness = rng.next() < 0.15 ? +rng.range(0.02, 0.15).toFixed(2) : 0;
    const airTempC = Math.round(rng.range(14, 31));
    const sunBonus = (1 - cloudCover) * 12;
    return {
      timeOfDay,
      dayOfYear,
      latitudeDeg,
      cloudCover,
      precipitation: 'none',
      trackWetness,
      fogVisibilityM: Math.round(rng.range(8000, 22000)),
      windSpeed,
      windDirDeg,
      airTempC,
      trackTempC: Math.round(airTempC + sunBonus),
    };
  }

  if (bucket < 0.8) {
    // Damp / wet / rain
    const timeOfDay = +rng.range(8.5, 19.0).toFixed(2);
    const pRoll = rng.next();
    let precipitation: Precipitation = 'rain';
    let trackWetness = 0.75;
    let cloudCover = 0.85;
    let fogVisibilityM = 3500;
    if (pRoll < 0.22) {
      // drying track after rain
      precipitation = 'none';
      trackWetness = +rng.range(0.25, 0.6).toFixed(2);
      cloudCover = +rng.range(0.35, 0.8).toFixed(2);
      fogVisibilityM = Math.round(rng.range(7000, 16000));
    } else if (pRoll < 0.58) {
      precipitation = 'drizzle';
      trackWetness = +rng.range(0.5, 0.7).toFixed(2);
      cloudCover = +rng.range(0.72, 0.95).toFixed(2);
      fogVisibilityM = Math.round(rng.range(2500, 7000));
    } else if (pRoll < 0.86) {
      precipitation = 'rain';
      trackWetness = +rng.range(0.65, 0.9).toFixed(2);
      cloudCover = +rng.range(0.82, 0.98).toFixed(2);
      fogVisibilityM = Math.round(rng.range(1200, 3500));
    } else {
      precipitation = 'heavy';
      trackWetness = +rng.range(0.85, 1.0).toFixed(2);
      cloudCover = +rng.range(0.92, 1.0).toFixed(2);
      fogVisibilityM = Math.round(rng.range(500, 1400));
    }
    const airTempC = Math.round(rng.range(9, 21));
    return {
      timeOfDay,
      dayOfYear,
      latitudeDeg,
      cloudCover,
      precipitation,
      trackWetness,
      fogVisibilityM,
      windSpeed,
      windDirDeg,
      airTempC,
      trackTempC: airTempC + (precipitation === 'none' ? 3 : 0),
    };
  }

  if (bucket < 0.9) {
    // Foggy morning / late afternoon
    const timeOfDay = rng.next() < 0.7 ? +rng.range(6.8, 10.5).toFixed(2) : +rng.range(16.5, 19.2).toFixed(2);
    const drizzle = rng.next() < 0.25;
    const airTempC = Math.round(rng.range(7, 16));
    return {
      timeOfDay,
      dayOfYear,
      latitudeDeg,
      cloudCover: +rng.range(0.7, 0.96).toFixed(2),
      precipitation: drizzle ? 'drizzle' : 'none',
      trackWetness: drizzle ? +rng.range(0.5, 0.7).toFixed(2) : +rng.range(0.1, 0.3).toFixed(2),
      fogVisibilityM: Math.round(rng.range(90, 420)),
      windSpeed: +rng.range(0.4, 3.0).toFixed(1),
      windDirDeg,
      airTempC,
      trackTempC: airTempC + 1,
    };
  }

  // Dusk / night
  const timeOfDay = rng.next() < 0.5 ? +rng.range(19.6, 21.2).toFixed(2) : +rng.range(21.5, 23.8).toFixed(2);
  const drizzle = rng.next() < 0.2;
  const airTempC = Math.round(rng.range(8, 19));
  return {
    timeOfDay,
    dayOfYear,
    latitudeDeg,
    cloudCover: drizzle ? +rng.range(0.75, 0.95).toFixed(2) : +rng.range(0.1, 0.55).toFixed(2),
    precipitation: drizzle ? 'drizzle' : 'none',
    trackWetness: drizzle ? +rng.range(0.5, 0.75).toFixed(2) : 0,
    fogVisibilityM: Math.round(rng.range(drizzle ? 2000 : 8000, 18000)),
    windSpeed,
    windDirDeg,
    airTempC,
    trackTempC: airTempC + 1,
  };
}

export function formatTimeOfDay(hours: number): string {
  const norm = ((hours % 24) + 24) % 24;
  let hh = Math.floor(norm);
  let mm = Math.round((norm - hh) * 60);
  if (mm === 60) {
    mm = 0;
    hh = (hh + 1) % 24;
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function conditionsLabel(c: Conditions): string {
  const sun = sunPosition(c);
  let sky: string;
  if (c.precipitation === 'heavy') sky = 'Heavy rain';
  else if (c.precipitation === 'rain') sky = 'Rain';
  else if (c.precipitation === 'drizzle') sky = 'Light rain';
  else if (c.fogVisibilityM < 400) sky = 'Dense fog';
  else if (c.fogVisibilityM < 1500) sky = 'Fog';
  else if (sun.elevationDeg < -4) sky = 'Night';
  else if (sun.elevationDeg < 5) sky = c.timeOfDay < 12 ? 'Dawn' : 'Dusk';
  else if (c.cloudCover >= 0.75) sky = 'Overcast';
  else if (c.cloudCover >= 0.35) sky = 'Partly cloudy';
  else sky = 'Sunny';

  const surface = c.trackWetness >= 0.75 ? 'standing water' : c.trackWetness >= 0.25 ? 'wet' : c.trackWetness > 0.04 ? 'damp' : 'dry';
  return `${sky} · ${formatTimeOfDay(c.timeOfDay)} · ${surface}`;
}

export function conditionsHash(c: Conditions): string {
  const canonical: Conditions = {
    timeOfDay: c.timeOfDay,
    dayOfYear: c.dayOfYear,
    latitudeDeg: c.latitudeDeg,
    cloudCover: c.cloudCover,
    precipitation: c.precipitation,
    trackWetness: c.trackWetness,
    fogVisibilityM: c.fogVisibilityM,
    windSpeed: c.windSpeed,
    windDirDeg: c.windDirDeg,
    airTempC: c.airTempC,
    trackTempC: c.trackTempC,
  };
  return fnv1a(JSON.stringify(canonical));
}
