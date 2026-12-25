# Anavrin · Indian food and fitness tracker

Anavrin combines meal photos, serving sizes, steps, workout intensity and heart rate in a daily log. The Flask site and the offline Expo app use the same bundled MobileNetV2 scanner and nutrition catalog. Their SQLite databases are separate.

## Run the web app

On Windows, from the repository root with Python 3.11 or newer and a compatible LiteRT wheel, run

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python app.py
```

Open <http://127.0.0.1:5000>. The model is bundled in `mobile/assets`. No training or external inference service is required. On platforms without a LiteRT wheel, use the Python 3.11 training environment described in [the ML guide](ml/README.md).

## Log a day

1. Choose breakfast, lunch, dinner or a snack. Search the food catalog or upload a close-up. For a mixed plate, drag around each dish and confirm one suggestion at a time. Serving sizes need your input.
2. Adjust portions in quarter servings. Choose Maintain, Bulk or Cut yourself. Anavrin displays the difference between logged intake and estimated maintenance without changing the selected goal.
3. Enter body details and steps, then choose Rest or an exercise intensity. The calculation estimates maintenance from Mifflin–St Jeor, a 1.2 activity factor, steps above 3,000 and a fixed workout estimate. Workout notes do not affect the estimate.
4. Optionally enter BPM readings or connect a standard Bluetooth heart rate sensor in a compatible browser on localhost or HTTPS. Select Apply to use the detected intensity. Zone counts refer to readings. Exertion uses an estimated maximum heart rate and resting pulse.
5. Sign in for persistent logs. Saving again updates that date’s whole log. Guest calculations last only for the current page. Download seven days of CSV data or use the print dialog to save a PDF. The 30-day average includes days with logged meals.

The scanner recognizes 96 dish categories, one crop at a time. A photo cannot measure portion weight or identify every ingredient. See [portion assumptions and sources](nutrition/scanner_estimates.md) for the new nutrition estimates. Always confirm the dish and portion before saving.

## Data and testing

- Web uploads are processed in memory. Signed-in summaries are kept in `instance/fitness.db`. Keep the database, secrets and backups outside Git. Set a stable random `SECRET_KEY` for deployments. Without it sessions expire when the process restarts.
- A previously committed database may remain in Git history and other clones. Review access and reset any exposed credentials before sharing the repository.
- Run `.\.venv\Scripts\python -m unittest discover -s tests -v` and `node --test tests/heart_rate.test.cjs`. Tests use a temporary database.
- See [mobile setup and device checks](mobile/README.md) and [the model pipeline](ml/README.md).

## Screenrecording

<https://drive.google.com/file/d/19gCFKG9OGlsFDItmZqIZqhGitCo6ULLH/view?usp=sharing>

## Team member

-Rahul Joshi
