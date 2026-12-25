import React, { useMemo, useState } from "react";
import {
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { analyzeHrReadings } from "../engine/hr";
import { colors, radius } from "../theme";
import type { DailyActivity, UserProfile, WorkoutIntensity } from "../types";

import { HeartSensor, WalkCounter } from "./ActivitySensors";

interface Props {
  profile: UserProfile;
  activity: DailyActivity;
  onSaveActivity: (next: DailyActivity) => Promise<void>;
}

const INTENSITIES: WorkoutIntensity[] = ["rest", "low", "medium", "high"];

export function ActivityScreen({ profile, activity, onSaveActivity }: Props) {
  const [tracking, setTracking] = useState(false);
  const [stepsText, setStepsText] = useState(String(activity.steps));
  const [intensity, setIntensity] = useState<WorkoutIntensity>(
    activity.workoutIntensity
  );
  const [notes, setNotes] = useState(activity.workoutNotes);
  const [bpmInput, setBpmInput] = useState("");
  const [readings, setReadings] = useState<number[]>(
    activity.hrReadings
  );

  const hrAnalysis = useMemo(
    () => analyzeHrReadings(readings, profile.age, profile.restingBpm),
    [readings, profile.age, profile.restingBpm]
  );

  function addBpm() {
    const val = parseInt(bpmInput, 10);
    if (!val || val < 30 || val > 250) {
      Alert.alert("Invalid BPM", "Enter a value between 30 and 250 BPM.");
      return;
    }
    setReadings((prev) => [...prev.slice(-3599), val]);
    setBpmInput("");
  }

  async function handleSave() {
    const steps = Number(stepsText);
    if (!Number.isInteger(steps) || steps < 0 || steps > 250000) {
      Alert.alert("Check steps", "Enter a whole number between 0 and 250,000.");
      return;
    }
    try {
      await onSaveActivity({
        ...activity,
        steps,
        workoutIntensity: intensity,
        workoutNotes: notes.trim(),
        hrAvgBpm: hrAnalysis ? hrAnalysis.avgBpm : null,
        hrReadings: readings,
      });
      Alert.alert("Saved", "Activity and heart-rate summary updated.");
    } catch (error) {
      Alert.alert("Could not save activity", String(error));
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Activity &amp; HR</Text>
      <Text style={styles.subtitle}>
        Log daily steps, workout intensity, and heart rate readings.
      </Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Daily Steps</Text>
        <TextInput
          style={styles.input}
          keyboardType="number-pad"
          editable={!tracking}
          value={stepsText}
          onChangeText={setStepsText}
          placeholder="e.g. 7500"
        />
        <WalkCounter base={Math.max(0, Number(stepsText) || 0)}
          onTracking={setTracking} onSteps={value => setStepsText(String(value))} />
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Workout Intensity</Text>
        <View style={styles.chipRow}>
          {INTENSITIES.map((level) => (
            <TouchableOpacity
              key={level}
              style={[styles.chip, intensity === level && styles.chipActive]}
              onPress={() => setIntensity(level)}
            >
              <Text
                style={[
                  styles.chipText,
                  intensity === level && styles.chipTextActive,
                ]}
              >
                {level[0].toUpperCase() + level.slice(1)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.label}>Workout Notes</Text>
        <TextInput
          style={[styles.input, { minHeight: 80, textAlignVertical: "top" }]}
          multiline
          value={notes}
          onChangeText={setNotes}
          placeholder="Optional: sets, reps, run distance..."
          placeholderTextColor={colors.subtle}
        />
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Heart Rate Monitor</Text>
        <Text style={styles.hint}>
          Connect a sensor or enter BPM manually. Analysis uses the latest 3,600 readings. Tap Apply to change intensity.
        </Text>
        {!profile.age && <Text style={styles.hint}>Zones use age 30 until you save your profile.</Text>}
        <HeartSensor onReading={bpm => setReadings(prev => [...prev.slice(-3599), bpm])} />
        <View style={styles.bpmRow}>
          <TextInput
            style={[styles.input, { flex: 1 }]}
            keyboardType="number-pad"
            value={bpmInput}
            onChangeText={setBpmInput}
            placeholder="e.g. 142"
          />
          <TouchableOpacity style={styles.logBtn} onPress={addBpm}>
            <Text style={styles.logBtnText}>Log BPM</Text>
          </TouchableOpacity>
        </View>

        {hrAnalysis && (
          <View style={styles.hrBox}>
            <View style={styles.hrMetrics}>
              <View>
                <Text style={styles.hrVal}>{hrAnalysis.avgBpm}</Text>
                <Text style={styles.hrLbl}>Avg BPM</Text>
              </View>
              <View>
                <Text style={styles.hrVal}>
                  {hrAnalysis.minBpm}–{hrAnalysis.maxBpm}
                </Text>
                <Text style={styles.hrLbl}>Range</Text>
              </View>
              <View>
                <Text style={styles.hrVal}>{hrAnalysis.exertionScore}%</Text>
                <Text style={styles.hrLbl}>Exertion</Text>
              </View>
            </View>
            <Text style={styles.hrInsight}>{hrAnalysis.insight}</Text>

            <View style={styles.hrActions}>
              <TouchableOpacity
                style={styles.applyBtn}
                onPress={() => setIntensity(hrAnalysis.inferredIntensity)}
              >
                <Text style={styles.applyBtnText}>
                  Apply “{hrAnalysis.inferredIntensity}” intensity
                </Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setReadings([])}>
                <Text style={styles.clearText}>Clear ({readings.length})</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}
      </View>

      <TouchableOpacity style={styles.saveBtn} onPress={handleSave}>
        <Text style={styles.saveBtnText}>Save Activity</Text>
      </TouchableOpacity>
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
  label: { fontSize: 13, fontWeight: "600", color: colors.text, marginTop: 4 },
  hint: { fontSize: 12, color: colors.muted, lineHeight: 18 },
  input: {
    backgroundColor: "#f8f8fb",
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    color: colors.text,
  },
  chipRow: { flexDirection: "row", gap: 8 },
  chip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#f8f8fb",
    alignItems: "center",
  },
  chipActive: { backgroundColor: colors.sunset, borderColor: colors.sunset },
  chipText: { fontSize: 14, fontWeight: "700", color: colors.text },
  chipTextActive: { color: "#fff" },
  bpmRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  logBtn: {
    backgroundColor: colors.indigo,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: radius.sm,
  },
  logBtnText: { color: "#fff", fontWeight: "700", fontSize: 14 },
  hrBox: {
    backgroundColor: colors.cardWarm,
    borderRadius: radius.md,
    padding: 12,
    gap: 10,
  },
  hrMetrics: { flexDirection: "row", justifyContent: "space-around" },
  hrVal: { fontSize: 18, fontWeight: "800", color: colors.indigo, textAlign: "center" },
  hrLbl: { fontSize: 11, color: colors.muted, textAlign: "center", marginTop: 2 },
  hrInsight: { fontSize: 13, color: colors.mintText, lineHeight: 18 },
  hrActions: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  applyBtn: {
    backgroundColor: colors.mintText,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  applyBtnText: { color: "#fff", fontSize: 12, fontWeight: "700" },
  clearText: { fontSize: 12, color: colors.rose, fontWeight: "600" },
  saveBtn: {
    backgroundColor: colors.sunset,
    borderRadius: radius.md,
    paddingVertical: 15,
    alignItems: "center",
  },
  saveBtnText: { color: "#fff", fontSize: 16, fontWeight: "700" },
});
