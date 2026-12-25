# The Journey of Anavrin: From Indian-Food Web Prototype to Offline Mobile AI

> **Project:** Anavrin (`ai-fitness-monitor-R1`)  
> **Author:** Rahul Joshi  
> **Final Outcome:** An offline-first **React Native (Expo)** mobile app powered by an on-device **4.65 MB FP16 MobileNetV2** model (**82.33% Top-1 / 93.33% Top-3** accuracy across 20 Indian dishes), paired with portion-calibrated nutrition tracking, **Mifflin-St Jeor** BMR/TDEE math, local SQLite storage, and a debugged Flask web companion.

---

## Act I — The Problem & The First Prototype

Most mainstream fitness apps share the same blind spots for Indian users: they sit behind subscriptions, rely on external APIs, treat Western portions as the default, and split meals, workouts, and steps into separate silos. **Anavrin** began as a simple goal — unify food logging, movement, and heart rate into one affordable, Indian-food-first assistant.

The **Round 1 prototype** took shape as a lightweight web app:
- **Backend:** Python with **Flask** and **SQLite** (`storage.py`) handling user auth, check-in history, rule-based calorie estimates, and a `/analyze-hr` endpoint.
- **Frontend:** A single-page check-in interface (`templates/index.html`, `static/style.css`) with meal photo upload, Indian dish checkboxes, body stats, daily steps, and a **Web Bluetooth API** heart-rate monitor card (`0x180D` / `0x2A37`).
- **ML Blueprint:** An initial MobileNetV2 training script (`ml/food_classifier_training.py`) and dataset-splitting utilities (`ml/prepare_dataset.py`, `tools/split_dataset.py`).

It proved the concept, yet before scaling it to a phone app, a deep technical audit revealed several hidden roadblocks waiting underneath.

---

## Act II — Looking Under the Hood: Bugs Caught Before Scaling

A systematic review of every source file, database schema, and endpoint uncovered issues that would have broken both the web app and any model trained from it:

| Area | Issue Found | Why It Mattered | Fix Applied |
| :--- | :--- | :--- | :--- |
| **Auth** | `login()` called `find_user_by_email(email)` without `include_sensitive=True` | Every valid login crashed with `KeyError: 'password_hash'` (HTTP 500) | Passed `include_sensitive=True` and added backend validation |
| **Frontend JS** | `{{ user or 'null' }}` & `{{ history or [] \| tojson }}` | Jinja rendered HTML-escaped Python dicts, throwing a JS `SyntaxError` that killed the whole page script on sign-in | Switched to `{{ (user if user else None) \| tojson }}` and `{{ (history or []) \| tojson }}` |
| **CSS Cascade** | `.hidden` appeared *before* `.hr-compat-warning` and `.hr-age-note` (`display: flex`) | Warning banners stayed stuck visible even in supported browsers or after entering age | Enforced `.hidden { display: none !important; }` |
| **Food Data** | `biryani` checkbox had no entry in `FOOD_CALORIES` | Selecting biryani always added `0 kcal` | Unified all foods into a shared JSON nutrition table |
| **Calorie Math** | Activity bonuses were added to `maintenanceCalories` *and* subtracted from `calorieIntake` | Exercise was double-counted, skewing Bulk/Cut/Maintain advice; body stats were ignored | Replaced with **Mifflin-St Jeor** BMR/TDEE comparing total intake directly to TDEE |
| **Heart Rate** | `state.readings` was capped at 60 items by `.shift()` | Backend only analyzed the last 60 readings while claiming full session duration | Separated full session `readings` from the 60-point `sparklineReadings` buffer |
| **ML Pipeline** | `mobilenet_v2.preprocess_input()` ran both *inside* the model and *again* in `_prepare_image()` | Collapsed RGB values from `[0, 255]` → `[-1.008, -0.992]`, crippling inference accuracy | Kept preprocessing strictly inside the model graph |
| **Storage & Security** | Deprecated `datetime.utcnow()`, unclosed SQLite handles, hardcoded `SECRET_KEY`, unconditional `debug=True` | Handle leaks on Windows, weak production defaults | Adopted `datetime.now(timezone.utc)`, `contextlib.closing`, env-driven config, upload limits |

Fixing these turned a fragile demo into a reliable foundation — and clarified exactly what the mobile app needed to get right.

---

## Act III — Choosing the Right Architecture for a Phone App

When taking Anavrin to mobile, one critical design question stood out: **should the neural network try to guess exact calories directly from a photo?**

A single 2D RGB photograph cannot reliably measure hidden oil, ghee, sugar, bowl depth, or exact gram weight — especially in Indian curries and mixed plates. Instead of chasing noisy black-box regression, we chose a **practical, transparent hybrid pipeline**:

```mermaid
flowchart LR
    A["Camera / Gallery Photo"] --> B["Resize & Decode (224x224 RGB)"]
    B --> C["On-Device MobileNetV2 (.tflite)"]
    C --> D["Top-3 Dishes + Confidence"]
    D --> E["User Confirms Dish & Portion (S/M/L)"]
    E --> F["Nutrition Engine (indian_food_nutrition.json)"]
    G["Age / Sex / Height / Weight / Steps / HR"] --> H["Mifflin-St Jeor TDEE Engine"]
    F --> I["Daily Calories, Macros & Goal"]
    H --> I
    I --> J["Offline SQLite Storage"]
```

Key architectural decisions:
- **Framework:** **React Native + Expo (SDK 58, TypeScript)** — leverages existing Node/npm tooling and ships to Android and iOS from one codebase.
- **Inference:** **On-device TensorFlow Lite (`.tflite`)** via `react-native-fast-tflite` — zero server cost, fast responses, works completely offline.
- **Storage:** **Offline-first** using `expo-sqlite` for profile stats, logged meals, and daily activity history.
- **Build strategy:** Recognizing upfront that native C++ Nitro/TFLite modules cannot run inside standard Expo Go, we configured **EAS Cloud Build** (`eas.json`) so Android APKs can be built in the cloud from Windows without installing Android Studio.

---

## Act IV — Building a Single Source of Truth (Nutrition & Math)

To prevent the web prototype and mobile app from drifting apart, we centralized dish nutrition in **`nutrition/indian_food_nutrition.json`** — synced straight into `mobile/assets/indian_food_nutrition.json`. Each entry stores:
- Display name and household serving label (e.g., `1 piece (40g)`, `1 katori (150g)`, `1 cup (200g)`)
- Calories, protein (`g`), carbs (`g`), and fat (`g`)
- Calibrated **`small` / `medium` / `large`** portion multipliers (plus custom `±0.25×` stepping on mobile)

On the calculation side, both **`app.py`** and **`mobile/src/engine/tdee.ts`** implement identical **Mifflin-St Jeor** math:
- **BMR:** `10 × weight_kg + 6.25 × height_cm - 5 × age + s` (`+5` male, `-161` female, `-78` neutral midpoint)
- **TDEE:** `BMR × 1.2 + extra_steps_above_3000 × 0.035 + workout_burn`
- **Goal recommendation:** Compares total daily calorie intake directly against TDEE with a ±150 kcal maintenance buffer (`Cut` / `Maintain` / `Bulk`), alongside macro targets (~`1.6 g/kg` protein, ~`28%` fat, remaining carbs).
- **Heart-rate analysis:** Uses Heart Rate Reserve (HRR) for exertion/recovery scoring (`0–100`), 5 standard `% max HR` zones, dominant-zone intensity inference, and coaching insights.

---

## Act V — Dataset Acquisition & Training MobileNetV2

### 1. Staging `food20dataset`
Using **`kagglehub`**, we wrote `ml/download_food20.py` to pull **`cdart99/food20dataset`** (**20 Indian dishes × 100 images = 2,000 images**, 435 MB) without requiring a manual Kaggle API login.

The script automatically checked every normalized class name against our nutrition JSON and caught **13 unmapped keys/spelling variants** right away:
- **Spelling aliases:** `biriyani`, `butternaan`, `chappati`, `idly`
- **New dishes added:** `bisibelebath`, `chaat`, `halwa`, `kathi_roll`, `meduvadai`, `noodles`, `paniyaram`, `poori`, `ven_pongal`

After updating the nutrition database, `ml/prepare_dataset.py` verified **20/20 class coverage** and split the dataset cleanly into `data/indian_food/{train,val,test}/` (**70 / 15 / 15 per class** → 1,400 train, 300 val, 300 test).

### 2. Why Google Colab T4 GPU?
With local download bandwidth averaging ~250 KB/s, pulling TensorFlow locally (~500 MB) and training on a laptop CPU would have taken far too long. Instead, we created a self-contained, validated notebook — **`ml/train_food20_colab.ipynb`** — that:
1. Downloads `cdart99/food20dataset` *directly inside Colab* in seconds.
2. Applies identical class normalization and `70/15/15` splitting (seed `1337`).
3. Builds a **MobileNetV2** model with:
   - Data augmentation (`RandomFlip`, `RandomRotation(0.08)`, `RandomZoom(0.1)`, `RandomContrast(0.1)`)
   - **Baked-in `mobilenet_v2.preprocess_input`** so inference always expects raw `[0, 255]` RGB floats
   - Lightweight head: `GlobalAveragePooling2D → Dropout(0.3) → Dense(128, relu) → Dropout(0.4) → Dense(20, softmax)`
4. Trains in **two phases**:
   - **Phase 1 (epochs 0–11):** Frozen ImageNet backbone, head trained with Adam (`lr=1e-3`).
   - **Phase 2 (epochs 12–26):** Unfroze the top **30 layers** of MobileNetV2 and fine-tuned gently (`lr=1e-5`) with `ModelCheckpoint` (best `val_accuracy`) and `EarlyStopping` (patience `6`).

### 3. Training Results & Error Analysis

![MobileNetV2 Two-Phase Training Curves](C:/Users/acer/.gemini/antigravity/brain/77653f2b-64cd-4235-9791-8bf671a44dac/training_curves.png)

- At epoch 12 (the dashed fine-tuning boundary), training accuracy dipped briefly and loss spiked — a normal response as newly unfrozen backbone layers adapt their gradients — before recovering smoothly and converging with validation accuracy right around **~85%**, showing very little overfitting.

![Test Set Confusion Matrix Across 20 Indian Dishes](C:/Users/acer/.gemini/antigravity/brain/77653f2b-64cd-4235-9791-8bf671a44dac/confusion_matrix.png)

- **Hold-out Test Set (300 images):** **82.33% Top-1 Accuracy** · **93.33% Top-3 Accuracy**
- **Best-recognized dishes:** `kathi_roll`, `samosa`, and `vada_pav` (**15/15 = 100%**); `biriyani`, `noodles`, and `tandoori_chicken` (**14/15 = 93.3%**).
- **Main visual confusions:**
  - `upma` ↔ `ven_pongal` (6 misclassified — both are pale, soft South Indian grains with similar garnishes)
  - `bisibelebath` ↔ `upma` / `ven_pongal` / `halwa` (7/15 correct)
  - `paniyaram` → `gulab_jamun` (3 misclassified — both are round, golden-brown pieces)
- Because **Top-3 accuracy reaches 93.33%**, displaying the Top-3 predictions for one-tap confirmation turns those look-alike errors into a minor UX step rather than a dead end.

---

## Act VI — Exporting to the Pocket: TFLite & On-Device Inference

From Colab, we exported the best Keras checkpoint with **FP16 post-training quantization** and downloaded three artifacts directly into `mobile/assets/`:

| File | Size | Role in the App |
| :--- | :--- | :--- |
| `indian_food_mobilenet.tflite` | **4.65 MB** | Quantized MobileNetV2 neural network running locally on the phone (`[1, 224, 224, 3]` `float32` `[0, 255]` → `[1, 20]` probabilities) |
| `indian_food_class_names.json` | 279 B | Ordered index-to-label map (`0`–`19`) linking model outputs to dish names in the nutrition database |
| `indian_food_model_meta.json` | 342 B | Export metadata & parity proof: Keras vs. TFLite max diff `0.008217`, `testTop1Acc: 0.8233`, `testTop3Acc: 0.9333` |

In the React Native app (`mobile/src/ml/foodClassifier.ts`), live inference follows a clean, pure-JS preprocessing bridge so input tensors match Keras **1:1**:
1. **`expo-image-manipulator`** resizes the photo to `224×224` JPEG and returns base64.
2. **`base64-js`** + **`jpeg-js`** decode raw RGBA bytes in JavaScript without extra native image libraries.
3. Alpha is stripped into a **`Float32Array(224 × 224 × 3)`** holding raw `[0, 255]` RGB values (no double normalization).
4. **`react-native-fast-tflite` (v3.0.1)** runs `model.run([inputBuffer])` over Nitro Modules (`react-native-nitro-modules`) and returns `ArrayBuffer[]`.
5. Output probabilities are sorted and mapped through `indian_food_class_names.json` to display the **Top-3 dish suggestions** with confidence percentages.
6. The `require("react-native-fast-tflite")` call is **lazy-loaded inside `try/catch`**, so the app still opens cleanly inside Expo Go (with manual search/logging) without crashing when native Nitro modules aren't linked.

---

## Act VII — Designing the Offline-First Mobile App

The mobile app (`mobile/`) organizes everything into four focused screens wired via a clean bottom tab bar in `App.tsx`:

1. **Today (`DashboardScreen.tsx`)** — Calories eaten vs. TDEE progress bar, `Bulk / Cut / Maintain` badge, Protein/Carbs/Fat bars, Steps/Burned/BMI/BMR cards, coaching insight, and today's logged meals.
2. **Scan (`ScanMealScreen.tsx`)** — Camera/gallery capture (`expo-image-picker`), on-device MobileNetV2 Top-3 predictions with confidence indicator, meal slot picker (`breakfast / lunch / dinner / snack`), **`S / M / L`** portion presets + `±0.25×` stepper, live kcal/macro totals, and instant search across all Indian dishes.
3. **Activity & HR (`ActivityScreen.tsx`)** — Steps, workout intensity, notes, manual BPM logger with live zone classification, HR-reserve exertion/recovery score, and one-tap apply of HR-inferred intensity.
4. **Profile & History (`ProfileScreen.tsx`)** — Name, age, sex, height, weight, resting HR (driving Mifflin-St Jeor TDEE/BMI), plus recent 7-day calorie totals loaded from `expo-sqlite`.

### Verification Summary
- **Backend & Web:** `py_compile` passed across all 6 Python scripts; isolated temp-DB tests passed for `/register`, `/login` (valid & invalid), logged-in JSON serialization on `GET /`, `/analyze` (legacy + portion multipliers + BMR/TDEE/macros), `/nutrition`, `/login`, `/register`, and `/analyze-hr`.
- **ML Pipeline:** All 20 `food20` classes mapped 1:1 in `indian_food_nutrition.json` (`missing: []`); Colab notebook JSON and cell AST validated; FP16 TFLite parity diff `0.008217`.
- **Mobile App:** `npx tsc --noEmit` exited with **0 errors** across all screens, engines, SQLite storage, and `react-native-fast-tflite@3.0.1` bindings; asset file size matches metadata (`4.65 MB`).

---

## Tools, Frameworks & Methods Summary

| Layer | Tools & Libraries | Methods Implemented |
| :--- | :--- | :--- |
| **Web Backend** | Python 3.11 / 3.14, Flask, Werkzeug, SQLite3 | REST API, salted password hashing, session auth, context-managed DB access, input validation |
| **Web Frontend** | HTML5, CSS3, Vanilla JS, Web Bluetooth API | Responsive check-in UI, live BLE HR streaming (`0x180D` / `0x2A37`), rolling SVG sparkline |
| **Data & ML** | `kagglehub`, NumPy, Pillow, TensorFlow / Keras 2.17, scikit-learn, Matplotlib, Google Colab (T4 GPU) | Automated dataset ingestion & normalization, 70/15/15 split, 2-phase MobileNetV2 transfer learning, data augmentation, baked-in preprocessing, confusion-matrix error analysis, FP16 TFLite quantization & parity verification |
| **Mobile App** | React Native 0.88, Expo SDK 58, TypeScript 6, `expo-sqlite`, `expo-image-picker`, `expo-image-manipulator`, `react-native-fast-tflite` v3, `react-native-nitro-modules`, `jpeg-js`, `base64-js`, `@expo/vector-icons` | Offline-first SQLite persistence, pure-JS JPEG-to-RGB tensor decoding, on-device Top-K inference with low-confidence fallback, household portion multipliers, Mifflin-St Jeor BMR/TDEE, HR-reserve exertion & zone modeling |
| **Build & Config** | Metro (`metro.config.js`), EAS Build (`eas.json`), Git | `.tflite` asset bundling, lazy native-module loading, cloud Android APK build profiles |

---

## What Comes Next

1. **Build & test the real Android APK** using EAS Cloud Build (`eas login` → `eas build --profile development --platform android` or `--profile preview` for a standalone APK) and benchmark real-world phone camera photos.
2. **Add live BLE Heart Rate** on mobile via `react-native-ble-plx` inside the same Expo Development Build.
3. **Improve hard-class separation** (`upma` vs. `ven_pongal`, `bisibelebath`, `paniyaram`) by adding more real-world smartphone photos or fine-tuning on a curated subset of the 80-class Indian Food dataset.
4. **Support multi-dish thalis** (object detection via YOLOv8n / EfficientDet-Lite) so a single plate photo can detect several dishes at once instead of one dominant dish.
5. **Cloud sync & analytics** — optionally sync `expo-sqlite` meals back to the Flask API, add weekly consistency charts, streak counters, and CSV/PDF exports.
