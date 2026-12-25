import * as SQLite from "expo-sqlite";
import { todayIsoDate } from "../engine/tdee";
import type {
  DailyActivity,
  MealExample,
  MealRecord,
  ReportDay,
  MealSlot,
  SelectedMealItem,
  UserProfile,
  WorkoutIntensity,
} from "../types";
import { sumMacroTotals } from "../engine/nutrition";

const DB_NAME = "anavrin_mobile.db";

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export const DEFAULT_PROFILE: UserProfile = {
  name: "Athlete",
  goal: "Maintain",
  age: 0,
  sex: "unspecified",
  heightCm: 0,
  weightKg: 0,
  restingBpm: 65,
};

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = SQLite.openDatabaseAsync(DB_NAME).then(async (db) => {
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS profile (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          name TEXT NOT NULL,
          age INTEGER NOT NULL,
          sex TEXT NOT NULL,
          height_cm REAL NOT NULL,
          weight_kg REAL NOT NULL,
          resting_bpm INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS meals (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          date TEXT NOT NULL,
          slot TEXT NOT NULL,
          items_json TEXT NOT NULL,
          calories INTEGER NOT NULL,
          protein_g REAL NOT NULL,
          carbs_g REAL NOT NULL,
          fat_g REAL NOT NULL,
          photo_uri TEXT,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS daily_activity (
          date TEXT PRIMARY KEY,
          steps INTEGER NOT NULL,
          workout_intensity TEXT NOT NULL,
          workout_notes TEXT NOT NULL,
          hr_avg_bpm REAL,
          hr_recovery INTEGER,
          updated_at TEXT NOT NULL
        );
      `);
      const columns = await db.getAllAsync<{ name: string }>("PRAGMA table_info(meals)");
      if (!columns.some((column) => column.name === "feature_version")) {
        await db.execAsync(`
          BEGIN;
          ALTER TABLE meals ADD COLUMN feature_version TEXT;
          ALTER TABLE meals ADD COLUMN photo_features BLOB;
          COMMIT;
        `);
      }
      const profile = await db.getAllAsync<{ name: string }>("PRAGMA table_info(profile)");
      if (!profile.some(c => c.name === "goal")) {
        await db.execAsync("ALTER TABLE profile ADD COLUMN goal TEXT NOT NULL DEFAULT 'Maintain'");
      }
      const activity = await db.getAllAsync<{ name: string }>("PRAGMA table_info(daily_activity)");
      if (!activity.some(c => c.name === "hr_readings")) {
        await db.execAsync("ALTER TABLE daily_activity ADD COLUMN hr_readings TEXT");
      }
      await db.execAsync("CREATE INDEX IF NOT EXISTS meal_days ON meals(date)");
      return db;
    }).catch(error => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise;
}

export async function loadProfile(): Promise<UserProfile> {
  const db = await getDb();
  const row = await db.getFirstAsync<{
    name: string;
    age: number;
    sex: string;
    height_cm: number;
    weight_kg: number;
    resting_bpm: number;
    goal: UserProfile["goal"];
  }>("SELECT * FROM profile WHERE id = 1");

  if (!row) return DEFAULT_PROFILE;
  return {
    name: row.name,
    goal: row.goal,
    age: row.age,
    sex: (row.sex as UserProfile["sex"]) || "unspecified",
    heightCm: row.height_cm,
    weightKg: row.weight_kg,
    restingBpm: row.resting_bpm,
  };
}

export async function saveProfile(profile: UserProfile): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO profile (id, name, age, sex, height_cm, weight_kg, resting_bpm, goal)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       age = excluded.age,
       sex = excluded.sex,
       height_cm = excluded.height_cm,
       weight_kg = excluded.weight_kg,
       goal = excluded.goal,
       resting_bpm = excluded.resting_bpm`,
    profile.name,
    profile.age,
    profile.sex,
    profile.heightCm,
    profile.weightKg,
    profile.restingBpm,
    profile.goal
  );
}

export async function loadMealsForDate(date = todayIsoDate()): Promise<MealRecord[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    id: number;
    date: string;
    slot: string;
    items_json: string;
    calories: number;
    protein_g: number;
    carbs_g: number;
    fat_g: number;
    photo_uri: string | null;
    created_at: string;
  }>(`SELECT id, date, slot, items_json, calories, protein_g, carbs_g, fat_g, photo_uri, created_at
      FROM meals WHERE date = ? ORDER BY id DESC`, date);

  return rows.map((r) => ({
    id: r.id,
    date: r.date,
    slot: r.slot as MealSlot,
    items: JSON.parse(r.items_json) as SelectedMealItem[],
    totals: {
      calories: r.calories,
      proteinG: r.protein_g,
      carbsG: r.carbs_g,
      fatG: r.fat_g,
    },
    photoUri: r.photo_uri,
    createdAt: r.created_at,
  }));
}

export async function loadMealExamples(version: string) {
  const db = await getDb();
  const rows = await db.getAllAsync<{ items_json: string; photo_features: Uint8Array }>(
    `SELECT items_json, photo_features FROM meals
     WHERE feature_version = ? AND photo_features IS NOT NULL ORDER BY id DESC LIMIT 100`,
    version
  );
  return rows.map((row) => ({
    label: (JSON.parse(row.items_json) as SelectedMealItem[])[0].id,
    vector: row.photo_features,
  }));
}

export async function addMeal(
  slot: MealSlot,
  items: SelectedMealItem[],
  photoUri?: string | null,
  date = todayIsoDate(),
  example?: MealExample
): Promise<void> {
  const db = await getDb();
  const totals = sumMacroTotals(items);
  const sample = photoUri && items.length === 1 ? example : undefined;
  await db.runAsync(
    `INSERT INTO meals (date, slot, items_json, calories, protein_g, carbs_g, fat_g, photo_uri, created_at, feature_version, photo_features)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    date,
    slot,
    JSON.stringify(items),
    totals.calories,
    totals.proteinG,
    totals.carbsG,
    totals.fatG,
    photoUri ?? null,
    new Date().toISOString(),
    sample?.version ?? null,
    sample?.vector ?? null
  );
}

export async function deleteMeal(id: number): Promise<void> {
  const db = await getDb();
  await db.runAsync("DELETE FROM meals WHERE id = ?", id);
}

export async function loadDailyActivity(
  date = todayIsoDate()
): Promise<DailyActivity> {
  const db = await getDb();
  const row = await db.getFirstAsync<{
    date: string;
    steps: number;
    workout_intensity: string;
    workout_notes: string;
    hr_avg_bpm: number | null;
    hr_readings: string | null;
    updated_at: string;
  }>("SELECT * FROM daily_activity WHERE date = ?", date);

  if (!row) {
    return {
      date,
      steps: 0,
      workoutIntensity: "rest",
      workoutNotes: "",
      hrAvgBpm: null,
      hrReadings: [],
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    date: row.date,
    steps: row.steps,
    workoutIntensity: (row.workout_intensity as WorkoutIntensity) || "rest",
    workoutNotes: row.workout_notes || "",
    hrAvgBpm: row.hr_avg_bpm,
    hrReadings: row.hr_readings ? JSON.parse(row.hr_readings) : [],
    updatedAt: row.updated_at,
  };
}

export async function saveDailyActivity(activity: DailyActivity): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO daily_activity (date, steps, workout_intensity, workout_notes, hr_avg_bpm, hr_readings, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET
       steps = excluded.steps,
       workout_intensity = excluded.workout_intensity,
       workout_notes = excluded.workout_notes,
       hr_avg_bpm = excluded.hr_avg_bpm,
       hr_readings = excluded.hr_readings,
       hr_recovery = NULL,
       updated_at = excluded.updated_at`,
    activity.date,
    activity.steps,
    activity.workoutIntensity,
    activity.workoutNotes,
    activity.hrAvgBpm,
    JSON.stringify(activity.hrReadings),
    new Date().toISOString()
  );
}

export async function loadRecentDayTotals(limit = 30): Promise<ReportDay[]> {
  const db = await getDb();
  return db.getAllAsync<ReportDay>(
    `WITH RECURSIVE days(day) AS (
       SELECT ? UNION ALL SELECT date(day, '-1 day') FROM days LIMIT ?
     )
     SELECT day AS date, COALESCE(SUM(m.calories),0) AS calories,
            COUNT(m.id) AS mealCount, a.steps AS steps
     FROM days LEFT JOIN meals m ON m.date = day
     LEFT JOIN daily_activity a ON a.date = day
     GROUP BY day ORDER BY day DESC`, todayIsoDate(), limit
  );
}
