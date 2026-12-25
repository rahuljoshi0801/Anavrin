"""Compatibility entry point for the shared, deduplicating splitter."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ml.prepare_dataset import main

if __name__ == "__main__":
    main()
