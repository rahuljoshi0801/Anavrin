"""Two-phase MobileNetV2 transfer-learning stack for an Indian food classifier.

Highlights:
* Builds tf.data pipelines with light augmentation (works on CPU or Colab GPU).
* Bakes ``mobilenet_v2.preprocess_input`` directly inside the model graph so both
  Keras inference and exported TFLite models accept raw RGB [0, 255] float32 input.
* Phase 1 trains the classification head; Phase 2 fine-tunes the top backbone layers.
* Saves the best checkpoint, class-name index, and training history JSON.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from threading import Lock
from typing import BinaryIO, Iterable, Tuple

import numpy as np
from PIL import Image, ImageOps
try:
    import tensorflow as tf
    from tensorflow.keras import callbacks, layers, models, optimizers
except ModuleNotFoundError as exc:
    if exc.name != "tensorflow":
        raise
    tf = None

# ---------------------------------------------------------------------------
# Configuration knobs
# ---------------------------------------------------------------------------
PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_ROOT / "data" / "clean_food"
TRAIN_DIR = DATA_DIR / "train"
VAL_DIR = DATA_DIR / "val"
TEST_DIR = DATA_DIR / "test"
MODEL_DIR = PROJECT_ROOT / "models"
MODEL_DIR.mkdir(exist_ok=True, parents=True)

IMAGE_SIZE: Tuple[int, int] = (224, 224)
INPUT_SHAPE = (*IMAGE_SIZE, 3)
BATCH_SIZE = 32
HEAD_EPOCHS = 10
FINE_TUNE_EPOCHS = 15
FINE_TUNE_LAYERS = 30
HEAD_LEARNING_RATE = 1e-3
FINE_TUNE_LEARNING_RATE = 1e-5
SEED = 1337
MODEL_OUTPUT_PATH = MODEL_DIR / "indian_food_mobilenet.keras"
CLASS_NAMES_PATH = MODEL_DIR / "indian_food_class_names.json"


def _assert_dirs_exist() -> None:
    """Bail out early if expected split folders are missing."""
    for split_dir in (TRAIN_DIR, VAL_DIR, TEST_DIR):
        if not split_dir.exists():
            raise FileNotFoundError(
                f"Expected directory '{split_dir}' was not found. "
                "Run ml/prepare_dataset.py first to populate train/val/test folders."
            )


def _read_rgb(source: Path | BinaryIO) -> Image.Image:
    with Image.open(source) as image:
        return ImageOps.exif_transpose(image).convert("RGB").resize(IMAGE_SIZE, Image.Resampling.BILINEAR)


def build_datasets() -> Tuple[tf.data.Dataset, tf.data.Dataset, tf.data.Dataset, list[str]]:
    """Keep each photo in its first split only, even on existing datasets."""
    _assert_dirs_exist()
    seen: dict[bytes, str] = {}
    class_names = sorted(folder.name for folder in TRAIN_DIR.iterdir() if folder.is_dir())
    autotune = tf.data.AUTOTUNE

    def read_pixels(path):
        return np.asarray(_read_rgb(Path(path.numpy().decode("utf-8"))), dtype=np.uint8)

    def decode(path, label):
        image = tf.py_function(read_pixels, [path], tf.uint8)
        image.set_shape(INPUT_SHAPE)
        return image, tf.one_hot(label, len(class_names))

    def load_split(directory: Path) -> tf.data.Dataset:
        paths, labels = [], []
        if sorted(folder.name for folder in directory.iterdir() if folder.is_dir()) != class_names:
            raise ValueError(f"Class folders in {directory} do not match training labels.")
        for index, name in enumerate(class_names):
            for path in sorted((directory / name).rglob("*")):
                if not path.is_file() or path.suffix.lower() not in {".jpg", ".jpeg", ".png", ".bmp", ".gif", ".webp"}:
                    continue
                digest = hashlib.sha256(path.read_bytes()).digest()
                if digest in seen:
                    if seen[digest] != name:
                        raise ValueError(f"Conflicting labels for {path}: {seen[digest]} and {name}")
                    continue
                seen[digest] = name
                paths.append(str(path))
                labels.append(index)
            if index not in labels:
                raise ValueError(f"No unique images for {name} in {directory}.")
        print(f"{directory.name}: {len(paths)} unique images")
        dataset = tf.data.Dataset.from_tensor_slices((paths, labels)).map(decode, num_parallel_calls=autotune).cache()
        if directory == TRAIN_DIR:
            dataset = dataset.shuffle(min(len(paths), 1000), seed=SEED)
        return dataset.batch(BATCH_SIZE).prefetch(autotune)

    return load_split(TRAIN_DIR), load_split(VAL_DIR), load_split(TEST_DIR), class_names


def build_model(num_classes: int) -> tuple[tf.keras.Model, tf.keras.Model]:
    """Build MobileNetV2 with baked-in preprocessing and a lightweight head."""
    data_augmentation = models.Sequential(
        [
            layers.RandomFlip("horizontal"),
            layers.RandomRotation(0.08),
            layers.RandomZoom(0.1),
        ],
        name="augmentation",
    )

    preprocess_input = tf.keras.applications.mobilenet_v2.preprocess_input

    base_model = tf.keras.applications.MobileNetV2(
        input_shape=INPUT_SHAPE,
        include_top=False,
        weights="imagenet",
    )
    base_model.trainable = False

    inputs = layers.Input(shape=INPUT_SHAPE, name="rgb_image")
    x = data_augmentation(inputs)
    # Normalization lives inside the model so inference takes raw [0, 255] RGB.
    x = preprocess_input(x)
    x = base_model(x, training=False)
    x = layers.GlobalAveragePooling2D()(x)
    x = layers.Dropout(0.3)(x)
    x = layers.Dense(128, activation="relu")(x)
    x = layers.Dropout(0.4)(x)
    outputs = layers.Dense(num_classes, activation="softmax", name="probabilities")(x)

    model = models.Model(inputs, outputs, name="indian_food_mobilenetv2")
    model.compile(
        optimizer=optimizers.Adam(learning_rate=HEAD_LEARNING_RATE),
        loss="categorical_crossentropy",
        metrics=["accuracy"],
    )
    return model, base_model


def train() -> None:
    """Run 2-phase training, evaluation, and artifact export."""
    train_ds, val_ds, test_ds, class_names = build_datasets()
    model, base_model = build_model(len(class_names))

    checkpoint_cb = callbacks.ModelCheckpoint(
        str(MODEL_OUTPUT_PATH),
        monitor="val_accuracy",
        mode="max",
        save_best_only=True,
        verbose=1,
    )
    early_stop_cb = callbacks.EarlyStopping(
        monitor="val_accuracy",
        patience=5,
        restore_best_weights=True,
    )

    print("Phase 1: training classification head...")
    head_history = model.fit(
        train_ds,
        validation_data=val_ds,
        epochs=HEAD_EPOCHS,
        callbacks=[checkpoint_cb, early_stop_cb],
    )

    print(f"Phase 2: fine-tuning top {FINE_TUNE_LAYERS} MobileNetV2 layers...")
    base_model.trainable = True
    for layer in base_model.layers[:-FINE_TUNE_LAYERS]:
        layer.trainable = False
    model.compile(
        optimizer=optimizers.Adam(learning_rate=FINE_TUNE_LEARNING_RATE),
        loss="categorical_crossentropy",
        metrics=["accuracy"],
    )

    fine_history = model.fit(
        train_ds,
        validation_data=val_ds,
        epochs=HEAD_EPOCHS + FINE_TUNE_EPOCHS,
        initial_epoch=len(head_history.history["loss"]),
        callbacks=[checkpoint_cb, early_stop_cb],
    )

    print("Evaluating best model on the held-out test set...")
    best_model = tf.keras.models.load_model(MODEL_OUTPUT_PATH)
    test_loss, test_acc = best_model.evaluate(test_ds)
    print(f"Test accuracy: {test_acc:.3f} | Test loss: {test_loss:.3f}")

    CLASS_NAMES_PATH.write_text(json.dumps(class_names, indent=2), encoding="utf-8")
    print(f"Saved best model to {MODEL_OUTPUT_PATH}")
    print(f"Saved class-name index to {CLASS_NAMES_PATH}")

    merged_history = {
        key: head_history.history.get(key, []) + fine_history.history.get(key, [])
        for key in set(head_history.history) | set(fine_history.history)
    }
    history_path = MODEL_DIR / "training_history.json"
    history_path.write_text(json.dumps(merged_history, indent=2), encoding="utf-8")
    print(f"Training history written to {history_path}")


# ---------------------------------------------------------------------------
# Inference helpers
# ---------------------------------------------------------------------------
def load_class_names(path: Path = CLASS_NAMES_PATH) -> list[str]:
    """Read the class-index file written by the training loop."""
    return json.loads(path.read_text(encoding="utf-8"))


def _prepare_image(image_path: Path | BinaryIO) -> np.ndarray:
    """Match the mobile scan's full, zoomed and mirrored raw RGB views."""
    image = _read_rgb(image_path)
    zoom = image.crop((16, 16, 208, 208)).resize(IMAGE_SIZE, Image.Resampling.BILINEAR)
    return np.stack([image, ImageOps.mirror(image), zoom, ImageOps.mirror(zoom)]).astype(np.float32)


class LiteFoodModel:
    def __init__(self, path: Path):
        try:
            from ai_edge_litert.interpreter import Interpreter
        except ImportError:
            if tf is None:
                raise FileNotFoundError("Install a LiteRT or TensorFlow runtime to enable photo recognition.")
            Interpreter = tf.lite.Interpreter
        self.interpreter = Interpreter(model_path=str(path), num_threads=2)
        self.interpreter.allocate_tensors()
        self.input_index = self.interpreter.get_input_details()[0]["index"]
        self.output_index = self.interpreter.get_output_details()[0]["index"]
        self.lock = Lock()

    def predict(self, views: np.ndarray, verbose: int = 0) -> np.ndarray:
        scores = []
        with self.lock:
            for view in views:
                self.interpreter.set_tensor(self.input_index, view[None])
                self.interpreter.invoke()
                scores.append(self.interpreter.get_tensor(self.output_index)[0])
        return np.stack(scores)


def predict_top_k(
    model_path: Path,
    image_path: Path | BinaryIO,
    class_names: Iterable[str],
    k: int = 3,
    model: tf.keras.Model | LiteFoodModel | None = None,
) -> list[tuple[str, float]]:
    """Return the k most likely labels paired with their softmax probabilities."""
    model = model or tf.keras.models.load_model(model_path)
    processed = _prepare_image(image_path)
    probs = model.predict(processed, verbose=0).mean(axis=0)

    class_list = list(class_names)
    if probs.shape != (len(class_list),) or not np.isfinite(probs).all():
        raise ValueError("Invalid model output or mismatched food labels.")
    k = min(k, len(class_list))
    return [(class_list[i], float(probs[i])) for i in np.argsort(-probs)[:k]]


if __name__ == "__main__":
    train()
