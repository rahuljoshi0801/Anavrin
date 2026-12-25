export const MODEL_INPUT_SIZE = 224;

function mirror(rgb: Float32Array): Float32Array {
  const result = new Float32Array(rgb.length);
  const stride = MODEL_INPUT_SIZE * 3;
  for (let offset = 0; offset < rgb.length; offset += 3) {
    const target = offset + stride - 3 - 2 * (offset % stride);
    result[target] = rgb[offset];
    result[target + 1] = rgb[offset + 1];
    result[target + 2] = rgb[offset + 2];
  }
  return result;
}

function centerZoom(rgb: Float32Array): Float32Array {
  const size = MODEL_INPUT_SIZE;
  const result = new Float32Array(rgb.length);
  const inset = 16;
  const cropSize = size - inset * 2;
  const positions = Array.from({ length: size }, (_, index) =>
    Math.max(inset, Math.min(size - inset - 1, inset - 0.5 + ((index + 0.5) * cropSize) / size))
  );
  let target = 0;
  for (const row of positions) {
    const vertical = row - Math.floor(row);
    for (const column of positions) {
      const horizontal = column - Math.floor(column);
      const start = (Math.floor(row) * size + Math.floor(column)) * 3;
      for (let channel = 0; channel < 3; channel++) {
        const top = start + channel;
        const bottom = top + size * 3;
        const upper = Math.round(rgb[top] * (1 - horizontal) + rgb[top + 3] * horizontal);
        const lower = Math.round(rgb[bottom] * (1 - horizontal) + rgb[bottom + 3] * horizontal);
        result[target++] = Math.round(upper * (1 - vertical) + lower * vertical);
      }
    }
  }
  return result;
}

export function* mealViews(rgb: Float32Array) {
  yield rgb;
  yield mirror(rgb);
  const zoom = centerZoom(rgb);
  yield zoom;
  yield mirror(zoom);
}

function similarity(first: Uint8Array, second: Uint8Array): number {
  if (first.length !== second.length) return 0;
  let product = 0;
  let firstNorm = 0;
  let secondNorm = 0;
  for (let index = 0; index < first.length; index++) {
    product += first[index] * second[index];
    firstNorm += first[index] ** 2;
    secondNorm += second[index] ** 2;
  }
  return product / Math.sqrt(firstNorm * secondNorm) || 0;
}

export function findSimilarMeal(
  vector: Uint8Array,
  examples: { label: string; vector: Uint8Array }[]
): string | undefined {
  const bestByLabel = new Map<string, number>();
  for (const example of examples) {
    const score = similarity(vector, example.vector);
    bestByLabel.set(example.label, Math.max(score, bestByLabel.get(example.label) ?? 0));
  }
  const [best, next] = [...bestByLabel].sort((left, right) => right[1] - left[1]);
  if (best && best[1] >= 0.8 && best[1] - (next?.[1] ?? 0) >= 0.04) return best[0];
}
