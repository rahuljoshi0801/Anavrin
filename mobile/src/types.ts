export type Sex = "male" | "female" | "unspecified";
export type WorkoutIntensity = "rest" | "low" | "medium" | "high";
export type MealSlot = "breakfast" | "lunch" | "dinner" | "snack";
export type PortionSize = "small" | "medium" | "large";
export type GoalType = "Bulk" | "Cut" | "Maintain";

export interface NutritionEntry {
  displayName: string;
  servingLabel: string;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  portions: Record<PortionSize, number>;
  category: string;
}

export interface FoodPrediction {
  label: string;
  probability: number;
  source: "tflite" | "demo";
}

export interface MealExample {
  version: string;
  vector: Uint8Array;
}

export interface SelectedMealItem {
  id: string;
  multiplier: number;
  portionLabel?: PortionSize | "custom";
}

export interface MacroTotals {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export interface MealRecord {
  id: number;
  date: string; // YYYY-MM-DD
  slot: MealSlot;
  items: SelectedMealItem[];
  totals: MacroTotals;
  photoUri?: string | null;
  createdAt: string;
}

export interface UserProfile {
  goal: GoalType;
  name: string;
  age: number;
  sex: Sex;
  heightCm: number;
  weightKg: number;
  restingBpm: number;
}

export interface HrZones {
  rest: number;
  warmup: number;
  fatBurn: number;
  cardio: number;
  peak: number;
}

export interface HrAnalysis {
  avgBpm: number;
  minBpm: number;
  maxBpm: number;
  zones: HrZones;
  inferredIntensity: WorkoutIntensity;
  exertionScore: number;
  insight: string;
}

export interface DailyActivity {
  date: string; // YYYY-MM-DD
  steps: number;
  workoutIntensity: WorkoutIntensity;
  workoutNotes: string;
  hrAvgBpm: number | null;
  hrReadings: number[];
  updatedAt: string;
}

export interface DailySummary {
  intake: MacroTotals;
  bmr: number | null;
  maintenanceCalories: number;
  caloriesBurned: number;
  goal: GoalType;
  bmi: number | null;
  bmiCategory: string | null;
  macroTargets: { proteinG: number; carbsG: number; fatG: number };
  message: string;
}

export interface ReportDay {
  date: string;
  calories: number;
  mealCount: number;
  steps: number | null;
}
