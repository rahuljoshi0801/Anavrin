# Heart Rate Monitor — Bluetooth Integration

Add a real-time heart rate monitor to the Anavrin fitness app that connects to Bluetooth Low Energy (BLE) heart rate devices (e.g. smartbands, chest straps like Polar H10) and analyses the incoming HR data.

---

## How Bluetooth HR works in the Browser

The **Web Bluetooth API** (`navigator.bluetooth`) lets a web page connect directly to BLE peripherals that expose the standard **Heart Rate Service** (`0x180D`) and **Heart Rate Measurement Characteristic** (`0x2A37`). No extra drivers or backend changes are needed — everything is handled in client-side JavaScript. Works in Chrome/Edge; Firefox requires an experimental flag.

---

## Proposed Changes

### Frontend — `templates/index.html`

#### [MODIFY] [index.html](file:///c:/Users/acer/Downloads/ai-fitness-monitor-R1/templates/index.html)

Insert a new **Heart Rate Monitor** section between the existing "Movement vibes" and "Steps" sections (sections 4 and 5). It will include:

- **Connect button** — triggers Web Bluetooth device pairing
- **Live BPM display** — animated heart pulse icon + live reading
- **Status badge** — "Disconnected / Connecting… / Connected"
- **HR zone indicator** — colour-coded zone pill (Rest · Warm-up · Fat Burn · Cardio · Peak)
- **Mini live chart** — 60-second rolling SVG sparkline of BPM history
- **Analysis summary panel** — shown after ≥30 seconds of data:
  - Average BPM, Min/Max BPM
  - Time spent in each HR zone (seconds)
  - Auto-inferred workout intensity (overwrites the intensity dropdown if user agrees)
  - Recovery score estimate (based on resting HR vs session HR)

---

### Frontend — `static/style.css`

#### [MODIFY] [style.css](file:///c:/Users/acer/Downloads/ai-fitness-monitor-R1/static/style.css)

New CSS classes for:
- `.hr-monitor-card` — glassmorphism panel matching the app's design system
- `.bpm-display` — large animated pulse number
- `.pulse-ring` — CSS keyframe animation (ripple effect around heart icon)
- `.hr-zone-pill` — colour-coded zone badges (5 zones × colours)
- `.hr-sparkline` — inline SVG chart styling
- `.hr-analysis-grid` — metrics grid for the analysis summary

---

### Backend — `app.py`

#### [MODIFY] [app.py](file:///c:/Users/acer/Downloads/ai-fitness-monitor-R1/app.py)

Add a new **`/analyze-hr`** POST endpoint that accepts:
```json
{
  "readings": [72, 75, 140, 158, 162, ...],
  "durationSeconds": 120
}
```
Returns:
```json
{
  "avgBpm": 145,
  "minBpm": 68,
  "maxBpm": 178,
  "zones": { "rest": 12, "warmup": 8, "fatBurn": 35, "cardio": 50, "peak": 15 },
  "inferredIntensity": "high",
  "recoveryScore": 72,
  "insight": "Great cardio session! You spent 50s in the cardio zone..."
}
```

The analysis logic:
- **HR zones** based on standard % of max HR (estimated as `220 - age`, defaulting to 30 if no age provided)
- **Intensity inference**: maps dominant zone → low/medium/high for the existing form
- **Recovery score**: simple formula using resting HR vs average session HR
- **Insight** text: rule-based messages per zone distribution

---

## Open Questions

> [!IMPORTANT]
> **Browser compatibility**: Web Bluetooth only works in **Chrome, Edge, and Opera**. Safari and Firefox are not supported. Should we show a clear "unsupported browser" message and fall back to manual HR entry?

> [!IMPORTANT]
> **Age for HR zones**: Max HR (`220 - age`) affects zone boundaries. Should we:
> - Add an optional "Age" field to the body stats section?
> - Default to age 30 silently?
> - Ask the user each time?

> [!NOTE]
> **Data persistence**: HR session data could be stored in the check-in record for trend analysis over time. This is straightforward to add to `storage.py`. Do you want HR data saved alongside the daily check-in?

---

## Verification Plan

### Manual Testing
1. Open app in Chrome/Edge
2. Click "Connect Heart Rate Device" — Chrome will show the BLE device picker
3. Pair a BLE HR monitor (or use a BLE simulator app on Android)
4. Verify live BPM updates, zone changes, and sparkline draw
5. Submit the main form — confirm inferred intensity is passed correctly
6. Test "unsupported browser" fallback in Firefox
