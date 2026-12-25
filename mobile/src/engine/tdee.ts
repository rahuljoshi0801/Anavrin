import type {
  DailyActivity,
  DailySummary,
  MacroTotals,
  Sex,
  UserProfile,
  WorkoutIntensity,
} from "../types";

export const WORKOUT_INTENSITY_BURN: Record<WorkoutIntensity, number> = {
  rest: 0,
  low: 120,
  medium: 220,
  high: 340,
};

const STEP_CALORIES_PER_STEP = 0.035;
const BASE_STEP_ALLOWANCE = 3000; // Everyday movement covered by BMR × 1.2
const SEDENTARY_MULTIPLIER = 1.2;
const BASE_MAINTENANCE = 2000;

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function calculateBmr(
  weightKg: number,
  heightCm: number,
  age: number,
  sex: Sex = "unspecified"
): number | null {
  if (weightKg <= 0 || heightCm <= 0 || age <= 0) return null;
  const base = 10 * weightKg + 6.25 * heightCm - 5 * age;
  if (sex === "male") return base + 5;
  if (sex === "female") return base - 161;
  return base - 78;
}

export function estimateCaloriesBurned(
  steps: number,
  intensity: WorkoutIntensity
): number {
  const stepsBurn = Math.round(Math.max(0, steps) * STEP_CALORIES_PER_STEP);
  return stepsBurn + (WORKOUT_INTENSITY_BURN[intensity] ?? 0);
}

export function estimateMaintenance(
  profile: UserProfile,
  steps: number,
  intensity: WorkoutIntensity
): number {
  const bmr = calculateBmr(
    profile.weightKg,
    profile.heightCm,
    profile.age,
    profile.sex
  );
  const extraSteps = Math.max(0, steps - BASE_STEP_ALLOWANCE);
  const stepBonus = Math.round(extraSteps * STEP_CALORIES_PER_STEP);
  const workoutBurn = WORKOUT_INTENSITY_BURN[intensity] ?? 0;

  if (bmr === null) {
    return BASE_MAINTENANCE + stepBonus + workoutBurn;
  }
  return Math.round(bmr * SEDENTARY_MULTIPLIER + stepBonus + workoutBurn);
}

export function calculateBmi(
  heightCm: number,
  weightKg: number
): { bmi: number | null; category: string | null } {
  if (heightCm <= 0 || weightKg <= 0) {
    return { bmi: null, category: null };
  }
  const heightM = heightCm / 100;
  const bmi = weightKg / (heightM * heightM);

  let category = "Obese";
  if (bmi < 18.5) category = "Underweight";
  else if (bmi < 25) category = "Normal";
  else if (bmi < 30) category = "Overweight";

  return { bmi: Math.round(bmi * 10) / 10, category };
}

export function computeMacroTargets(maintenanceKcal: number, weightKg: number) {
  // Practical balanced split: ~1.6g protein/kg, ~28% calories from fat, rest carbs
  const proteinG = Math.round(Math.max(50, (weightKg > 0 ? weightKg : 65) * 1.6));
  const fatG = Math.round((maintenanceKcal * 0.28) / 9);
  const remainingKcal = Math.max(0, maintenanceKcal - proteinG * 4 - fatG * 9);
  const carbsG = Math.round(remainingKcal / 4);
  return { proteinG, carbsG, fatG };
}

export function buildDailySummary(
  profile: UserProfile,
  activity: DailyActivity,
  intake: MacroTotals
): DailySummary {
  const bmr = calculateBmr(
    profile.weightKg,
    profile.heightCm,
    profile.age,
    profile.sex
  );
  const maintenanceCalories = estimateMaintenance(
    profile,
    activity.steps,
    activity.workoutIntensity
  );
  const caloriesBurned = estimateCaloriesBurned(
    activity.steps,
    activity.workoutIntensity
  );

  const { bmi, category } = calculateBmi(profile.heightCm, profile.weightKg);
  const macroTargets = computeMacroTargets(maintenanceCalories, profile.weightKg);

  const delta = intake.calories - maintenanceCalories;
  const message = intake.calories === 0
    ? "Log a meal to see your intake compared with estimated maintenance."
    : delta === 0 ? "Your intake matches estimated maintenance."
    : Math.abs(delta).toLocaleString() + " kcal " + (delta < 0 ? "below" : "above") +
      " estimated maintenance so far. Your selected goal stays the same.";

  return {
    intake,
    bmr: bmr !== null ? Math.round(bmr) : null,
    maintenanceCalories,
    caloriesBurned,
    goal: profile.goal,
    bmi,
    bmiCategory: category,
    macroTargets,
    message,
  };
}
