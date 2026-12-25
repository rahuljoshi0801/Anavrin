"""Download cdart99/food20dataset via kagglehub and stage class folders in data/raw/.

Usage:
    py -3.11 ml/download_food20.py
"""
from __future__ import annotations

import json
import re
import shutil
from pathlib import Path

import kagglehub

PROJECT_ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = PROJECT_ROOT / "data" / "raw"
NUTRITION_PATH = PROJECT_ROOT / "nutrition" / "indian_food_nutrition.json"
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


def normalize_name(name: str) -> str:
    cleaned = re.sub(r"[\s\-]+", "_", name.strip().lower())
    return re.sub(r"[^a-z0-9_]", "", cleaned)


def find_class_dirs(root: Path) -> list[Path]:
    """Find leaf-ish directories that directly contain images."""
    found: list[Path] = []
    for d in sorted(root.rglob("*")):
        if not d.is_dir():
            continue
        imgs = [p for p in d.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXTS]
        if len(imgs) >= 5:
            found.append(d)
    return found


def main() -> None:
    print("Downloading cdart99/food20dataset via kagglehub...")
    dataset_path = Path(kagglehub.dataset_download("cdart99/food20dataset"))
    print(f"Downloaded to: {dataset_path}")

    class_dirs = find_class_dirs(dataset_path)
    if not class_dirs:
        raise RuntimeError(
            f"Could not find class folders with images inside '{dataset_path}'."
        )

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    counts: dict[str, int] = {}

    for class_dir in class_dirs:
        raw_name = class_dir.name
        norm_name = normalize_name(raw_name)
        target_dir = RAW_DIR / norm_name
        target_dir.mkdir(parents=True, exist_ok=True)
        copied = 0
        for img in sorted(class_dir.iterdir()):
            if img.is_file() and img.suffix.lower() in IMAGE_EXTS:
                dest = target_dir / f"{class_dir.parent.name}_{img.name}"
                if not dest.exists():
                    shutil.copy2(img, dest)
                copied += 1
        counts[norm_name] = counts.get(norm_name, 0) + copied

    print(f"\nStaged {len(counts)} classes under {RAW_DIR}:")
    nutrition = (
        json.loads(NUTRITION_PATH.read_text(encoding="utf-8"))
        if NUTRITION_PATH.exists()
        else {}
    )
    missing_nutrition: list[str] = []
    for name in sorted(counts):
        status = "OK" if name in nutrition else "MISSING in nutrition JSON"
        if name not in nutrition:
            missing_nutrition.append(name)
        print(f"  - {name}: {counts[name]} images [{status}]")

    if missing_nutrition:
        print("\nClasses needing entries in nutrition/indian_food_nutrition.json:")
        print("  ", ", ".join(missing_nutrition))
    else:
        print("\nAll classes are mapped in nutrition/indian_food_nutrition.json!")


if __name__ == "__main__":
    main()
