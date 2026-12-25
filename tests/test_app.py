import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image
import storage
from ml.prepare_dataset import prepare


class FitnessTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        database = patch.multiple(storage, INSTANCE_DIR=Path(temp.name), DB_PATH=Path(temp.name) / "test.db")
        database.start()
        self.addCleanup(database.stop)
        import app
        self.module = app
        storage.init_db()
        app.app.config["TESTING"] = True
        self.client = app.app.test_client()

    def register(self, name):
        self.assertEqual(self.client.post("/register", json={
            "email": name + "@example.invalid", "password": "example-pass", "name": name
        }).status_code, 200)

    def test_guest_and_rest_day(self):
        self.assertEqual(self.client.get("/").status_code, 200)
        self.assertEqual(self.client.get("/history").status_code, 401)
        data = self.client.post("/analyze", json={}).json
        self.assertEqual(data["caloriesBurned"], 0)
        self.assertIsNone(data["balanceCalories"])
        self.assertEqual(data["goal"], "Maintain")

    def test_rajma_chawal_matches_separate_servings(self):
        page = self.client.get("/").get_data(as_text=True)
        self.assertIn('<option value="rajma_chawal">Rajma Chawal</option>', page)
        self.assertEqual(
            self.module.estimate_nutrition_totals(["rajma_chawal"]),
            self.module.estimate_nutrition_totals(["rajma", "rice"]),
        )

    def test_meals_stay_on_one_day_and_accounts_are_separate(self):
        self.register("first")
        meal = {"id": "dosa", "multiplier": 2, "slot": "breakfast"}
        payload = {"goal": "Bulk", "foodItems": [meal]}
        result = self.client.post("/analyze", json=payload).json
        self.assertEqual(result["goal"], "Bulk")
        self.assertEqual(result["calorieIntake"], 330)
        payload["foodItems"].append({"id":"rice","multiplier":0.5,"slot":"lunch"})
        self.client.post("/analyze", json=payload)
        self.client.post("/analyze", json=payload)
        rows = self.client.get("/history").json["history"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["calorieIntake"], 430)
        self.assertEqual(rows[0]["foods"], "dosa, rice")
        self.assertEqual(rows[0]["summary"]["foodItems"], payload["foodItems"])
        self.client.post("/logout")
        self.register("second")
        self.assertEqual(self.client.get("/history").json["history"], [])
        self.client.post("/logout")
        login = self.client.post("/login",json={"email":"first@example.invalid","password":"example-pass"})
        self.assertEqual(login.status_code, 200)
        self.assertEqual(len(self.client.get("/history").json["history"]), 1)

    def test_existing_database_upgrade(self):
        with storage._connect() as conn:
            conn.execute("DROP INDEX daily_check_in")
            conn.execute("ALTER TABLE check_ins DROP COLUMN log_day")
            conn.execute("INSERT INTO check_ins (user_id,created_at,foods) VALUES (1,'2025-01-01','rice')")
        conn.close()
        storage.init_db()
        storage.init_db()
        self.assertEqual(storage.fetch_recent_check_ins(1)[0]["foods"], "rice")
        self.assertIsNone(storage.fetch_recent_check_ins(1)[0]["day"])

    def test_input_validation(self):
        for body in ({"foodItems":[None]}, {"foods":"dosa"}, {"goal":"unknown"},
                     {"foodItems":[{"id":"rice","multiplier":"NaN"}]},
                     {"foodItems":[{"id":"rice","multiplier":-1}]}, {"steps":-10},
                     {"heightCm":"inf"}, {"hrAvgBpm":"NaN"}, {"hrInferred":[]}, {"workoutIntensity":"invalid"}, {"age":9}):
            with self.subTest(body=body):
                self.assertEqual(self.client.post("/analyze",json=body).status_code,400)

    def test_hr_requires_explicit_override(self):
        payload = {"workoutIntensity":"low","hrInferred":"high","steps":0}
        self.assertEqual(self.client.post("/analyze",json=payload).json["caloriesBurned"],120)
        payload["applyHrIntensity"] = True
        self.assertEqual(self.client.post("/analyze",json=payload).json["caloriesBurned"],340)
        result = self.client.post("/analyze-hr",json={"readings":[75,125,155,165],"durationSeconds":60}).json
        self.assertEqual(sum(result["zones"].values()), 4)
        self.assertEqual(result["inferredIntensity"],"high")
        self.assertEqual(result["exertionScore"],52)

    def test_model_labels(self):
        assets = self.module.MOBILE_ASSETS
        label_bytes = (assets / "indian_food_class_names.json").read_bytes()
        labels = json.loads(label_bytes)
        meta = json.loads((assets / "indian_food_model_meta.json").read_text())
        model_bytes = (assets / "indian_food_mobilenet.tflite").read_bytes()
        self.assertEqual(hashlib.sha256(model_bytes).hexdigest()[:16], meta["featureVersion"])
        self.assertEqual(hashlib.sha256(label_bytes).hexdigest(), meta["labelsHash"])
        self.assertEqual(len(set(labels)), len(labels))
        self.assertEqual(meta["outputShape"], [1, len(labels)])
        self.assertEqual(len(labels),meta["classCount"])
        self.assertEqual(self.module.FOOD_NUTRITION,json.loads((assets/"indian_food_nutrition.json").read_bytes()))
        html = self.client.get("/").get_data(as_text=True)
        for label in labels:
            food = self.module.FOOD_ALIASES.get(label,label)
            self.assertIn(food,self.module.FOOD_NUTRITION)
            entry = self.module.FOOD_NUTRITION[label]
            self.assertGreater(entry["calories"], 0)
            for macro in ("carbsG", "fatG", "proteinG"):
                self.assertGreaterEqual(entry[macro], 0)
            self.assertGreater(entry["portions"]["medium"], 0)
            self.assertIn(f'<option value="{food}">',html)

    def test_prediction(self):
        try:
            self.module.ensure_model_loaded()
        except FileNotFoundError as error:
            self.skipTest(str(error))
        stream = io.BytesIO()
        Image.new("RGB", (224,224), "orange").save(stream,format="JPEG")
        stream.seek(0)
        response = self.client.post("/predict-food", data={"image":(stream,"fixture.jpg")})
        self.assertEqual(response.status_code,200)
        predictions = response.json["predictions"]
        self.assertEqual(len(predictions),3)
        for prediction in predictions:
            self.assertIn(prediction["foodId"],self.module.FOOD_NUTRITION)
        self.assertEqual(self.client.post("/predict-food",data={"image":(io.BytesIO(b"invalid"),"x.jpg")}).status_code,400)

    def test_split_deduplication_and_rerun(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            photos = []
            for i in range(20):
                path = root / f"{i}.png"
                Image.new("RGB",(8,8),(i,0,0)).save(path)
                photos.append(path)
            source = {"dish":photos + [photos[0]]}
            plan = prepare(source,root/"out")
            self.assertEqual(len(plan),20)
            self.assertEqual(prepare(source,root/"out"),plan)
            with self.assertRaises(ValueError):
                prepare(source,root/"out",seed=101)
