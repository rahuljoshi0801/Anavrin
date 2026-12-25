import React, { useMemo, useState } from "react";
import {
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import * as ImagePicker from "expo-image-picker";
import {
  computeItemMacros,
  getFoodEntry,
  searchFoods,
  sumMacroTotals,
} from "../engine/nutrition";
import { CLASS_NAMES, classifyMealPhoto, type DishCrop } from "../ml/foodClassifier";
import { findSimilarMeal } from "../ml/foodViews";
import { loadMealExamples } from "../storage/db";
import { colors, radius } from "../theme";
import type {
  FoodPrediction,
  MealExample,
  MealSlot,
  PortionSize,
  SelectedMealItem,
} from "../types";

interface Props {
  onSaveMeal: (
    slot: MealSlot,
    items: SelectedMealItem[],
    photoUri: string | null,
    example?: MealExample
  ) => Promise<void>;
}

const SLOTS: MealSlot[] = ["breakfast", "lunch", "dinner", "snack"];
const PORTIONS: PortionSize[] = ["small", "medium", "large"];

export function ScanMealScreen({ onSaveMeal }: Props) {
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [photoSize, setPhotoSize] = useState({width: 0, height: 0});
  const [previewWidth, setPreviewWidth] = useState(0);
  const [region, setRegion] = useState<DishCrop>();
  const [predictions, setPredictions] = useState<FoodPrediction[]>([]);
  const [classifierNote, setClassifierNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [example, setExample] = useState<MealExample>();
  const [personalMatch, setPersonalMatch] = useState<string>();
  const [remember, setRemember] = useState(false);

  const [slot, setSlot] = useState<MealSlot>("lunch");
  const [selectedItems, setSelectedItems] = useState<SelectedMealItem[]>([]);
  const [searchQuery, setSearchQuery] = useState("");

  const filteredFoods = useMemo(() => searchFoods(searchQuery), [searchQuery]);
  const totals = useMemo(() => sumMacroTotals(selectedItems), [selectedItems]);

  async function runPhotoFlow(useCamera: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      const perm = useCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!perm.granted) {
        Alert.alert(
          "Permission needed",
          useCamera
            ? "Enable camera access to scan meal photos."
            : "Enable photo library access to choose a meal photo."
        );
        return;
      }

      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ["images"],
        allowsEditing: false,
        quality: 1,
      };
      const pickerResult = useCamera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);

      if (pickerResult.canceled || !pickerResult.assets[0]) return;

      const {uri, width, height} = pickerResult.assets[0];
      setPhotoUri(uri);
      setPhotoSize({width, height});
      await scan(uri);
    } catch (err) {
      Alert.alert("Could not open photo", String(err));
    } finally {
      setBusy(false);
    }
  }

  async function scan(uri: string, crop?: DishCrop) {
    setBusy(true);
    setRegion(crop);
    setPredictions([]);
    setClassifierNote(null);
    setPersonalMatch(undefined);
    setExample(undefined);
    setRemember(false);
    try {
      const res = await classifyMealPhoto(uri, crop);
      setPredictions(res.predictions);
      setClassifierNote(res.note);
      if (res.example) {
        setExample(res.example);
        const examples = await loadMealExamples(res.example.version).catch(() => []);
        const match = findSimilarMeal(res.example.vector, examples);
        if (match && getFoodEntry(match)) setPersonalMatch(match);
      }
    } catch (err) {
      Alert.alert("Could not analyze photo", String(err));
    } finally {
      setBusy(false);
    }
  }

  // Translate a tap into source pixels, excluding the letterboxing from resizeMode="contain".
  const scale = Math.min(previewWidth / photoSize.width, 220 / photoSize.height) || 0;
  const left = (previewWidth - photoSize.width * scale) / 2;
  const top = (220 - photoSize.height * scale) / 2;
  function selectRegion(x: number, y: number) {
    if (!photoUri || !Number.isFinite(scale) || !scale || busy) return;
    const cx = (x - left) / scale;
    const cy = (y - top) / scale;
    const {width, height} = photoSize;
    if (cx < 0 || cy < 0 || cx > width || cy > height) return;
    const side = Math.max(1, Math.round(Math.min(width,height) * .48));
    void scan(photoUri, {
      originX: Math.min(width-side,Math.max(0,Math.round(cx-side/2))),
      originY: Math.min(height-side,Math.max(0,Math.round(cy-side/2))),
      width: side, height: side,
    });
  }

  function addOrKeepItem(id: string) {
    const entry = getFoodEntry(id);
    if (!entry) return;
    setRemember(false);
    setSelectedItems((prev) => {
      if (prev.some((i) => i.id === id)) return prev;
      return [
        ...prev,
        { id, multiplier: entry.portions.medium, portionLabel: "medium" },
      ];
    });
  }

  function removeItem(id: string) {
    setRemember(false);
    setSelectedItems((prev) => prev.filter((i) => i.id !== id));
  }

  function setPortion(id: string, size: PortionSize) {
    const entry = getFoodEntry(id);
    if (!entry) return;
    setSelectedItems((prev) =>
      prev.map((item) =>
        item.id === id
          ? { ...item, multiplier: entry.portions[size], portionLabel: size }
          : item
      )
    );
  }

  function nudgeMultiplier(id: string, delta: number) {
    setSelectedItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const next = Math.max(0.25, Math.round((item.multiplier + delta) * 4) / 4);
        return { ...item, multiplier: next, portionLabel: "custom" };
      })
    );
  }

  async function handleSave() {
    if (selectedItems.length === 0) {
      Alert.alert("No food selected", "Add at least one dish before saving.");
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      await onSaveMeal(slot, selectedItems, photoUri, remember ? example : undefined);
    } catch (error) {
      Alert.alert("Could not save meal", String(error));
      return;
    } finally {
      setBusy(false);
    }
    setExample(undefined);
    setRemember(false);
    setPersonalMatch(undefined);
    setSelectedItems([]);
    setPhotoUri(null);
    setPredictions([]);
    setClassifierNote(null);
    setSearchQuery("");
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Scan Meal</Text>
      <Text style={styles.subtitle}>
        Tap each dish on a plate and confirm its match. The scanner knows {CLASS_NAMES.length} dishes. Add each match or search the catalog to teach it another dish.
      </Text>

      <View style={styles.buttonRow}>
        <TouchableOpacity
          style={[styles.actionBtn, styles.primaryBtn]}
          onPress={() => runPhotoFlow(true)}
          disabled={busy}
        >
          <Text style={styles.primaryBtnText}>Take Photo</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.actionBtn, styles.secondaryBtn]}
          onPress={() => runPhotoFlow(false)}
          disabled={busy}
        >
          <Text style={styles.secondaryBtnText}>Choose Gallery</Text>
        </TouchableOpacity>
      </View>

      {photoUri && <>
        <Pressable accessibilityRole="imagebutton" accessibilityLabel="Tap a dish to scan it"
          disabled={busy} onLayout={e => setPreviewWidth(e.nativeEvent.layout.width)}
          onPress={e => selectRegion(e.nativeEvent.locationX,e.nativeEvent.locationY)}>
          <Image pointerEvents="none" source={{uri:photoUri}} resizeMode="contain" style={styles.preview}/>
          {region && <View pointerEvents="none" style={{position:"absolute", borderColor:"white",
            borderWidth:3, borderRadius:8, left:left + region.originX*scale, top:top + region.originY*scale,
            width:region.width*scale, height:region.height*scale}}/>}
        </Pressable>
        {region && <TouchableOpacity disabled={busy} onPress={() => scan(photoUri)}>
          <Text style={styles.secondaryBtnText}>Scan full photo</Text>
        </TouchableOpacity>}
      </>}
      {busy && <Text style={styles.statusText}>Running on-device classifier…</Text>}

      {predictions.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Possible matches for this dish</Text>
          {personalMatch && (
            <TouchableOpacity style={styles.predRow} onPress={() => addOrKeepItem(personalMatch)}>
              <View style={styles.predLeft}>
                <Text style={styles.predName}>{getFoodEntry(personalMatch)?.displayName}</Text>
                <Text style={styles.predMeta}>
                  Looks like a saved meal · {selectedItems.some((item) => item.id === personalMatch) ? "Added" : "Tap to add"}
                </Text>
              </View>
            </TouchableOpacity>
          )}
          {predictions.filter((pred) => pred.label !== personalMatch).map((pred) => {
            const entry = getFoodEntry(pred.label);
            const pct = Math.round(pred.probability * 100);
            const added = selectedItems.some((i) => i.id === pred.label);
            return (
              <TouchableOpacity
                key={pred.label}
                style={[styles.predRow, added && styles.predRowActive]}
                disabled={!entry}
                onPress={() => addOrKeepItem(pred.label)}
              >
                <View style={styles.predLeft}>
                  <Text style={styles.predName}>
                    {entry?.displayName ?? pred.label.replace(/_/g, " ")}
                  </Text>
                  <Text style={styles.predMeta}>
                    {!entry ? "Recognition only · No nutrition data" : added ? "Added" : "Tap to add"}
                  </Text>
                </View>
                <Text style={styles.predPct}>{pct}%</Text>
              </TouchableOpacity>
            );
          })}
          {classifierNote && (
            <View style={styles.noteBox}>
              <Text style={styles.noteText}>{classifierNote}</Text>
            </View>
          )}
        </View>
      )}
      {predictions.length === 0 && classifierNote && (
        <View style={styles.noteBox}>
          <Text style={styles.noteText}>{classifierNote}</Text>
        </View>
      )}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Meal Slot</Text>
        <View style={styles.chipRow}>
          {SLOTS.map((s) => (
            <TouchableOpacity
              key={s}
              style={[styles.chip, slot === s && styles.chipActive]}
              onPress={() => setSlot(s)}
            >
              <Text style={[styles.chipText, slot === s && styles.chipTextActive]}>
                {s[0].toUpperCase() + s.slice(1)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {selectedItems.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Confirm Portions</Text>
          {selectedItems.map((item) => {
            const entry = getFoodEntry(item.id);
            const m = computeItemMacros(item);
            if (!entry) return null;
            return (
              <View key={item.id} style={styles.portionItem}>
                <View style={styles.portionHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.portionName}>{entry.displayName}</Text>
                    <Text style={styles.portionServing}>
                      Base: {entry.servingLabel} · {m.calories} kcal (P {m.proteinG}g / C {m.carbsG}g / F {m.fatG}g)
                    </Text>
                  </View>
                  <TouchableOpacity onPress={() => removeItem(item.id)}>
                    <Text style={styles.removeBtn}>✕</Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.portionControls}>
                  <View style={styles.sizeGroup}>
                    {PORTIONS.map((size) => (
                      <TouchableOpacity
                        key={size}
                        style={[
                          styles.sizeChip,
                          item.portionLabel === size && styles.sizeChipActive,
                        ]}
                        onPress={() => setPortion(item.id, size)}
                      >
                        <Text
                          style={[
                            styles.sizeChipText,
                            item.portionLabel === size && styles.sizeChipTextActive,
                          ]}
                        >
                          {size[0].toUpperCase()} ({entry.portions[size]}×)
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  <View style={styles.stepper}>
                    <TouchableOpacity
                      style={styles.stepBtn}
                      onPress={() => nudgeMultiplier(item.id, -0.25)}
                    >
                      <Text style={styles.stepBtnText}>−</Text>
                    </TouchableOpacity>
                    <Text style={styles.stepVal}>{item.multiplier}×</Text>
                    <TouchableOpacity
                      style={styles.stepBtn}
                      onPress={() => nudgeMultiplier(item.id, 0.25)}
                    >
                      <Text style={styles.stepBtnText}>+</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            );
          })}

          <View style={styles.totalBar}>
            <Text style={styles.totalText}>
              Total: {totals.calories} kcal
            </Text>
            <Text style={styles.totalMacros}>
              P {totals.proteinG}g · C {totals.carbsG}g · F {totals.fatG}g
            </Text>
          </View>

          {example && selectedItems.length === 1 && (
            <View style={styles.portionHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.portionName}>Remember this dish on this device</Text>
                <Text style={styles.portionServing}>
                  Only if the photo shows {getFoodEntry(selectedItems[0].id)?.displayName} alone. Save a visual match for future scans. Delete the meal to forget it.
                </Text>
              </View>
              <Switch accessibilityLabel="Remember this dish" value={remember} onValueChange={setRemember} />
            </View>
          )}
          <TouchableOpacity style={styles.saveBtn} onPress={handleSave} disabled={busy}>
            <Text style={styles.saveBtnText}>Save {slot} Meal</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Add Dish Manually</Text>
        <TextInput
          style={styles.searchInput}
          placeholder="Search roti, biryani, paneer, dosa..."
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholderTextColor={colors.subtle}
        />
        <View style={styles.catalogList}>
          {filteredFoods.map(({ id, entry }) => {
            const added = selectedItems.some((i) => i.id === id);
            return (
              <TouchableOpacity
                key={id}
                style={[styles.catalogRow, added && styles.catalogRowActive]}
                onPress={() => addOrKeepItem(id)}
              >
                <View>
                  <Text style={styles.catalogName}>{entry.displayName}</Text>
                  <Text style={styles.catalogMeta}>
                    {entry.servingLabel} · {entry.calories} kcal{CLASS_NAMES.includes(id) ? " · Scannable" : ""}
                  </Text>
                </View>
                <Text style={styles.catalogAdd}>{added ? "Added" : "+ Add"}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 18, paddingBottom: 32, gap: 14 },
  title: { fontSize: 26, fontWeight: "800", color: colors.indigo },
  subtitle: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  buttonRow: { flexDirection: "row", gap: 10 },
  actionBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: radius.md,
    alignItems: "center",
  },
  primaryBtn: { backgroundColor: colors.sunset },
  primaryBtnText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  secondaryBtn: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  secondaryBtnText: { color: colors.indigo, fontWeight: "700", fontSize: 15 },
  preview: {
    width: "100%",
    height: 220,
    borderRadius: radius.lg,
    backgroundColor: "#e5e7eb",
  },
  statusText: { fontSize: 13, color: colors.sunset, fontWeight: "600" },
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
  predRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 12,
    borderRadius: radius.sm,
    backgroundColor: "#f8f8fb",
    borderWidth: 1,
    borderColor: colors.border,
  },
  predRowActive: { borderColor: colors.sunset, backgroundColor: colors.bgWarm },
  predLeft: { gap: 2 },
  predName: { fontSize: 15, fontWeight: "700", color: colors.indigo },
  predMeta: { fontSize: 12, color: colors.muted },
  predPct: { fontSize: 16, fontWeight: "800", color: colors.sunset },
  noteBox: {
    backgroundColor: colors.warningBg,
    borderColor: colors.warningBorder,
    borderWidth: 1,
    borderRadius: radius.sm,
    padding: 10,
  },
  noteText: { fontSize: 12, color: colors.warningText, lineHeight: 17 },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "#f8f8fb",
  },
  chipActive: { backgroundColor: colors.indigo, borderColor: colors.indigo },
  chipText: { fontSize: 13, fontWeight: "600", color: colors.text },
  chipTextActive: { color: "#fff" },
  portionItem: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 8,
  },
  portionHeader: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  portionName: { fontSize: 15, fontWeight: "700", color: colors.indigo },
  portionServing: { fontSize: 12, color: colors.muted, marginTop: 2 },
  removeBtn: { fontSize: 16, color: colors.subtle, paddingHorizontal: 6 },
  portionControls: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  sizeGroup: { flexDirection: "row", gap: 6 },
  sizeChip: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: "#f2f1f6",
  },
  sizeChipActive: { backgroundColor: colors.sunset },
  sizeChipText: { fontSize: 11, fontWeight: "700", color: colors.text },
  sizeChipTextActive: { color: "#fff" },
  stepper: { flexDirection: "row", alignItems: "center", gap: 8 },
  stepBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "#eceaf0",
    alignItems: "center",
    justifyContent: "center",
  },
  stepBtnText: { fontSize: 16, fontWeight: "700", color: colors.indigo },
  stepVal: { fontSize: 13, fontWeight: "700", color: colors.indigo, minWidth: 34, textAlign: "center" },
  totalBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: colors.cardWarm,
    padding: 12,
    borderRadius: radius.sm,
  },
  totalText: { fontSize: 16, fontWeight: "800", color: colors.indigo },
  totalMacros: { fontSize: 12, fontWeight: "600", color: colors.muted },
  saveBtn: {
    backgroundColor: colors.mintText,
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: "center",
  },
  saveBtnText: { color: "#fff", fontSize: 15, fontWeight: "700" },
  searchInput: {
    backgroundColor: "#f8f8fb",
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.text,
  },
  catalogList: { gap: 6 },
  catalogRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    backgroundColor: "#fafafc",
  },
  catalogRowActive: { backgroundColor: colors.bgWarm },
  catalogName: { fontSize: 14, fontWeight: "700", color: colors.indigo },
  catalogMeta: { fontSize: 12, color: colors.muted, marginTop: 1 },
  catalogAdd: { fontSize: 13, fontWeight: "700", color: colors.sunset },
});
