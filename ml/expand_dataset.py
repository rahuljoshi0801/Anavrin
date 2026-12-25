"""Add five nutrition-backed classes from Indian Food Images v5 to Food20."""
import argparse
from pathlib import Path
from prepare_dataset import PROJECT_ROOT, RAW_DIR, collect_images, prepare

DATASET = "iamsouravbanerjee/indian-food-images-dataset/versions/5"
EXTRA_CLASSES = {"dal_tadka": "dal", "dal_makhani": "dal_makhani", "jalebi": "jalebi",
                 "kadai_paneer": "kadai_paneer", "poha": "poha"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, help="Already extracted Indian Food Images directory")
    args = parser.parse_args()
    root = args.source
    if root is None:
        import kagglehub
        root = Path(kagglehub.dataset_download(DATASET))
    roots = {p.parent for p in root.rglob("dal_tadka") if p.is_dir()}
    if len(roots) != 1:
        raise ValueError("Expected one folder of Indian Food Images classes.")
    extra = collect_images(roots.pop())
    classes = collect_images(RAW_DIR)
    for source, label in EXTRA_CLASSES.items():
        classes.setdefault(label, []).extend(extra[source])
    prepare(classes, PROJECT_ROOT / "data" / "expanded_food")


if __name__ == "__main__":
    main()
