import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { Ionicons } from "@expo/vector-icons";
import { mergeMacroTotals } from "./src/engine/nutrition";
import { buildDailySummary, todayIsoDate } from "./src/engine/tdee";
import {
  addMeal,
  DEFAULT_PROFILE,
  deleteMeal,
  loadDailyActivity,
  loadMealsForDate,
  loadProfile,
  loadRecentDayTotals,
  saveDailyActivity,
  saveProfile,
} from "./src/storage/db";
import { ActivityScreen } from "./src/screens/ActivityScreen";
import { DashboardScreen } from "./src/screens/DashboardScreen";
import { ProfileScreen } from "./src/screens/ProfileScreen";
import { ScanMealScreen } from "./src/screens/ScanMealScreen";
import { colors } from "./src/theme";
import type {
  DailyActivity,
  MealExample,
  MealRecord,
  ReportDay,
  MealSlot,
  SelectedMealItem,
  UserProfile,
} from "./src/types";

type TabKey = "dashboard" | "scan" | "activity" | "profile";

const TABS: {
  key: TabKey;
  label: string;
  icon: React.ComponentProps<typeof Ionicons>["name"];
  iconActive: React.ComponentProps<typeof Ionicons>["name"];
}[] = [
  { key: "dashboard", label: "Today", icon: "home-outline", iconActive: "home" },
  { key: "scan", label: "Scan", icon: "camera-outline", iconActive: "camera" },
  { key: "activity", label: "Activity", icon: "fitness-outline", iconActive: "fitness" },
  { key: "profile", label: "Profile", icon: "person-outline", iconActive: "person" },
];

function MainApp() {
  const [tab, setTab] = useState<TabKey>("dashboard");
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<UserProfile>(DEFAULT_PROFILE);
  const [activity, setActivity] = useState<DailyActivity>({
    date: todayIsoDate(),
    steps: 0,
    workoutIntensity: "rest",
    workoutNotes: "",
    hrAvgBpm: null,
    hrReadings: [],
    updatedAt: new Date().toISOString(),
  });
  const [meals, setMeals] = useState<MealRecord[]>([]);
  const [recentDays, setRecentDays] = useState<
    ReportDay[]
  >([]);

  const refreshAll = useCallback(async () => {
    const [p, a, m, days] = await Promise.all([
      loadProfile(),
      loadDailyActivity(),
      loadMealsForDate(),
      loadRecentDayTotals(30),
    ]);
    setProfile(p);
    setActivity(a);
    setMeals(m);
    setRecentDays(days);
    setLoading(false);
  }, []);

  const [loadError, setLoadError] = useState(false);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        await refreshAll();
        if (active) setLoadError(false);
      } catch {
        if (active) setLoadError(true);
      }
    }
    void load();
    const rollover = () => {
      if (todayIsoDate() !== activity.date) void load();
    };
    const timer = setInterval(rollover, 30000);
    const listener = AppState.addEventListener("change", rollover);
    return () => {
      active = false;
      clearInterval(timer);
      listener.remove();
    };
  }, [refreshAll, activity.date]);

  const dailyIntake = useMemo(
    () => mergeMacroTotals(meals.map((m) => m.totals)),
    [meals]
  );

  const summary = useMemo(
    () => buildDailySummary(profile, activity, dailyIntake),
    [profile, activity, dailyIntake]
  );

  async function handleSaveMeal(
    slot: MealSlot,
    items: SelectedMealItem[],
    photoUri: string | null,
    example?: MealExample
  ) {
    await addMeal(slot, items, photoUri, todayIsoDate(), example);
    await refreshAll();
    setTab("dashboard");
  }

  async function handleDeleteMeal(id: number) {
    await deleteMeal(id);
    await refreshAll();
  }

  async function handleSaveActivity(next: DailyActivity) {
    await saveDailyActivity(next);
    await refreshAll();
  }

  async function handleSaveProfile(next: UserProfile) {
    await saveProfile(next);
    await refreshAll();
  }

  if (loadError) {
    return <View style={styles.loadingWrap}>
      <Text>Could not read your saved data.</Text>
      <TouchableOpacity onPress={() => refreshAll().then(() => setLoadError(false)).catch(() => setLoadError(true))}>
        <Text>Retry</Text>
      </TouchableOpacity>
    </View>;
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.loadingWrap}>
        <ActivityIndicator size="large" color={colors.sunset} />
        <Text style={styles.loadingText}>Loading Anavrin…</Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={["top", "left", "right"]}>
      <StatusBar style="dark" />
      <View style={styles.screenArea}>
        {tab === "dashboard" && (
          <DashboardScreen
            profile={profile}
            activity={activity}
            meals={meals}
            summary={summary}
            onDeleteMeal={handleDeleteMeal}
            onScanPress={() => setTab("scan")}
          />
        )}
        {tab === "scan" && <ScanMealScreen onSaveMeal={handleSaveMeal} />}
        {tab === "activity" && (
          <ActivityScreen key={activity.date}
            profile={profile}
            activity={activity}
            onSaveActivity={handleSaveActivity}
          />
        )}
        {tab === "profile" && (
          <ProfileScreen
            profile={profile}
            recentDays={recentDays}
            onSaveProfile={handleSaveProfile}
          />
        )}
      </View>

      <SafeAreaView edges={["bottom"]} style={styles.tabBarWrap}>
        <View style={styles.tabBar}>
          {TABS.map((t) => {
            const active = tab === t.key;
            return (
              <TouchableOpacity
                key={t.key}
                style={styles.tabBtn}
                onPress={() => setTab(t.key)}
              >
                <Ionicons
                  name={active ? t.iconActive : t.icon}
                  size={22}
                  color={active ? colors.sunset : colors.subtle}
                />
                <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                  {t.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </SafeAreaView>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <MainApp />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  screenArea: { flex: 1 },
  loadingWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bg,
    gap: 12,
  },
  loadingText: { fontSize: 15, fontWeight: "600", color: colors.indigo },
  tabBarWrap: {
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  tabBar: {
    flexDirection: "row",
    paddingVertical: 8,
  },
  tabBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  tabLabel: { fontSize: 11, fontWeight: "600", color: colors.subtle },
  tabLabelActive: { color: colors.sunset, fontWeight: "700" },
});
