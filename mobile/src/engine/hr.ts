import type { HrAnalysis, HrZones, WorkoutIntensity } from "../types";

export function getMaxHr(age: number): number {
  return Math.max(220 - (age || 30), 140);
}

export function classifyHrZone(bpm: number, maxHr: number): keyof HrZones {
  const pct = (bpm / maxHr) * 100;
  if (pct < 50) return "rest";
  if (pct < 60) return "warmup";
  if (pct < 70) return "fatBurn";
  if (pct < 85) return "cardio";
  return "peak";
}

export function analyzeHrReadings(
  readings: number[],
  age: number,
  restingBpm = 65
): HrAnalysis | null {
  const valid = readings.filter((r) => Number.isFinite(r) && r >= 30 && r <= 250);
  if (valid.length === 0) return null;

  const maxHr = getMaxHr(age);
  const zones: HrZones = { rest: 0, warmup: 0, fatBurn: 0, cardio: 0, peak: 0 };
  for (const bpm of valid) {
    zones[classifyHrZone(bpm, maxHr)] += 1;
  }

  const avgBpm =
    Math.round((valid.reduce((sum, n) => sum + n, 0) / valid.length) * 10) / 10;
  const minBpm = Math.min(...valid);
  const maxBpm = Math.max(...valid);

  const low = zones.rest + zones.warmup;
  const high = zones.cardio + zones.peak;
  const inferredIntensity: WorkoutIntensity = low >= Math.max(high, zones.fatBurn)
    ? "low" : zones.fatBurn >= high ? "medium" : "high";

  const hrr = Math.max(maxHr - Math.max(restingBpm, 40), 40);
  const exertionScore = Math.max(
    0,
    Math.min(100, Math.round(((avgBpm - restingBpm) / hrr) * 100))
  );
  const insight = Math.round(high / valid.length * 100) +
    "% of readings in cardio or peak. Estimated intensity is " + inferredIntensity + ".";

  return {
    avgBpm,
    minBpm,
    maxBpm,
    zones,
    inferredIntensity,
    exertionScore,
    insight,
  };
}

export function decodeHeartRate(bytes: Uint8Array): number | null {
  const wide = (bytes[0] & 1) !== 0;
  if (bytes.length < (wide ? 3 : 2)) return null;
  const bpm = bytes[1] + (wide ? bytes[2] * 256 : 0);
  return bpm >= 30 && bpm <= 250 ? bpm : null;
}
