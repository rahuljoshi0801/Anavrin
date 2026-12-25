import React, { useState } from "react";
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { colors, radius } from "../theme";
import { WeeklyReport } from "./WeeklyReport";
import type { Sex, UserProfile, ReportDay } from "../types";

interface Props {
  profile: UserProfile;
  recentDays: ReportDay[];
  onSaveProfile: (next: UserProfile) => Promise<void>;
}

const SEX_OPTIONS: { key: Sex; label: string }[] = [
  { key: "male", label: "Male" },
  { key: "female", label: "Female" },
  { key: "unspecified", label: "Neutral" },
];

export function ProfileScreen({ profile, recentDays, onSaveProfile }: Props) {
  const [goal, setGoal] = useState(profile.goal);
  const [name, setName] = useState(profile.name);
  const [age, setAge] = useState(profile.age ? String(profile.age) : "");
  const [sex, setSex] = useState<Sex>(profile.sex);
  const [heightCm, setHeightCm] = useState(profile.heightCm ? String(profile.heightCm) : "");
  const [weightKg, setWeightKg] = useState(profile.weightKg ? String(profile.weightKg) : "");
  const [restingBpm, setRestingBpm] = useState(String(profile.restingBpm));

  async function handleSave() {
    const ageYears = Number(age);
    const height = Number(heightCm);
    const weight = Number(weightKg);
    const resting = Number(restingBpm);
    if (!(Number.isInteger(ageYears) && ageYears >= 10 && ageYears <= 120 &&
        height >= 80 && height <= 250 && weight >= 25 && weight <= 250 &&
        Number.isInteger(resting) && resting >= 30 && resting <= 120)) {
      Alert.alert("Check your measurements", "Enter age 10–120, height 80–250 cm, weight 25–250 kg and resting pulse 30–120 BPM.");
      return;
    }
    const next: UserProfile = {
      goal,
      name: name.trim() || "Athlete",
      age: ageYears,
      sex,
      heightCm: height,
      weightKg: weight,
      restingBpm: resting,
    };
    try {
      await onSaveProfile(next);
      Alert.alert("Saved", "Profile updated — TDEE and BMI recalculated.");
    } catch (error) {
      Alert.alert("Could not save profile", String(error));
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Profile &amp; History</Text>
      <Text style={styles.subtitle}>
        Stored 100% locally on your phone with SQLite.
      </Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Body Stats (Mifflin-St Jeor)</Text>

        <Text style={styles.label}>Name</Text>
        <TextInput style={styles.input} value={name} onChangeText={setName} />

        <Text style={styles.label}>Your goal</Text>
        <View style={styles.chipRow}>
          {(["Maintain", "Bulk", "Cut"] as const).map(value =>
            <TouchableOpacity key={value} accessibilityRole="button" accessibilityState={{selected:goal===value}}
              style={[styles.chip,goal===value && styles.chipActive]} onPress={() => setGoal(value)}>
              <Text style={[styles.chipText,goal===value && styles.chipTextActive]}>{value}</Text>
            </TouchableOpacity>)}
        </View>

        <Text style={styles.label}>Formula Reference</Text>
        <View style={styles.chipRow}>
          {SEX_OPTIONS.map((opt) => (
            <TouchableOpacity
              key={opt.key}
              style={[styles.chip, sex === opt.key && styles.chipActive]}
              onPress={() => setSex(opt.key)}
            >
              <Text style={[styles.chipText, sex === opt.key && styles.chipTextActive]}>
                {opt.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.row}>
          <View style={styles.half}>
            <Text style={styles.label}>Age (yrs)</Text>
            <TextInput
              style={styles.input}
              keyboardType="number-pad"
              value={age}
              onChangeText={setAge}
            />
          </View>
          <View style={styles.half}>
            <Text style={styles.label}>Resting HR</Text>
            <TextInput
              style={styles.input}
              keyboardType="number-pad"
              value={restingBpm}
              onChangeText={setRestingBpm}
            />
          </View>
        </View>

        <View style={styles.row}>
          <View style={styles.half}>
            <Text style={styles.label}>Height (cm)</Text>
            <TextInput
              style={styles.input}
              keyboardType="decimal-pad"
              value={heightCm}
              onChangeText={setHeightCm}
            />
          </View>
          <View style={styles.half}>
            <Text style={styles.label}>Weight (kg)</Text>
            <TextInput
              style={styles.input}
              keyboardType="decimal-pad"
              value={weightKg}
              onChangeText={setWeightKg}
            />
          </View>
        </View>

        <TouchableOpacity style={styles.saveBtn} onPress={handleSave}>
          <Text style={styles.saveBtnText}>Save Profile</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.card}>
        <WeeklyReport days={recentDays}/>
        <Text style={styles.cardTitle}>Recent Days</Text>
        {recentDays.length === 0 ? (
          <Text style={styles.emptyText}>No check-ins yet.</Text>
        ) : (
          recentDays.slice(0,7).map((day) => (
            <View key={day.date} style={styles.historyRow}>
              <View>
                <Text style={styles.historyDate}>{day.date}</Text>
                <Text style={styles.historyMeta}>{day.mealCount} meal(s) · {day.steps ?? "—"} steps</Text>
              </View>
              <Text style={styles.historyKcal}>{day.mealCount ? day.calories + " kcal" : "—"}</Text>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 18, paddingBottom: 32, gap: 14 },
  title: { fontSize: 26, fontWeight: "800", color: colors.indigo },
  subtitle: { fontSize: 14, color: colors.muted },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
  },
  cardTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.indigo,
    textTransform: "uppercase",
    letterSpacing: 0.7,
  },
  label: { fontSize: 13, fontWeight: "600", color: colors.text },
  input: {
    backgroundColor: "#f8f8fb",
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: colors.text,
  },
  row: { flexDirection: "row", gap: 10 },
  half: { flex: 1, gap: 4 },
  chipRow: { flexDirection: "row", gap: 8 },
  chip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#f8f8fb",
    alignItems: "center",
  },
  chipActive: { backgroundColor: colors.indigo, borderColor: colors.indigo },
  chipText: { fontSize: 13, fontWeight: "600", color: colors.text },
  chipTextActive: { color: "#fff" },
  saveBtn: {
    backgroundColor: colors.sunset,
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 4,
  },
  saveBtnText: { color: "#fff", fontSize: 15, fontWeight: "700" },
  emptyText: { fontSize: 14, color: colors.muted },
  historyRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  historyDate: { fontSize: 14, fontWeight: "700", color: colors.indigo },
  historyMeta: { fontSize: 12, color: colors.muted },
  historyKcal: { fontSize: 15, fontWeight: "800", color: colors.sunset },
});
