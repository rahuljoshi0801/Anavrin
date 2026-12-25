"""Utility to consolidate raw Indian-food datasets into train/val/test splits.

Usage example:

    python ml/prepare_dataset.py \
        --manifest datasets_manifest.json \
        --train-ratio 0.7 --val-ratio 0.15 --test-ratio 0.15

The manifest JSON expects:
{
  "sources": [
    {"name": "kaggle_indian_food", "path": "data/raw/kaggle_indian_food"},
    {"name": "open_images_curries", "path": "data/raw/open_images_curries"}
  ]
}

Each ``path`` should point to a directory that contains class folders
(``<class_name>/<image files>``). Images are copied into
``data/clean_food/{train,val,test}/<class_name>/``.
"""
from __future__ import annotations

import argparse
import json
import random
import hashlib
from PIL import Image, ImageOps
from pathlib import Path
from typing import Dict, List, Sequence

PROJECT_ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = PROJECT_ROOT / "data" / "raw"
OUTPUT_DIR = PROJECT_ROOT / "data" / "clean_food"
SUPPORTED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".jfif"}


def load_manifest(manifest_path: Path) -> List[Dict[str, str]]:
    data = json.loads(manifest_path.read_text())
    sources = data.get("sources", [])
    if not sources:
        raise ValueError("Manifest must contain a non-empty 'sources' array.")
    return sources


def collect_images(source_dir: Path) -> Dict[str, List[Path]]:
    if not source_dir.exists():
        raise FileNotFoundError(f"Source directory '{source_dir}' does not exist.")

    class_map: Dict[str, List[Path]] = {}
    for class_dir in sorted(source_dir.iterdir()):
        if not class_dir.is_dir():
            continue
        class_name = class_dir.name.lower().replace(" ", "_")
        files = [
            path
            for path in class_dir.rglob("*")
            if path.is_file() and path.suffix.lower() in SUPPORTED_EXTENSIONS
        ]
        if files:
            class_map.setdefault(class_name, []).extend(files)
    return class_map


def split_files(
    files: Sequence[Path],
    train_ratio: float,
    val_ratio: float,
    test_ratio: float,
) -> Dict[str, List[Path]]:
    if min(train_ratio, val_ratio, test_ratio) <= 0 or abs(train_ratio + val_ratio + test_ratio - 1) > 1e-8:
        raise ValueError("Split ratios must sum to 1.0")

    files = list(files)
    random.shuffle(files)
    n_total = len(files)
    n_train = int(n_total * train_ratio)
    n_val = int(n_total * val_ratio)

    return {
        "train": files[:n_train],
        "val": files[n_train : n_train + n_val],
        "test": files[n_train + n_val :],
    }


def pixels(path):
    with Image.open(path) as image:
        return ImageOps.exif_transpose(image).convert("RGB").resize((224, 224), Image.Resampling.BILINEAR)


def prepare(aggregated, output, ratios=(0.7, 0.15, 0.15), seed=42):
    """Split normalized image content, excluding repeats and ambiguous labels."""
    groups, originals = {}, {}
    for label, paths in sorted(aggregated.items()):
        for path in sorted(paths):
            digest = hashlib.sha256(pixels(path).tobytes()).hexdigest()
            groups.setdefault(digest, set()).add(label)
            originals.setdefault(digest, path)
    unique = {label: [] for label in aggregated}
    for digest, labels in groups.items():
        if len(labels) == 1:
            unique[next(iter(labels))].append(Path(digest + ".png"))
    random.seed(seed)
    plan = {}
    for label, keys in sorted(unique.items()):
        if len(keys) < 10:
            raise ValueError(f"Insufficient unique images for {label}")
        for split, files in split_files(sorted(keys), *ratios).items():
            if not files:
                raise ValueError(f"Empty {split} partition for {label}")
            for name in files:
                plan[name.stem] = output / split / label / name
    if not plan:
        raise ValueError("No images found")
    expected = set(plan.values())
    for path in output.rglob("*"):
        if path.is_file() and path not in expected:
            raise ValueError(f"Use a fresh --output directory to avoid mixing splits. Found {path}")
    for digest, dest in plan.items():
        dest.parent.mkdir(parents=True, exist_ok=True)
        if dest.exists():
            if hashlib.sha256(pixels(dest).tobytes()).hexdigest() != digest:
                raise ValueError(f"Modified file: {dest}")
            continue
        pixels(originals[digest]).save(dest, compress_level=1)
    print("Inputs", sum(map(len, aggregated.values())), "unique usable", len(plan),
          "conflicts", sum(len(labels) > 1 for labels in groups.values()))
    for split in ("train", "val", "test"):
        print(split, sum(p.parent.parent.name == split for p in plan.values()))
    return plan


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default=PROJECT_ROOT / "datasets_manifest.json")
    parser.add_argument("--output", type=Path, default=OUTPUT_DIR)
    parser.add_argument("--train-ratio", type=float, default=0.7)
    parser.add_argument("--val-ratio", type=float, default=0.15)
    parser.add_argument("--test-ratio", type=float, default=0.15)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()


    sources = load_manifest(args.manifest)
    aggregated: Dict[str, List[Path]] = {}

    for source in sources:
        source_path = Path(source.get("path", ""))
        if not source_path.is_absolute():
            source_path = PROJECT_ROOT / source_path
        print(f"Scanning {source['name']} at {source_path} ...")
        source_map = collect_images(source_path)
        for class_name, paths in source_map.items():
            aggregated.setdefault(class_name, []).extend(paths)

    print(f"Found {len(aggregated)} classes across {len(sources)} sources.")

    prepare(aggregated, args.output, (args.train_ratio, args.val_ratio, args.test_ratio), args.seed)


if __name__ == "__main__":
    main()
