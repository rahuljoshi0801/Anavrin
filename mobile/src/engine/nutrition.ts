import rawNutrition from "../../assets/indian_food_nutrition.json";
import type {
  MacroTotals,
  NutritionEntry,
  SelectedMealItem,
} from "../types";

export const NUTRITION_DB = rawNutrition as Record<string, NutritionEntry>;

const FOOD_ALIASES: Record<string, string> = {
  biryani: "biriyani",
  butter_naan: "butternaan",
  roti: "chappati",
  chapati: "chappati",
  idli: "idly",
};

export const ALL_FOOD_IDS = Object.keys(NUTRITION_DB)
  .filter((id) => !FOOD_ALIASES[id])
  .sort((left, right) => NUTRITION_DB[left].displayName.localeCompare(NUTRITION_DB[right].displayName));

export function getFoodEntry(id: string): NutritionEntry | undefined {
  return NUTRITION_DB[id];
}

export function searchFoods(query: string): { id: string; entry: NutritionEntry }[] {
  const q = query.trim().toLowerCase();
  const ids = q
    ? ALL_FOOD_IDS.filter((id) => {
        const entry = NUTRITION_DB[id];
        return (
          id.includes(q) || Object.entries(FOOD_ALIASES).some(([alias, key]) => key === id && alias.includes(q)) ||
          entry.displayName.toLowerCase().includes(q) ||
          entry.category.toLowerCase().includes(q)
        );
      })
    : ALL_FOOD_IDS;

  return ids.map((id) => ({ id, entry: NUTRITION_DB[id] }));
}

export function computeItemMacros(item: SelectedMealItem): MacroTotals {
  const entry = NUTRITION_DB[item.id];
  if (!entry) {
    return { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 };
  }
  const m = Math.max(0, item.multiplier);
  return {
    calories: Math.round(entry.calories * m),
    proteinG: Math.round(entry.proteinG * m * 10) / 10,
    carbsG: Math.round(entry.carbsG * m * 10) / 10,
    fatG: Math.round(entry.fatG * m * 10) / 10,
  };
}

export function sumMacroTotals(items: SelectedMealItem[]): MacroTotals {
  let calories = 0;
  let proteinG = 0;
  let carbsG = 0;
  let fatG = 0;

  for (const item of items) {
    const entry = NUTRITION_DB[item.id];
    if (!entry) continue;
    const m = Math.max(0, item.multiplier);
    calories += entry.calories * m;
    proteinG += entry.proteinG * m;
    carbsG += entry.carbsG * m;
    fatG += entry.fatG * m;
  }

  return {
    calories: Math.round(calories),
    proteinG: Math.round(proteinG * 10) / 10,
    carbsG: Math.round(carbsG * 10) / 10,
    fatG: Math.round(fatG * 10) / 10,
  };
}

export function mergeMacroTotals(list: MacroTotals[]): MacroTotals {
  const sum = list.reduce(
    (acc, cur) => ({
      calories: acc.calories + cur.calories,
      proteinG: acc.proteinG + cur.proteinG,
      carbsG: acc.carbsG + cur.carbsG,
      fatG: acc.fatG + cur.fatG,
    }),
    { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 }
  );

  return {
    calories: Math.round(sum.calories),
    proteinG: Math.round(sum.proteinG * 10) / 10,
    carbsG: Math.round(sum.carbsG * 10) / 10,
    fatG: Math.round(sum.fatG * 10) / 10,
  };
}
