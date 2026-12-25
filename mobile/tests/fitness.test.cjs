// Run with Node 24+. Exercise the actual storage SQL against an in-memory database.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {DatabaseSync} = require("node:sqlite");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function load(name, overrides = {}) {
  const filename = path.join(__dirname, "../src", name + ".ts");
  const local = require("node:module").createRequire(filename);
  const js = ts.transpileModule(readFileSync(filename,"utf8"), {
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}
  }).outputText;
  const api = {};
  new Function("exports","require",js)(api, key => overrides[key] ?? local(key));
  return api;
}
const nutrition = load("engine/nutrition");
const tdee = load("engine/tdee");
const hr = load("engine/hr");

test("scanner retries an unresolved Android asset and reuses the local model", async (context) => {
  const warn = context.mock.method(console, "warn", () => {});
  const file = "file:///data/user/0/com.anavrin.fitness/cache/model.tflite";
  const urls = ["assets_indian_food_mobilenet", file];
  const loads = [];
  const classifier = load("ml/foodClassifier", {
    "../../assets/indian_food_mobilenet.tflite": 12,
    "./foodViews": load("ml/foodViews"),
    "expo-asset": {Asset: {loadAsync: async (id) => {
      assert.equal(id, 12);
      return [{localUri: urls.shift()}];
    }}},
    "react-native-fast-tflite": {loadTensorflowModel: async (source) => {
      loads.push(source);
      const scores = new Float32Array(classifier.CLASS_NAMES.length);
      scores[0] = 1;
      return {run: async () => [scores.buffer]};
    }},
    "expo-image-manipulator": {
      SaveFormat: {JPEG: "jpeg"},
      manipulateAsync: async () => ({base64: "AA=="}),
    },
    "jpeg-js": {decode: () => ({width: 224, height: 224, data: new Uint8Array(224 * 224 * 3)})},
  });

  const failed = await classifier.classifyMealPhoto("file:///meal.jpg");
  assert.deepEqual(failed.predictions, []);
  assert.doesNotMatch(failed.note, /Expo Go/);
  assert.equal(warn.mock.callCount(), 1);
  assert.deepEqual(loads, []);
  for (const photo of ["meal.jpg", "snack.jpg"]) {
    const result = await classifier.classifyMealPhoto("file:///" + photo);
    assert.equal(result.predictions[0].label, classifier.CLASS_NAMES[0]);
  }
  assert.deepEqual(loads, [{url: file}]);
});

function storage(db) {
  const sqlite = {openDatabaseAsync: async () => ({
    execAsync:async sql => db.exec(sql),
    runAsync:async (sql,...args) => db.prepare(sql).run(...args),
    getAllAsync:async (sql,...args) => db.prepare(sql).all(...args),
    getFirstAsync:async (sql,...args) => db.prepare(sql).get(...args)
  })};
  return load("storage/db", {"expo-sqlite":sqlite,"../engine/tdee":tdee,"../engine/nutrition":nutrition});
}

test("empty day, meal portions and goal persistence", async () => {
  const db = new DatabaseSync(":memory:");
  const store = storage(db);
  const profile = await store.loadProfile();
  const day = await store.loadDailyActivity();
  assert.equal(day.steps,0);
  assert.equal(day.workoutIntensity,"rest");
  const summary = tdee.buildDailySummary(profile,day,nutrition.sumMacroTotals([]));
  assert.equal(summary.caloriesBurned,0);
  assert.equal(summary.goal,"Maintain");
  await store.saveProfile({...profile,goal:"Bulk",name:"O'Brien"});
  await store.addMeal("breakfast",[{id:"dosa",multiplier:2}]);
  await store.addMeal("dinner",[{id:"rice",multiplier:0.5}]);
  await store.saveDailyActivity({...day,steps:500,hrReadings:[75,125],hrAvgBpm:100});
  const reopened = storage(db);
  assert.equal((await reopened.loadProfile()).goal,"Bulk");
  assert.equal((await reopened.loadProfile()).name,"O'Brien");
  const meals = await reopened.loadMealsForDate();
  const intake = nutrition.mergeMacroTotals(meals.map(m=>m.totals));
  assert.equal(intake.calories,430);
  assert.equal(tdee.buildDailySummary(await reopened.loadProfile(),day,intake).goal,"Bulk");
  const report = await reopened.loadRecentDayTotals();
  assert.equal(report.length,30);
  assert.equal(report[0].calories,430);
  assert.equal(report[0].steps,500);
  assert.equal(report[1].mealCount,0);
  assert.deepEqual((await reopened.loadDailyActivity()).hrReadings,[75,125]);
  await reopened.deleteMeal(meals[0].id);
  assert.equal((await reopened.loadRecentDayTotals())[0].calories,330);
  db.close();
});

test("legacy profile acquires a neutral goal without losing data", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE profile(id INTEGER PRIMARY KEY, name TEXT, age INTEGER, sex TEXT, height_cm REAL, weight_kg REAL, resting_bpm INTEGER); INSERT INTO profile VALUES (1, 'Existing', 25, 'female', 162, 60, 65)");
  const profile = await storage(db).loadProfile();
  assert.equal(profile.name,"Existing");
  assert.equal(profile.goal,"Maintain");
  db.close();
});

test("BLE packet widths, invalid readings and intensity grouping", () => {
  assert.equal(hr.decodeHeartRate(Uint8Array.of(0,138)),138);
  assert.equal(hr.decodeHeartRate(Uint8Array.of(1,138,0)),138);
  assert.equal(hr.decodeHeartRate(Uint8Array.of(1,138)),null);
  assert.equal(hr.decodeHeartRate(Uint8Array.of(1,1,1)),null);
  assert.equal(hr.analyzeHrReadings([0,999],30),null);
  const report = hr.analyzeHrReadings([75,125,155,165],30);
  assert.equal(report.inferredIntensity,"high");
  assert.equal(report.exertionScore,52);
});
