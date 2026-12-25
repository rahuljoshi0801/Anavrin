"""Export trained Keras MobileNetV2 model to TensorFlow Lite (.tflite) for mobile.

Run with Python 3.11 or 3.12 (where TensorFlow is installed):

    py -3.11 ml/export_tflite.py --quantize fp16
    py -3.11 ml/export_tflite.py --quantize fp16 --copy-to-mobile

Outputs:
* models/indian_food_mobilenet.tflite
* models/indian_food_model_meta.json  (input shape, dtype, range, class count)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
from pathlib import Path

import numpy as np
import tensorflow as tf

PROJECT_ROOT = Path(__file__).resolve().parent.parent
MODEL_DIR = PROJECT_ROOT / "models"
DEFAULT_KERAS_PATH = MODEL_DIR / "indian_food_mobilenet.keras"
DEFAULT_CLASSES_PATH = MODEL_DIR / "indian_food_class_names.json"
DEFAULT_TFLITE_PATH = MODEL_DIR / "indian_food_mobilenet.tflite"
DEFAULT_META_PATH = MODEL_DIR / "indian_food_model_meta.json"
MOBILE_ASSETS_DIR = PROJECT_ROOT / "mobile" / "assets"
NUTRITION_SRC = PROJECT_ROOT / "nutrition" / "indian_food_nutrition.json"


def expose_food_features(model_bytes: bytes) -> bytes:
    """Keep probabilities first and expose the pooled MobileNet features for local matching."""
    from tensorflow.lite.tools import flatbuffer_utils

    model = flatbuffer_utils.convert_bytearray_to_object(bytearray(model_bytes))
    graph = model.subgraphs[0]
    pooled = [
        index for index, tensor in enumerate(graph.tensors)
        if tensor.shape is not None and tuple(tensor.shape) == (1, 1280) and b"Mean" in tensor.name
    ]
    if len(pooled) != 1 or len(graph.outputs) != 1:
        raise ValueError("Expected a single-output MobileNetV2 with a 1280-wide pooling layer.")
    graph.outputs = np.array([graph.outputs[0], pooled[0]], dtype=np.int32)
    return bytes(flatbuffer_utils.convert_object_to_bytearray(model))


def feature_metadata(model_bytes: bytes) -> dict:
    return {"featureSize": 1280, "featureVersion": hashlib.sha256(model_bytes).hexdigest()[:16]}


def convert_to_tflite(
    keras_path: Path,
    tflite_path: Path,
    quantize: str = "fp16",
    representative_dir: Path | None = None,
) -> Path:
    if not keras_path.exists():
        raise FileNotFoundError(
            f"Keras model not found at '{keras_path}'. Train it first with "
            "ml/food_classifier_training.py."
        )

    model = tf.keras.models.load_model(keras_path)
    converter = tf.lite.TFLiteConverter.from_keras_model(model)

    if quantize == "fp16":
        converter.optimizations = [tf.lite.Optimize.DEFAULT]
        converter.target_spec.supported_types = [tf.float16]
    elif quantize == "int8":
        if not representative_dir or not representative_dir.exists():
            raise ValueError("--representative-dir is required for int8 quantization.")
        converter.optimizations = [tf.lite.Optimize.DEFAULT]

        def rep_dataset():
            paths = list(representative_dir.rglob("*.jpg"))[:150]
            paths += list(representative_dir.rglob("*.png"))[:50]
            for p in paths:
                img = tf.keras.utils.load_img(p, target_size=(224, 224))
                arr = tf.keras.utils.img_to_array(img).astype(np.float32)
                yield [np.expand_dims(arr, axis=0)]

        converter.representative_dataset = rep_dataset

    tflite_bytes = expose_food_features(converter.convert())
    tflite_path.parent.mkdir(parents=True, exist_ok=True)
    tflite_path.write_bytes(tflite_bytes)
    return tflite_path


def verify_parity(keras_path: Path, tflite_path: Path) -> dict:
    """Confirm TFLite input/output shapes & numerical agreement with Keras."""
    model = tf.keras.models.load_model(keras_path)
    interpreter = tf.lite.Interpreter(model_path=str(tflite_path))
    interpreter.allocate_tensors()

    input_detail = interpreter.get_input_details()[0]
    output_detail = interpreter.get_output_details()[0]

    rng = np.random.default_rng(42)
    sample = rng.uniform(0, 255, size=tuple(input_detail["shape"])).astype(np.float32)
    keras_probs = model.predict(sample, verbose=0)[0]

    interpreter.set_tensor(input_detail["index"], sample)
    interpreter.invoke()
    tflite_probs = interpreter.get_tensor(output_detail["index"])[0]

    max_diff = float(np.max(np.abs(keras_probs - tflite_probs)))
    print(f"Input tensor : shape={input_detail['shape'].tolist()}, dtype={input_detail['dtype'].__name__}")
    print(f"Output tensor: shape={output_detail['shape'].tolist()}, dtype={output_detail['dtype'].__name__}")
    print(f"Max abs diff (Keras vs TFLite): {max_diff:.6f}")

    return {
        "inputShape": input_detail["shape"].tolist(),
        "inputDtype": input_detail["dtype"].__name__,
        "inputRange": [0, 255],
        "outputShape": output_detail["shape"].tolist(),
        "outputDtype": output_detail["dtype"].__name__,
        "kerasVsTfliteMaxDiff": round(max_diff, 6),
        "modelSizeMB": round(tflite_path.stat().st_size / (1024 * 1024), 2),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--keras-model", type=Path, default=DEFAULT_KERAS_PATH)
    parser.add_argument("--classes", type=Path, default=DEFAULT_CLASSES_PATH)
    parser.add_argument("--output", type=Path, default=DEFAULT_TFLITE_PATH)
    parser.add_argument("--quantize", choices=["none", "fp16", "int8"], default="fp16")
    parser.add_argument("--representative-dir", type=Path, default=None)
    parser.add_argument("--copy-to-mobile", action="store_true")
    args = parser.parse_args()

    tflite_path = convert_to_tflite(
        args.keras_model,
        args.output,
        quantize=args.quantize,
        representative_dir=args.representative_dir,
    )
    meta = verify_parity(args.keras_model, tflite_path)
    meta.update(feature_metadata(tflite_path.read_bytes()))
    if args.classes.exists():
        meta["classCount"] = len(json.loads(args.classes.read_text(encoding="utf-8")))
    meta["quantization"] = args.quantize
    DEFAULT_META_PATH.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"Exported TFLite model ({meta['modelSizeMB']} MB) -> {tflite_path}")

    if args.copy_to_mobile:
        if not args.classes.exists() or meta["classCount"] != meta["outputShape"][-1]:
            raise ValueError("A matching class-name list is required for mobile export.")
        MOBILE_ASSETS_DIR.mkdir(parents=True, exist_ok=True)
        shutil.copy2(DEFAULT_META_PATH, MOBILE_ASSETS_DIR / DEFAULT_META_PATH.name)
        shutil.copy2(tflite_path, MOBILE_ASSETS_DIR / "indian_food_mobilenet.tflite")
        if args.classes.exists():
            shutil.copy2(args.classes, MOBILE_ASSETS_DIR / "indian_food_class_names.json")
        if NUTRITION_SRC.exists():
            shutil.copy2(NUTRITION_SRC, MOBILE_ASSETS_DIR / "indian_food_nutrition.json")
        print(f"Copied model + metadata assets to {MOBILE_ASSETS_DIR}")


if __name__ == "__main__":
    main()
