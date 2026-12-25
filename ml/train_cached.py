"""CPU-friendly transfer learning with cached ImageNet features and an untouched test set."""
from pathlib import Path
import argparse
import hashlib
import json
import os

os.environ.setdefault("TF_NUM_INTRAOP_THREADS", "4")
os.environ.setdefault("TF_NUM_INTEROP_THREADS", "2")
import numpy as np
import tensorflow as tf
from PIL import Image
from tensorflow.lite.tools import flatbuffer_utils

from food_classifier_training import LiteFoodModel, _prepare_image
from prepare_dataset import OUTPUT_DIR, PROJECT_ROOT

CACHE = PROJECT_ROOT / "models" / "mobilenetv2_224_imagenet_v1"
OUT = PROJECT_ROOT / "models" / "candidate"
SEED = 42


def extract(paths, encoder):
    CACHE.mkdir(exist_ok=True, parents=True)
    pending = [p for p in paths if not (CACHE / (p.stem + ".npy")).is_file()]
    for i in range(0, len(pending), 8):
        batch = pending[i:i+8]
        pixels = np.concatenate([_prepare_image(p) for p in batch])
        vectors = encoder(pixels, training=False).numpy().reshape(len(batch), 4, 1280)
        for path, features in zip(batch, vectors):
            np.save(CACHE / path.stem, features)
        if i % 160 == 0:
            print("Encoded", i + len(batch), "of", len(pending), flush=True)
    return np.stack([np.load(CACHE / (p.stem + ".npy")) for p in paths])


def convert(model, count):
    converter = tf.lite.TFLiteConverter.from_keras_model(model)
    converter.optimizations = [tf.lite.Optimize.DEFAULT]
    converter.target_spec.supported_types = [tf.float16]
    graph_model = flatbuffer_utils.convert_bytearray_to_object(bytearray(converter.convert()))
    graph = graph_model.subgraphs[0]
    widths = [int(graph.tensors[i].shape[-1]) for i in graph.outputs]
    if widths == [1280, count]:
        graph.outputs = graph.outputs[::-1].copy()
    elif widths != [count, 1280]:
        raise ValueError(f"Unexpected scanner output sizes {widths}")
    return bytes(flatbuffer_utils.convert_object_to_bytearray(graph_model))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=OUTPUT_DIR)
    parser.add_argument("--cache-only", action="store_true")
    parser.add_argument("--output", type=Path, default=OUT)
    args = parser.parse_args()
    tf.keras.utils.set_random_seed(SEED)
    labels = sorted(p.name for p in (args.data / "train").iterdir() if p.is_dir())
    catalog = json.loads((PROJECT_ROOT / "nutrition/indian_food_nutrition.json").read_text())
    if set(labels) - set(catalog):
        raise ValueError("Each model label needs nutrition data")
    inputs = tf.keras.Input((224, 224, 3))
    cnn = tf.keras.applications.MobileNetV2(input_shape=(224, 224, 3), include_top=False, pooling="avg", weights="imagenet")
    cnn.trainable = False
    pooled = cnn(tf.keras.layers.Rescaling(1/127.5, offset=-1)(inputs), training=False)
    encoder = tf.keras.Model(inputs, pooled)
    seen = set()
    splits = {}
    manifest = {}
    for split in ("train", "val", "test"):
        paths = sorted((args.data / split).glob("*/*.png"))
        for p in paths:
            with Image.open(p) as img:
                digest = hashlib.sha256(img.tobytes()).hexdigest()
            if digest != p.stem or digest in seen:
                raise ValueError(f"Invalid or repeated photo {p}")
            seen.add(digest)
        y = np.array([labels.index(p.parent.name) for p in paths])
        if len(set(y)) != len(labels):
            raise ValueError(f"Missing classes in {split}")
        manifest[split] = [p.relative_to(args.data).as_posix() for p in paths]
        splits[split] = (paths, y)
    train, y_train = splits["train"]
    val, y_val = splits["val"]
    x = extract(train, encoder).reshape(-1, 1280)
    xv = extract(val, encoder)
    if args.cache_only:
        return
    y = np.repeat(y_train, 4)
    weights = len(y) / (len(labels) * np.bincount(y))
    head = tf.keras.Sequential([tf.keras.Input((1280,)), tf.keras.layers.Dropout(.35),
                                tf.keras.layers.Dense(len(labels), activation="softmax",
                                                      kernel_regularizer=tf.keras.regularizers.l2(.0002))])
    head.compile(optimizer=tf.keras.optimizers.Adam(.002), loss="sparse_categorical_crossentropy")
    best = -1
    rng = np.random.default_rng(SEED)
    for epoch in range(30):
        order = rng.permutation(len(y))
        for i in range(0, len(order), 64):
            ix = order[i:i+64]
            head.train_on_batch(x[ix], y[ix], sample_weight=weights[y[ix]])
        probs = head(xv.reshape(-1, 1280), training=False).numpy().reshape(len(val), 4, -1).mean(axis=1)
        score = (probs.argmax(axis=1) == y_val).mean()
        if score > best:
            best, best_weights, best_epoch = score, head.get_weights(), epoch+1
    head.set_weights(best_weights)
    scanner = tf.keras.Model(inputs, [head(pooled, training=False), pooled])
    content = convert(scanner, len(labels))
    args.output.mkdir(parents=True, exist_ok=True)
    path = args.output / "indian_food_mobilenet.tflite"
    path.write_bytes(content)
    runtime = LiteFoodModel(path)
    check = _prepare_image(val[0])
    diff = float(np.max(np.abs(runtime.predict(check) - scanner(check)[0].numpy())))
    if not np.isfinite(diff) or diff > .1:
        raise ValueError(f"TFLite parity failure {diff}")
    test, y_test = splits["test"]
    predictions = np.stack([runtime.predict(_prepare_image(p)).mean(axis=0) for p in test])
    if not np.isfinite(predictions).all():
        raise ValueError("Non-finite probabilities")
    ranks = np.argsort(-predictions, axis=1)
    correct = ranks[:,0] == y_test
    labels_hash = hashlib.sha256(json.dumps(labels, indent=2).encode("utf8")).hexdigest()
    meta = dict(labelsHash=labels_hash, classCount=len(labels), featureSize=1280, featureVersion=hashlib.sha256(content).hexdigest()[:16],
                quantization="fp16", inputShape=[1,224,224,3], inputRange=[0,255], inputDtype="float32",
                outputShape=[1,len(labels)], outputDtype="float32", modelSizeMB=round(len(content)/1024**2,2),
                kerasVsTfliteMaxDiff=round(diff,6), testViews=4, testTop1Acc=round(float(correct.mean()),4),
                testTop3Acc=round(float((ranks[:,:3] == y_test[:,None]).any(axis=1).mean()),4),
                splitCounts={name:len(rows) for name,rows in manifest.items()}, bestEpoch=best_epoch,
                validationAccuracy=round(float(best),4), seed=SEED)
    for name, value in [("indian_food_model_meta",meta), ("indian_food_class_names",labels),
                        ("split_manifest",manifest), ("per_class",{
                            label: {"correct":int(correct[y_test==i].sum()), "tested":int((y_test==i).sum())}
                            for i,label in enumerate(labels)})]:
        (args.output / (name+".json")).write_text(json.dumps(value, indent=2), encoding="utf8", newline="\n")
    print(meta)


if __name__ == "__main__":
    main()
