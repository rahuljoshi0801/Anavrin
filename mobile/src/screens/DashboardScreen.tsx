import React from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { getFoodEntry } from "../engine/nutrition";
import { colors, radius } from "../theme";
import type {
  DailyActivity,
  DailySummary,
  MealRecord,
  UserProfile,
} from "../types";

interface Props {
  profile: UserProfile;
  activity: DailyActivity;
  meals: MealRecord[];
  summary: DailySummary;
  onDeleteMeal: (id: number) => void;
  onScanPress: () => void;
}

function MacroBar({
  label,
  value,
  target,
  color,
}: {
  label: string;
  value: number;
  target: number;
  color: string;
}) {
  const pct = Math.min(100, target > 0 ? Math.round((value / target) * 100) : 0);
  return (
    <View style={styles.macroRow}>
      <View style={styles.macroLabelRow}>
        <Text style={styles.macroLabel}>{label}</Text>
        <Text style={styles.macroValue}>
          {Math.round(value)}g / {target}g
        </Text>
      </View>
      <View style={styles.barTrack}>
        <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: color }]} />
      </View>
    </View>
  );
}

export function DashboardScreen({
  profile,
  activity,
  meals,
  summary,
  onDeleteMeal,
  onScanPress,
}: Props) {
  const calPct = Math.min(
    100,
    summary.maintenanceCalories > 0
      ? Math.round((summary.intake.calories / summary.maintenanceCalories) * 100)
      : 0
  );
  const remaining = summary.maintenanceCalories - summary.intake.calories;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <View style={styles.pill}>
          <Text style={styles.pillText}>TODAY</Text>
        </View>
        <Text style={styles.title}>Hi, {profile.name || "there"}</Text>
        <Text style={styles.subtitle}>
          {summary.bmr === null ? "Add your details in Profile. Until then, targets use a generic estimate." : "Daily food and activity estimates"}
        </Text>
      </View>

      <View style={styles.heroCard}>
        <View style={styles.heroTop}>
          <View>
            <Text style={styles.cardEyebrow}>CALORIES EATEN</Text>
            <Text style={styles.bigNumber}>
              {summary.intake.calories.toLocaleString()}
              <Text style={styles.bigUnit}> / {summary.maintenanceCalories.toLocaleString()} kcal</Text>
            </Text>
          </View>
          <View style={styles.goalBadge}>
            <Text style={styles.goalBadgeText}>{summary.goal}</Text>
          </View>
        </View>

        <View style={styles.barTrackLarge}>
          <View
            style={[
              styles.barFillLarge,
              { width: `${calPct}%` },
            ]}
          />
        </View>

        <Text style={styles.remainingText}>
          {remaining >= 0
            ? `${remaining.toLocaleString()} kcal left before maintenance`
            : `${Math.abs(remaining).toLocaleString()} kcal above maintenance`}
        </Text>

        <View style={styles.macrosWrap}>
          <MacroBar
            label="Protein"
            value={summary.intake.proteinG}
            target={summary.macroTargets.proteinG}
            color={colors.protein}
          />
          <MacroBar
            label="Carbs"
            value={summary.intake.carbsG}
            target={summary.macroTargets.carbsG}
            color={colors.carbs}
          />
          <MacroBar
            label="Fat"
            value={summary.intake.fatG}
            target={summary.macroTargets.fatG}
            color={colors.fat}
          />
        </View>
      </View>

      <View style={styles.statsGrid}>
        <View style={styles.statCard}>
          <Text style={styles.statLabel}>Steps</Text>
          <Text style={styles.statValue}>{activity.steps.toLocaleString()}</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statLabel}>Activity kcal</Text>
          <Text style={styles.statValue}>{summary.caloriesBurned} kcal</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statLabel}>BMI</Text>
          <Text style={styles.statValue}>{summary.bmi ?? "—"}</Text>
          <Text style={styles.statHint}>{summary.bmiCategory ?? "Add stats"}</Text>
        </View>
        <View style={styles.statCard}>
          <Text style={styles.statLabel}>BMR</Text>
          <Text style={styles.statValue}>{summary.bmr ?? "—"}</Text>
          <Text style={styles.statHint}>kcal/day</Text>
        </View>
      </View>

      <View style={styles.insightCard}>
        <Text style={styles.insightText}>{summary.message}</Text>
      </View>

      <TouchableOpacity style={styles.ctaButton} onPress={onScanPress}>
        <Text style={styles.ctaButtonText}>+ Scan or Log a Meal</Text>
      </TouchableOpacity>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Today’s Meals ({meals.length})</Text>
        {meals.length === 0 ? (
          <Text style={styles.emptyText}>
            No meals logged yet today. Tap “Scan or Log a Meal” to begin.
          </Text>
        ) : (
          meals.map((meal) => (
            <View key={meal.id} style={styles.mealCard}>
              <View style={styles.mealHeader}>
                <Text style={styles.mealSlot}>{meal.slot.toUpperCase()}</Text>
                <Text style={styles.mealKcal}>{meal.totals.calories} kcal</Text>
              </View>
              <Text style={styles.mealItems}>
                {meal.items
                  .map((i) => {
                    const entry = getFoodEntry(i.id);
                    const name = entry ? entry.displayName : i.id;
                    return `${name} ×${i.multiplier}`;
                  })
                  .join(" • ")}
              </Text>
              <View style={styles.mealFooter}>
                <Text style={styles.mealMacros}>
                  P {meal.totals.proteinG}g · C {meal.totals.carbsG}g · F {meal.totals.fatG}g
                </Text>
                <TouchableOpacity onPress={() => onDeleteMeal(meal.id)}>
                  <Text style={styles.deleteText}>Remove</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 18, paddingBottom: 32 },
  header: { marginBottom: 16 },
  pill: {
    alignSelf: "flex-start",
    backgroundColor: colors.mint,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    marginBottom: 8,
  },
  pillText: {
    color: colors.mintText,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1,
  },
  title: { fontSize: 28, fontWeight: "800", color: colors.indigo },
  subtitle: { fontSize: 14, color: colors.muted, marginTop: 2 },
  heroCard: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 18,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 14,
  },
  heroTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 12,
  },
  cardEyebrow: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
    color: colors.subtle,
    marginBottom: 4,
  },
  bigNumber: { fontSize: 28, fontWeight: "800", color: colors.indigo },
  bigUnit: { fontSize: 14, fontWeight: "500", color: colors.muted },
  goalBadge: {
    backgroundColor: colors.bgWarm,
    borderColor: colors.sunset,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  goalBadgeText: { color: colors.sunset, fontWeight: "700", fontSize: 13 },
  barTrackLarge: {
    height: 10,
    borderRadius: radius.pill,
    backgroundColor: "#eceaf0",
    overflow: "hidden",
  },
  barFillLarge: {
    height: "100%",
    backgroundColor: colors.sunset,
    borderRadius: radius.pill,
  },
  remainingText: {
    marginTop: 8,
    fontSize: 13,
    color: colors.muted,
    marginBottom: 14,
  },
  macrosWrap: { gap: 10 },
  macroRow: { gap: 4 },
  macroLabelRow: { flexDirection: "row", justifyContent: "space-between" },
  macroLabel: { fontSize: 13, fontWeight: "600", color: colors.text },
  macroValue: { fontSize: 12, color: colors.muted },
  barTrack: {
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: "#eceaf0",
    overflow: "hidden",
  },
  barFill: { height: "100%", borderRadius: radius.pill },
  statsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginBottom: 14,
  },
  statCard: {
    width: "48%",
    backgroundColor: colors.cardWarm,
    borderRadius: radius.md,
    padding: 14,
    borderWidth: 1,
    borderColor: "rgba(255, 181, 152, 0.45)",
  },
  statLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.sunset,
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  statValue: { fontSize: 20, fontWeight: "800", color: colors.indigo, marginTop: 4 },
  statHint: { fontSize: 11, color: colors.subtle, marginTop: 2 },
  insightCard: {
    backgroundColor: "#f0fbf5",
    borderColor: "rgba(23, 147, 111, 0.22)",
    borderWidth: 1,
    borderRadius: radius.md,
    padding: 14,
    marginBottom: 14,
  },
  insightText: { fontSize: 14, color: "#1b5f4a", lineHeight: 20 },
  ctaButton: {
    backgroundColor: colors.sunset,
    borderRadius: radius.md,
    paddingVertical: 15,
    alignItems: "center",
    marginBottom: 20,
  },
  ctaButtonText: { color: "#fff", fontSize: 16, fontWeight: "700" },
  section: { gap: 10 },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: colors.indigo,
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  emptyText: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  mealCard: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 6,
  },
  mealHeader: { flexDirection: "row", justifyContent: "space-between" },
  mealSlot: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.mintText,
    letterSpacing: 0.8,
  },
  mealKcal: { fontSize: 15, fontWeight: "800", color: colors.indigo },
  mealItems: { fontSize: 14, color: colors.text, fontWeight: "500" },
  mealFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  mealMacros: { fontSize: 12, color: colors.muted },
  deleteText: { fontSize: 12, color: colors.rose, fontWeight: "600" },
});
