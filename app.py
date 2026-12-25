from __future__ import annotations

import json
import os
import secrets
import math
from datetime import date, timedelta, datetime, timezone
from PIL import Image
from pathlib import Path
from threading import Lock

from flask import Flask, jsonify, redirect, render_template, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

from storage import (
    create_user,
    fetch_recent_check_ins,
    find_user_by_email,
    find_user_by_id,
    init_db,
    record_check_in,
)

from ml.food_classifier_training import (
    CLASS_NAMES_PATH, LiteFoodModel, MODEL_OUTPUT_PATH, load_class_names, predict_top_k, tf,
)

PROJECT_ROOT = Path(__file__).resolve().parent
NUTRITION_PATH = PROJECT_ROOT / "nutrition" / "indian_food_nutrition.json"

app = Flask(__name__)
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY") or secrets.token_hex(32)
app.config["MAX_CONTENT_LENGTH"] = 10 * 1024 * 1024  # 10 MB upload limit
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
init_db()

MODEL_PATH = MODEL_OUTPUT_PATH
CLASS_NAMES_FILE = CLASS_NAMES_PATH
ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
FOOD_MODEL = None
CLASS_NAMES: list[str] = []
MODEL_LOAD_LOCK = Lock()
MOBILE_ASSETS = PROJECT_ROOT / "mobile" / "assets"
FOOD_ALIASES = {"chappati": "roti", "chapati": "roti", "idly": "idli", "biriyani": "biryani", "butternaan": "butter_naan"}


def load_nutrition_db() -> dict[str, dict]:
    if NUTRITION_PATH.exists():
        return json.loads(NUTRITION_PATH.read_text(encoding="utf-8"))
    return {}


FOOD_NUTRITION: dict[str, dict] = load_nutrition_db()
FOOD_CALORIES: dict[str, int] = {
    key: int(round(entry["calories"])) for key, entry in FOOD_NUTRITION.items()
}

# Core quick-pick dishes shown by default on the web check-in form.
WEB_FOOD_KEYS = [
    "roti",
    "rice",
    "dal",
    "sabzi",
    "paneer",
    "idli",
    "dosa",
    "curd",
    "biryani",
]

# Simplified calories burned for workout intensity buckets.
WORKOUT_INTENSITY_BURN = {
    "rest": 0,
    "low": 120,
    "medium": 220,
    "high": 340,
}

STEP_CALORIES_PER_STEP = 0.035  # ~35 kcal per 1,000 steps
BASE_STEP_ALLOWANCE = 3000      # Everyday baseline steps already inside BMR × 1.2
SEDENTARY_MULTIPLIER = 1.2
BASE_MAINTENANCE = 2000


def parse_items(data):
    items = data.get("foodItems")
    if items is None:
        foods = data.get("foods", [])
        if not isinstance(foods, list):
            raise ValueError("Expected a list of foods.")
        items = [{"id": food} for food in foods]
    if not isinstance(items, list) or len(items) > 100:
        raise ValueError("Expected up to 100 food items.")
    normalized = []
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str):
            raise ValueError("Invalid food item.")
        food = FOOD_ALIASES.get(item["id"], item["id"])
        slot = item.get("slot", "lunch")
        if food not in FOOD_NUTRITION or slot not in ("breakfast", "lunch", "dinner", "snack"):
            raise ValueError("Unknown dish or meal.")
        amount = float(item.get("multiplier", 1))
        if not 0 < amount <= 50:
            raise ValueError("Use a positive serving count up to 50.")
        normalized.append({"id": food, "multiplier": amount, "slot": slot})
    return normalized


def estimate_nutrition_totals(selected_foods, food_items=None):
    items = food_items if food_items is not None else parse_items({"foods": selected_foods})
    totals = {}
    for key in ("calories", "proteinG", "carbsG", "fatG"):
        value = sum(FOOD_NUTRITION[item["id"]][key] * item.get("multiplier", 1) for item in items)
        totals[key] = math.floor(value + 0.5) if key == "calories" else math.floor(value * 10 + 0.5) / 10
    return totals


def estimate_calories_burned(step_count: int, workout_intensity: str) -> int:
    steps_burn = math.floor(max(0, step_count) * STEP_CALORIES_PER_STEP + 0.5)
    workout_burn = WORKOUT_INTENSITY_BURN.get(workout_intensity, 0)
    return steps_burn + workout_burn


def calculate_bmr(
    weight_kg: float,
    height_cm: float,
    age: int,
    sex: str = "unspecified",
) -> float | None:
    """Mifflin-St Jeor BMR equation."""
    if weight_kg <= 0 or height_cm <= 0 or age <= 0:
        return None
    base = 10 * weight_kg + 6.25 * height_cm - 5 * age
    sex_key = (sex or "unspecified").lower()
    if sex_key == "male":
        return base + 5
    if sex_key == "female":
        return base - 161
    return base - 78  # Neutral midpoint when sex isn't specified


def estimate_maintenance(
    step_count: int,
    workout_intensity: str,
    height_cm: float = 0,
    weight_kg: float = 0,
    age: int = 30,
    sex: str = "unspecified",
) -> int:
    """Estimate daily maintenance calories (TDEE) without double-counting exercise."""
    bmr = calculate_bmr(weight_kg, height_cm, age, sex)
    extra_steps = max(0, step_count - BASE_STEP_ALLOWANCE)
    step_bonus = math.floor(extra_steps * STEP_CALORIES_PER_STEP + 0.5)
    workout_burn = WORKOUT_INTENSITY_BURN.get(workout_intensity, 0)
    if bmr is None:
        return BASE_MAINTENANCE + step_bonus + workout_burn
    return math.floor(bmr * SEDENTARY_MULTIPLIER + step_bonus + workout_burn + 0.5)


def calculate_bmi(height_cm: float, weight_kg: float) -> tuple[float | None, str | None]:
    """Return BMI and a coarse category if data is available."""
    if height_cm <= 0 or weight_kg <= 0:
        return None, None
    height_m = height_cm / 100
    bmi = weight_kg / (height_m**2)

    if bmi < 18.5:
        category = "Underweight"
    elif bmi < 25:
        category = "Normal"
    elif bmi < 30:
        category = "Overweight"
    else:
        category = "Obese"

    return bmi, category


def ensure_model_loaded() -> None:
    global FOOD_MODEL, CLASS_NAMES
    with MODEL_LOAD_LOCK:
        if FOOD_MODEL is not None:
            return
        if (os.environ.get("ANAVRIN_MODEL") == "keras" and tf is not None
                and MODEL_PATH.is_file() and CLASS_NAMES_FILE.is_file()):
            CLASS_NAMES = load_class_names(CLASS_NAMES_FILE)
            FOOD_MODEL = tf.keras.models.load_model(MODEL_PATH, compile=False)
        else:
            lite_path = MOBILE_ASSETS / "indian_food_mobilenet.tflite"
            labels_path = MOBILE_ASSETS / "indian_food_class_names.json"
            if not lite_path.is_file() or not labels_path.is_file():
                raise FileNotFoundError("Food model or labels not found.")
            CLASS_NAMES = load_class_names(labels_path)
            FOOD_MODEL = LiteFoodModel(lite_path)


def current_user() -> dict | None:
    user_id = session.get("user_id")
    if user_id is None:
        return None
    return find_user_by_id(user_id)


def login_user(user: dict) -> None:
    session["user_id"] = user["id"]
    session["user_name"] = user["name"]


def logout_user() -> None:
    session.clear()


def generate_personalized_plan(
    history_entries: list[dict],
    latest_summary: dict | None,
) -> dict:
    steps_values = [
        int(entry.get("steps") or 0) for entry in history_entries if entry.get("steps") is not None
    ]
    if not steps_values and latest_summary and latest_summary.get("steps") is not None:
        steps_values = [int(latest_summary["steps"])]
    avg_steps = sum(steps_values) / len(steps_values) if steps_values else 5000

    latest_goal = (latest_summary or {}).get("goal", "Maintain")

    intensity_counts: dict[str, int] = {"rest": 0, "low": 0, "medium": 0, "high": 0}
    for entry in history_entries:
        intensity = (entry.get("workoutIntensity") or "").lower()
        if intensity in intensity_counts:
            intensity_counts[intensity] += 1

    if any(intensity_counts.values()):
        dominant_intensity = max(intensity_counts, key=intensity_counts.get)
    else:
        fallback = (
            (latest_summary or {}).get("effectiveIntensity")
            or (latest_summary or {}).get("workoutIntensity")
            or "low"
        ).lower()
        dominant_intensity = fallback if fallback in intensity_counts else "low"

    steps_target = int(round(max(avg_steps + 1500, 6000), -2))

    focus_map = {
        "Bulk": "Lean muscle gain",
        "Cut": "Gentle fat loss",
        "Maintain": "Balanced maintenance",
    }
    focus = focus_map.get(latest_goal, "Balanced maintenance")

    nutrition_tip = "Log each meal and check the serving sizes before reviewing the daily total."

    workout_tip = {
        "rest": "Rest days count too. Log activity when you are ready.",
        "low": "Sprinkle shorter walks or light yoga through the day to build momentum.",
        "medium": "Great consistency—add one focused strength session to level up.",
        "high": "You’re crushing intensity. Mix in recovery mobility so your body stays fresh.",
    }.get(dominant_intensity, "Keep listening to your body and mix cardio with strength.")

    note = (
        f"Based on {len(history_entries)} recent check-ins."
        if history_entries
        else "Plan tailored from today’s inputs."
    )

    return {
        "focus": focus,
        "stepsTarget": steps_target,
        "workoutTip": workout_tip,
        "nutritionTip": nutrition_tip,
        "note": note,
    }


@app.after_request
def private_response(response):
    if request.endpoint != "static":
        response.headers["Cache-Control"] = "no-store"
    return response


@app.errorhandler(413)
def too_large(_error):
    return jsonify({"error": "Use an image smaller than 10 MB."}), 413


@app.route("/")
def index():
    """Serve the work page for signed-in users; send guests to sign in."""
    user = current_user()
    if not user:
        return redirect(url_for("login_page"))
    history = fetch_recent_check_ins(user["id"], limit=31)
    latest_summary = history[0].get("summary") if history else None
    plan_preview = generate_personalized_plan(history, latest_summary)
    web_food_options = {
        key: FOOD_NUTRITION[key] for key in WEB_FOOD_KEYS if key in FOOD_NUTRITION
    }
    web_food_options.update({
        key: entry for key, entry in FOOD_NUTRITION.items() if key not in FOOD_ALIASES
    })
    if not web_food_options:
        web_food_options = {
            key: {"displayName": key.replace("_", " ").title(), "calories": cal}
            for key, cal in FOOD_CALORIES.items()
        }
    return render_template(
        "index.html",
        food_options=web_food_options,
        user=user,
        history=history,
        plan=plan_preview,
        catalog=FOOD_NUTRITION,
    )


@app.get("/login")
def login_page():
    if current_user():
        return redirect(url_for("index"))
    return render_template("login.html")


@app.get("/register")
def register_page():
    if current_user():
        return redirect(url_for("index"))
    return render_template("register.html")


@app.get("/nutrition")
def nutrition_catalog():
    """Expose the canonical Indian food nutrition table for clients."""
    return jsonify({"items": FOOD_NUTRITION})


@app.post("/analyze")
def analyze():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid JSON body."}), 400

    try:
        food_items = parse_items(data)
        goal = data.get("goal", "Maintain")
        workout_intensity = str(data.get("workoutIntensity", "rest")).lower()
        sex = data.get("sex", "unspecified")
        if (goal not in ("Maintain", "Bulk", "Cut") or workout_intensity not in WORKOUT_INTENSITY_BURN
                or sex not in ("male", "female", "unspecified")):
            raise ValueError("Invalid goal, intensity or formula.")
        step_count = int(data.get("steps", 0))
        height_cm = float(data.get("heightCm", 0))
        weight_kg = float(data.get("weightKg", 0))
        age = int(data.get("age", 30))
        if not (0 <= step_count <= 250000 and 10 <= age <= 120 and
                (height_cm == 0 or 80 <= height_cm <= 250) and (weight_kg == 0 or 25 <= weight_kg <= 250)):
            raise ValueError("Check body stats and step count.")
        workout_notes = str(data.get("workoutNotes", "")).strip()[:2000]
        day = date.fromisoformat(data.get("day", date.today().isoformat()))
        if day > datetime.now(timezone.utc).date() + timedelta(days=1):
            raise ValueError("Invalid check-in date.")
    except (TypeError, ValueError, OverflowError):
        return jsonify({"error": "Check the meal items, portions, date and numeric fields."}), 400

    hr_inferred = data.get("hrInferred")
    if hr_inferred is not None and hr_inferred not in ("low", "medium", "high"):
        return jsonify({"error": "Invalid detected intensity."}), 400
    effective_intensity = (hr_inferred if data.get("applyHrIntensity") is True
                           and hr_inferred in ("low", "medium", "high") else workout_intensity)
    macros = estimate_nutrition_totals([], food_items)
    calorie_intake = int(macros["calories"])
    calories_burned = estimate_calories_burned(step_count, effective_intensity)
    bmr = calculate_bmr(weight_kg, height_cm, age, sex)
    maintenance_calories = estimate_maintenance(
        step_count,
        effective_intensity,
        height_cm=height_cm,
        weight_kg=weight_kg,
        age=age,
        sex=sex,
    )
    bmi_value, bmi_category = calculate_bmi(height_cm, weight_kg)

    response = {
        "calorieIntake": calorie_intake,
        "macros": {
            "proteinG": macros["proteinG"],
            "carbsG": macros["carbsG"],
            "fatG": macros["fatG"],
        },
        "caloriesBurned": calories_burned,
        "bmr": math.floor(bmr + .5) if bmr is not None else None,
        "maintenanceCalories": maintenance_calories,
        "goal": goal,
        "recommendedGoal": goal,  # Compatibility with older clients.
        "balanceCalories": calorie_intake - maintenance_calories if food_items else None,
        "day": day.isoformat(),
        "bmi": bmi_value,
        "bmiCategory": bmi_category,
        "effectiveIntensity": effective_intensity,
    }

    if data.get("hrAvgBpm") is not None:
        try:
            for key, low, high in (("hrAvgBpm", 30, 250), ("hrMinBpm", 30, 250), ("hrMaxBpm", 30, 250),
                                   ("hrExertion", 0, 100), ("hrDuration", 0, 86400)):
                if data.get(key) is not None and not low <= float(data[key]) <= high:
                    raise ValueError
            zones = data.get("hrZones")
            if zones is not None and (not isinstance(zones, dict) or
                    set(zones) != {"rest", "warmup", "fatBurn", "cardio", "peak"} or
                    any(type(v) is not int or not 0 <= v <= 86400 for v in zones.values())):
                raise ValueError
        except (TypeError, ValueError, OverflowError):
            return jsonify({"error": "Invalid heart rate summary."}), 400
        response["hrSummary"] = {
            "avgBpm": data.get("hrAvgBpm"),
            "minBpm": data.get("hrMinBpm"),
            "maxBpm": data.get("hrMaxBpm"),
            "zones": data.get("hrZones"),
            "intensity": hr_inferred,
            "exertion": data.get("hrExertion"),
            "duration": data.get("hrDuration"),
        }

    record_payload = {
        "foodItems": food_items,
        "foods": [item["id"] for item in food_items],
        "age": age, "heightCm": height_cm, "weightKg": weight_kg,
        "sex": sex, "steps": step_count,
        "workoutIntensity": effective_intensity,
        "workoutNotes": workout_notes,
        **response,
    }

    user = current_user()
    history_entries: list[dict] = []
    if user:
        record_check_in(user["id"], record_payload)
        history_entries = fetch_recent_check_ins(user["id"], limit=31)

    plan = generate_personalized_plan(history_entries, record_payload)
    response["personalPlan"] = plan
    if history_entries:
        response["history"] = history_entries

    return jsonify(response)


@app.post("/predict-food")
def predict_food():
    """Accept an uploaded meal photo and return top-3 model predictions."""
    try:
        ensure_model_loaded()
    except (FileNotFoundError, OSError, RuntimeError, ValueError):
        app.logger.exception("Unable to load food model")
        return jsonify({"error": "Food recognition is unavailable. Choose a dish manually."}), 503

    file = request.files.get("image")
    if file is None or not file.filename:
        return jsonify({"error": "Please provide a meal photo."}), 400

    suffix = Path(file.filename).suffix.lower() or ".jpg"
    if suffix not in ALLOWED_IMAGE_EXTENSIONS:
        return jsonify({"error": "Unsupported image format. Use JPG, PNG, or WEBP."}), 400

    try:
        predictions = predict_top_k(
            MODEL_PATH,
            file.stream,
            CLASS_NAMES,
            model=FOOD_MODEL,
        )
    except (OSError, Image.DecompressionBombError, ValueError):
        return jsonify({"error": "Cannot read this photo. Try a different image."}), 400

    return jsonify(
        {
            "predictions": [
                {"label": label, "foodId": FOOD_ALIASES.get(label, label), "probability": score}
                for label, score in predictions
            ]
        }
    )


@app.post("/register")
def register():
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not all(isinstance(data.get(k), str) for k in ("name","email","password")):
        return jsonify({"error": "Name, email and password must be text."}), 400
    name = str(data.get("name", "")).strip()
    email = str(data.get("email", "")).lower().strip()
    password = str(data.get("password", ""))

    if not name or not email or not password:
        return jsonify({"error": "Name, email, and password are required."}), 400
    if len(password) < 6:
        return jsonify({"error": "Password must be at least 6 characters."}), 400

    existing = find_user_by_email(email)
    if existing:
        return jsonify({"error": "Email already registered."}), 400

    password_hash = generate_password_hash(password)
    user = create_user(name, email, password_hash)
    login_user(user)
    return jsonify({"user": {"id": user["id"], "name": user["name"], "email": user["email"]}})


@app.post("/login")
def login():
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not all(isinstance(data.get(k), str) for k in ("email","password")):
        return jsonify({"error": "Email and password must be text."}), 400
    email = str(data.get("email", "")).lower().strip()
    password = str(data.get("password", ""))

    if not email or not password:
        return jsonify({"error": "Email and password are required."}), 400

    user = find_user_by_email(email, include_sensitive=True)
    if not user or not check_password_hash(user["password_hash"], password):  # type: ignore[index]
        return jsonify({"error": "Invalid credentials."}), 400

    login_user(user)
    return jsonify({"user": {"id": user["id"], "name": user["name"], "email": user["email"]}})


@app.post("/logout")
def logout():
    logout_user()
    return jsonify({"ok": True})


@app.get("/history")
def history():
    user = current_user()
    if not user:
        return jsonify({"error": "Unauthorized"}), 401
    records = fetch_recent_check_ins(user["id"], limit=14)
    return jsonify({"history": records})


# ── Heart Rate Analysis ──────────────────────────────────────────────────────

def classify_hr_zones(readings: list[int], max_hr: int) -> dict[str, int]:
    """Return count of readings in each HR zone."""
    zones = {"rest": 0, "warmup": 0, "fatBurn": 0, "cardio": 0, "peak": 0}
    for bpm in readings:
        pct = bpm / max_hr * 100
        if pct < 50:
            zones["rest"] += 1
        elif pct < 60:
            zones["warmup"] += 1
        elif pct < 70:
            zones["fatBurn"] += 1
        elif pct < 85:
            zones["cardio"] += 1
        else:
            zones["peak"] += 1
    return zones


def infer_intensity(zones: dict[str, int]) -> str:
    buckets = {"low": zones["rest"] + zones["warmup"], "medium": zones["fatBurn"],
               "high": zones["cardio"] + zones["peak"]}
    return max(buckets, key=buckets.get)


def compute_exertion_score(avg_bpm: float, resting_bpm: int, max_hr: int) -> int:
    """Heart-rate reserve exertion score (0-100) — higher means harder effort."""
    hrr = max(max_hr - max(resting_bpm, 40), 40)
    return max(0, min(100, int(round((avg_bpm - resting_bpm) / hrr * 100))))


def build_hr_insight(zones: dict[str, int], avg_bpm: float, intensity: str) -> str:
    """Generate a motivational insight from zone distribution."""
    total = max(sum(zones.values()), 1)
    cardio_pct = (zones["cardio"] + zones["peak"]) / total * 100
    fat_pct = zones["fatBurn"] / total * 100
    return (f"{cardio_pct:.0f}% of readings in cardio or peak and {fat_pct:.0f}% in the moderate zone. "
            f"Average {avg_bpm:.0f} BPM. Estimated intensity is {intensity}.")


@app.post("/analyze-hr")
def analyze_hr():
    """Accept a list of HR readings and return zone analysis + insights."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid JSON body."}), 400

    try:
        raw = data.get("readings")
        if not isinstance(raw, list) or len(raw) > 86400:
            raise ValueError
        readings = [int(r) for r in raw if r and 30 <= int(r) <= 250]
        duration_seconds = max(0, int(data.get("durationSeconds", 0)))
        age = max(10, min(120, int(data.get("age", 30))))
        resting_bpm = max(30, min(120, int(data.get("restingBpm", 65))))
    except (TypeError, ValueError, OverflowError):
        return jsonify({"error": "HR readings and numeric parameters must be valid numbers."}), 400

    if not readings:
        return jsonify({"error": "No valid HR readings provided."}), 400

    max_hr = max(220 - age, 140)
    avg_bpm = sum(readings) / len(readings)
    zones = classify_hr_zones(readings, max_hr)
    intensity = infer_intensity(zones)
    exertion = compute_exertion_score(avg_bpm, resting_bpm, max_hr)
    insight = build_hr_insight(zones, avg_bpm, intensity)

    return jsonify({
        "avgBpm": round(avg_bpm, 1),
        "minBpm": min(readings),
        "maxBpm": max(readings),
        "durationSeconds": duration_seconds,
        "zones": zones,
        "inferredIntensity": intensity,
        "exertionScore": exertion,
        "insight": insight,
    })


if __name__ == "__main__":
    debug_mode = os.environ.get("FLASK_DEBUG", "0") == "1"
    app.run(debug=debug_mode)
