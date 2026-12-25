# Train and verify the food scanner

For inference, the website and mobile app share three scanner files under `mobile/assets`. Training is optional. The installed 96-dish Colab model combines Food20 v1 and Indian Food Images v5. The 71 additions to the earlier 25-dish catalog use [reference portions and estimated recipes](../nutrition/scanner_estimates.md).

## Expanded scanner (Colab)

Upload `ml/train_indian_food_colab.ipynb` to Colab, choose a GPU and run all cells. The downloaded ZIP contains a `mobile/assets` directory and separate evaluation reports. Extract into a new directory (not over the app) and run `python ml/install_scanner.py <extracted-directory>/mobile/assets`. Older notebook exports lack a label hash. Check the ordered labels against the per-dish report and sorted split manifest before adding a hash; do not simply disable the installer checks.

The installed scanner (feature version `6fce6d8411674dd3`) used 3,997 training, 901 validation and 901 test images. The exported four-view model scored 587/901 first-choice (65.15%) and 739/901 top-three (82.02%). On the 57 matching pixel hashes in both models' test partitions, the 25-dish model scored 45/57 first-choice and 55/57 top-three; the 96-dish model scored 40/57 and 47/57. This small sample does not establish performance on phone photos. Use the broader model for coverage, not as a guaranteed accuracy improvement.

## Local evaluation

The previous 25-dish model identified 277 of 332 test images on the first guess (83.43%) and 314 of 332 within the first three guesses (94.58%). Its five additions to Food20 are dal tadka (mapped to dal), dal makhani, jalebi, kadai paneer and poha. They account for 40 test photos. Individual class samples are small. Users confirm each match.

The 20-dish reference run scored 86.30% top-1 and 95.89% top-3 on its own 292-image test partition. Class composition and splits differ, so the scores do not measure a change on identical test images. [Per-class counts and training details](evaluation.json) document both runs.

## Reproduce the CPU pipeline

From the repository root in a Python 3.11 environment, run

```sh
python -m pip install -r requirements-ml.txt
python ml/download_food20.py
python ml/expand_dataset.py
python ml/train_cached.py --data data/expanded_food --output models/expanded
```

The download scripts use KaggleHub. Check source dataset licenses before redistributing images. To reuse a download, supply `--source` to `expand_dataset.py` with the extracted Indian Food Images folder. For the smaller Food20 run, use `python ml/prepare_dataset.py` and `python ml/train_cached.py` instead.

The splitter corrects EXIF orientation and compares decoded 224 × 224 RGB pixels. It discards duplicate inputs and images with conflicting labels before splitting each class. It refuses to mix stale files into an existing output directory. Exact pixel matching cannot exclude every near duplicate.

Training caches four views per photo from an ImageNet MobileNetV2 backbone. The classifier head uses class weighting and dropout. Validation selects the best epoch. The test set is evaluated using the exported FP16 TFLite model. Check `per_class.json`, `split_manifest.json` and `indian_food_model_meta.json` in the output directory. Results can vary by TensorFlow build and hardware.

## Install a verified training run

```sh
python ml/install_scanner.py models/expanded
```

The installer checks labels, metadata, output tensors and a sample prediction. It backs up the previous scanner under `models`. Restart Flask and rebuild the mobile bundle after replacing assets. Keep the nutrition catalog and its mobile copy aligned.

The CPU workflow above reproduces the earlier 25-dish variant, not the Colab model. Review the missing-nutrition report before integrating future exports. For local Keras inference set `ANAVRIN_MODEL=keras` in a TensorFlow environment with both Keras weights and labels in `models`.
