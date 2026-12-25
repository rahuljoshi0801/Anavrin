import { Asset } from "expo-asset";
import * as ImageManipulator from "expo-image-manipulator";
import { toByteArray } from "base64-js";
import * as jpeg from "jpeg-js";
import type { TfliteModel } from "react-native-fast-tflite";
import rawClassNames from "../../assets/indian_food_class_names.json";
import rawModelMeta from "../../assets/indian_food_model_meta.json";
import type { FoodPrediction, MealExample } from "../types";
import { mealViews, MODEL_INPUT_SIZE } from "./foodViews";

const LOW_CONFIDENCE_THRESHOLD = 0.7;
export const CLASS_NAMES = rawClassNames as string[];
export const MODEL_META = rawModelMeta;

// Metro bundles this via require() because metro.config.js includes `.tflite`.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Metro asset ID
const MODEL_ASSET = require("../../assets/indian_food_mobilenet.tflite") as number;

let cachedModel: TfliteModel | null = null;

export interface ClassificationResult {
  predictions: FoodPrediction[];
  example?: MealExample;
  mode: "tflite" | "demo";
  note: string;
}

/**
 * Resize any camera/gallery photo to MobileNetV2's 224×224 JPEG and return base64.
 */
export type DishCrop = { originX: number; originY: number; width: number; height: number };

async function resizeToModelInputBase64(uri: string, crop?: DishCrop): Promise<string> {
  const result = await ImageManipulator.manipulateAsync(
    uri,
    [...(crop ? [{crop}] : []), { resize: { width: MODEL_INPUT_SIZE, height: MODEL_INPUT_SIZE } }],
    {
      format: ImageManipulator.SaveFormat.JPEG,
      compress: 0.9,
      base64: true,
    }
  );
  if (!result.base64) {
    throw new Error("Image manipulator did not return base64 data.");
  }
  return result.base64;
}

/**
 * Decode a 224×224 JPEG into raw RGB [0, 255] Float32Array (NHWC: 1×224×224×3).
 * Do NOT scale to [-1, 1] — `mobilenet_v2.preprocess_input` is baked inside
 * `indian_food_mobilenet.tflite` (confirmed by indian_food_model_meta.json).
 */
function jpegBase64ToRgbFloat32(base64: string): Float32Array {
  const jpegBytes = toByteArray(base64);
  const decoded = jpeg.decode(jpegBytes, {
    useTArray: true,
    formatAsRGBA: false,
  });

  if (decoded.width !== MODEL_INPUT_SIZE || decoded.height !== MODEL_INPUT_SIZE) {
    throw new Error("Unexpected photo dimensions.");
  }
  return new Float32Array(decoded.data);
}

async function getOrLoadModel(): Promise<TfliteModel> {
  if (cachedModel) return cachedModel;
  const tfliteModule = await import("react-native-fast-tflite");
  const [{ localUri }] = await Asset.loadAsync(MODEL_ASSET);
  if (!localUri?.startsWith("file://")) {
    throw new Error("The food model could not be resolved to a local file.");
  }
  cachedModel = await tfliteModule.loadTensorflowModel({ url: localUri }, []);
  return cachedModel;
}

function topKPredictions(
  probs: Float32Array,
  k = 3
): FoodPrediction[] {
  const scored: FoodPrediction[] = CLASS_NAMES.map((label, index) => ({
    label, probability: probs[index], source: "tflite",
  }));
  scored.sort((a, b) => b.probability - a.probability);
  return scored.slice(0, k);
}

/**
 * Run on-device MobileNetV2 inference using react-native-fast-tflite.
 * Gracefully falls back to a clearly-labeled note if launched inside Expo Go
 * (native TFLite/Nitro modules require an Expo Development Build).
 */
export async function classifyMealPhoto(
  imageUri: string, crop?: DishCrop
): Promise<ClassificationResult> {
  let model: TfliteModel;
  try {
    model = await getOrLoadModel();
  } catch (error) {
    console.warn("Failed to load the food model", error);
    return {
      predictions: [],
      mode: "demo",
      note: "Photo recognition couldn't start. Tap a dish to retry or add it manually below.",
    };
  }

  const rgb = jpegBase64ToRgbFloat32(await resizeToModelInputBase64(imageUri, crop));
  const scores = new Float32Array(CLASS_NAMES.length);
  const features = new Float32Array(MODEL_META.featureSize);
  const winners = new Set<number>();
  let count = 0;
  for (const view of mealViews(rgb)) {
    const [output, embedding] = await model.run([view.buffer as ArrayBuffer]);
    const probabilities = new Float32Array(output);
    if (probabilities.length !== scores.length || !probabilities.every(Number.isFinite)) {
      throw new Error("The food model and dish list don't match.");
    }
    winners.add(probabilities.indexOf(Math.max(...probabilities)));
    probabilities.forEach((value, index) => (scores[index] += value));
    if (embedding && features.length) {
      const pooled = new Float32Array(embedding);
      if (pooled.length !== features.length) throw new Error("Mismatched food features.");
      pooled.forEach((value, index) => (features[index] += value));
    }
    count++;
  }

  const predictions = topKPredictions(scores.map((score) => score / count));
  const uncertain = winners.size > 1 || predictions[0].probability < LOW_CONFIDENCE_THRESHOLD;
  const peak = Math.max(...features);
  const example = peak > 0 && Number.isFinite(peak) ? {
    version: MODEL_META.featureVersion,
    vector: Uint8Array.from(features, (value) => Math.round((255 * value) / peak)),
  } : undefined;
  return {
    predictions,
    example,
    mode: "tflite",
    note: uncertain
      ? "Uncertain match. Crop closer to one dish or search for it below."
      : "Tap a match to add it. If your dish isn't listed, search below.",
  };
}
