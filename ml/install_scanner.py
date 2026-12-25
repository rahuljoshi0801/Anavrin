"""Verify the model, label order and metadata before updating the shared scanner."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import tempfile
import numpy as np
from food_classifier_training import LiteFoodModel, PROJECT_ROOT

FILES = ("indian_food_mobilenet.tflite", "indian_food_class_names.json", "indian_food_model_meta.json")
ASSETS = PROJECT_ROOT / "mobile" / "assets"


def install(source: Path):
    model_path, label_path, meta_path = [source / name for name in FILES]
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    labels = json.loads(label_path.read_text(encoding="utf-8"))
    catalog = json.loads((PROJECT_ROOT / "nutrition/indian_food_nutrition.json").read_text(encoding="utf-8"))
    digest = hashlib.sha256(model_path.read_bytes()).hexdigest()[:16]
    if digest != meta["featureVersion"]:
        raise ValueError("Metadata does not belong to this model")
    if len(set(labels)) != len(labels) or len(labels) != meta["classCount"] or set(labels) - catalog.keys():
        raise ValueError("Check the class count, unique labels and nutrition entries")
    if meta.get("labelsHash") != hashlib.sha256(label_path.read_bytes()).hexdigest():
        raise ValueError("Labels do not match this training run")
    model = LiteFoodModel(model_path)
    tensors = model.interpreter.get_output_details()
    if [tuple(t["shape"]) for t in tensors] != [(1, len(labels)), (1, 1280)]:
        raise ValueError("Unexpected output order or feature size")
    probs = model.predict(np.zeros((1,224,224,3), dtype=np.float32))
    if not np.isfinite(probs).all() or abs(probs.sum() - 1) > 1e-4:
        raise ValueError("Expected normalized model probabilities")
    backup = Path(tempfile.mkdtemp(prefix="scanner-backup-", dir=PROJECT_ROOT / "models"))
    for name in FILES:
        if (ASSETS / name).exists():
            shutil.copy2(ASSETS / name, backup / name)
    try:
        for name in FILES:
            shutil.copy2(source / name, ASSETS / name)
    except Exception:
        for name in FILES:
            if (backup / name).exists():
                shutil.copy2(backup / name, ASSETS / name)
        raise
    print(f"Installed {len(labels)} classes. Previous assets saved in {backup}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    install(parser.parse_args().source)
