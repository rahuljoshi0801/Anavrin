(function initHRMonitor() {
  const SPARKLINE_MAX_POINTS = 60;
  const ANALYSIS_THRESHOLD   = 30;

  const state = {
    device: null,
    characteristic: null,
    readings: [],          // full session readings for backend analysis
    sparklineReadings: [], // rolling 60-point window for SVG sparkline
    revision: 0,
    sessionStartTime: null,
    connected: false,
    analysisResult: null,
    analysisTimer: null,
  };

  // DOM refs
  const connectBtn      = document.getElementById("hr-connect-btn");
  const disconnectBtn   = document.getElementById("hr-disconnect-btn");
  const statusBadge     = document.getElementById("hr-status-badge");
  const bpmNumber       = document.getElementById("bpm-number");
  const heartIcon       = document.getElementById("hr-heart-icon");
  const zonePill        = document.getElementById("hr-zone-pill");
  const analysisPanel   = document.getElementById("hr-analysis-panel");
  const insightBox      = document.getElementById("hr-insight-box");
  const applyBtn        = document.getElementById("hr-apply-btn");
  const compatBanner    = document.getElementById("hr-compat-banner");
  const manualBpmInput  = document.getElementById("hr-manual-bpm");
  const restingBpmInput = document.getElementById("hr-resting-bpm");
  const manualLogBtn    = document.getElementById("hr-manual-log-btn");
  const intensitySelect = document.getElementById("workout-intensity-select");
  const ageInput        = document.getElementById("body-age");
  const ageNote         = document.getElementById("hr-age-note");
  const ageLink         = document.getElementById("hr-age-link");
  const linePath        = document.getElementById("sparkline-line-path");
  const fillPath        = document.getElementById("sparkline-fill-path");
  const intensityNotice = document.getElementById("hr-intensity-notice");
  const zoneTimesEl     = document.getElementById("hr-zone-times");

  const ZONE_CONFIG = {
    rest:    { label: "Rest",     cls: "zone-rest" },
    warmup:  { label: "Warm-up",  cls: "zone-warmup" },
    fatBurn: { label: "Moderate", cls: "zone-fatburn" },
    cardio:  { label: "Cardio",   cls: "zone-cardio" },
    peak:    { label: "Peak",     cls: "zone-peak" },
  };

  // ── Helpers ──────────────────────────────────────────────────────
  function getAge()        { return parseInt(ageInput?.value, 10) || 30; }
  function getRestingBpm() { return parseInt(restingBpmInput?.value, 10) || 65; }
  function getMaxHR()      { return Math.max(220 - getAge(), 140); }

  function classifyZone(bpm) {
    const pct = bpm / getMaxHR() * 100;
    if (pct < 50) return "rest";
    if (pct < 60) return "warmup";
    if (pct < 70) return "fatBurn";
    if (pct < 85) return "cardio";
    return "peak";
  }

  function updateZonePill(zone) {
    const z = ZONE_CONFIG[zone] || ZONE_CONFIG.rest;
    zonePill.textContent = z.label;
    zonePill.className = "hr-zone-pill " + z.cls;
  }

  function refreshAgeNote() {
    const hasAge = ageInput?.value && parseInt(ageInput.value, 10) > 0;
    ageNote?.classList.toggle("hidden", !!hasAge);
  }
  ageInput?.addEventListener("input", refreshAgeNote);
  ageLink?.addEventListener("click", (e) => {
    e.preventDefault();
    ageInput?.focus();
    ageInput?.scrollIntoView({ behavior: "smooth", block: "center" });
  });

  // Browser check
  if (!navigator.bluetooth) {
    compatBanner.classList.remove("hidden");
    connectBtn.disabled = true;
  }

  // ── Sparkline drawing ─────────────────────────────────────────────
  function drawSparkline(readings) {
    if (readings.length < 2) { linePath.setAttribute("d", ""); fillPath.setAttribute("d", ""); return; }
    const W = 600, H = 80, PAD = 6;
    const minV = Math.min(...readings) - 5;
    const maxV = Math.max(...readings) + 5;
    const scaleX = (i) => (i / (readings.length - 1)) * W;
    const scaleY = (v) => PAD + (1 - (v - minV) / (maxV - minV)) * (H - PAD * 2);
    let d = `M ${scaleX(0)} ${scaleY(readings[0])}`;
    for (let i = 1; i < readings.length; i++) d += ` L ${scaleX(i)} ${scaleY(readings[i])}`;
    linePath.setAttribute("d", d);
    fillPath.setAttribute("d", d + ` L ${W} ${H} L 0 ${H} Z`);
  }

  // ── Unified BPM processor ─────────────────────────────────────────
  const zoneColours = { rest: "#1b5f4a", warmup: "#1a5a8a", fatBurn: "#7a5c00", cardio: "#b84400", peak: "#b91c1c" };

  function processBpm(bpm) {
    if (bpm < 30 || bpm > 250 || state.readings.length >= 86400) return;
    if (!state.sessionStartTime) state.sessionStartTime = Date.now();
    bpmNumber.textContent = bpm;
    heartIcon.textContent = "❤️";
    const zone = classifyZone(bpm);
    updateZonePill(zone);
    bpmNumber.style.color = zoneColours[zone] || "#132f40";

    state.readings.push(bpm);
    state.sparklineReadings.push(bpm);
    if (state.sparklineReadings.length > SPARKLINE_MAX_POINTS) {
      state.sparklineReadings.shift();
    }
    drawSparkline(state.sparklineReadings);
    if (!state.connected || state.readings.length === ANALYSIS_THRESHOLD) {
      runBackendAnalysis();
    } else if (state.readings.length > ANALYSIS_THRESHOLD && !state.analysisTimer) {
      state.analysisTimer = setTimeout(runBackendAnalysis, 5000);
    }
  }

  function onHRMeasurement(event) {
    const value = event.target.value;
    if (value.byteLength < 2) return;
    const flags = value.getUint8(0);
    if ((flags & 1) && value.byteLength < 3) return;
    const bpm = (flags & 0x01) ? value.getUint16(1, true) : value.getUint8(1);
    processBpm(bpm);
  }

  // ── Backend analysis call ─────────────────────────────────────────
  async function runBackendAnalysis() {
    clearTimeout(state.analysisTimer);
    state.analysisTimer = null;
    if (!state.readings.length) return;
    const revision = ++state.revision;
    try {
      const duration = state.sessionStartTime
        ? Math.round((Date.now() - state.sessionStartTime) / 1000)
        : state.readings.length;
      const res = await fetch("/analyze-hr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          readings: [...state.readings],
          durationSeconds: duration,
          age: getAge(),
          restingBpm: getRestingBpm(),
        }),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (revision !== state.revision) return;
      state.analysisResult = data;
      renderAnalysis(data);
    } catch (e) { /* non-blocking */ }
  }

  function renderAnalysis(data) {
    document.getElementById("hr-avg").textContent      = data.avgBpm;
    document.getElementById("hr-min").textContent      = data.minBpm;
    document.getElementById("hr-max").textContent      = data.maxBpm;
    document.getElementById("hr-exertion").textContent = data.exertionScore + "/100";

    const total = Math.max(Object.values(data.zones).reduce((a, b) => a + b, 0), 1);
    const segs = { rest: "zbar-rest", warmup: "zbar-warmup", fatBurn: "zbar-fatburn", cardio: "zbar-cardio", peak: "zbar-peak" };
    for (const [zone, id] of Object.entries(segs)) {
      document.getElementById(id).style.width = (data.zones[zone] / total * 100) + "%";
    }

    // Reading distribution
    if (zoneTimesEl) {
      const zoneLabels = { rest: "Rest", warmup: "Warm-up", fatBurn: "Moderate", cardio: "Cardio", peak: "Peak" };
      zoneTimesEl.innerHTML = Object.entries(data.zones)
        .map(([z, s]) => `<div class="zt-row"><span class="zt-zone">${zoneLabels[z]}</span><span class="zt-bar-wrap"><span class="zt-bar seg-${z === 'fatBurn' ? 'fatburn' : z}" style="width:${(s/total*100).toFixed(1)}%"></span></span><span class="zt-sec">${s} readings</span></div>`)
        .join("");
      zoneTimesEl.classList.remove("hidden");
    }

    insightBox.textContent = data.insight;
    insightBox.classList.remove("hidden");

    // Intensity conflict notice
    const manualIntensity = intensitySelect?.value;
    if (manualIntensity && manualIntensity !== data.inferredIntensity) {
      intensityNotice.textContent = `ℹ️ Manual: ${manualIntensity} — Detected by HR: ${data.inferredIntensity}. Your heart rate suggests a ${data.inferredIntensity} effort.`;
      intensityNotice.classList.remove("hidden");
    } else { intensityNotice.classList.add("hidden"); }

    applyBtn.textContent = `Apply "${data.inferredIntensity}" intensity to form ↑`;
    applyBtn.classList.remove("hidden");
    applyBtn.onclick = () => {
      if (intensitySelect) intensitySelect.value = data.inferredIntensity;
      applyBtn.textContent = "✓ Applied!";
      intensityNotice.classList.add("hidden");
      setTimeout(() => { applyBtn.textContent = `Apply "${data.inferredIntensity}" intensity to form ↑`; }, 2000);
    };
    analysisPanel.classList.remove("hidden");
  }

  // ── BLE connection ────────────────────────────────────────────────
  function setStatus(s) {
    statusBadge.textContent = s === "connected" ? "Connected" : s === "connecting" ? "Connecting…" : "Disconnected";
    statusBadge.className = "hr-status-badge" + (s !== "disconnected" ? " " + s : "");
  }

  async function connectBLE() {
    if (!navigator.bluetooth) return;
    try {
      setStatus("connecting");
      connectBtn.disabled = true;
      state.device = await navigator.bluetooth.requestDevice({
        filters: [{ services: ["heart_rate"] }],
      });
      state.device.addEventListener("gattserverdisconnected", onDisconnected);
      const server = await state.device.gatt.connect();
      const service = await server.getPrimaryService("heart_rate");
      state.characteristic = await service.getCharacteristic("heart_rate_measurement");
      await state.characteristic.startNotifications();
      state.characteristic.addEventListener("characteristicvaluechanged", onHRMeasurement);
      resetSession();
      state.connected = true;
      setStatus("connected");
      connectBtn.classList.add("hidden");
      disconnectBtn.classList.remove("hidden");
    } catch (err) {
      state.device?.removeEventListener("gattserverdisconnected", onDisconnected);
      state.device?.gatt?.disconnect();
      if (err.name !== "NotFoundError") alert("Could not connect. Check your sensor or enter BPM manually.");
      console.error("BLE error:", err);
      setStatus("disconnected");
      connectBtn.disabled = false;
    }
  }

  function onDisconnected() {
    if (!state.connected) return;
    state.connected = false;
    state.characteristic?.removeEventListener("characteristicvaluechanged", onHRMeasurement);
    state.device?.removeEventListener("gattserverdisconnected", onDisconnected);
    setStatus("disconnected");
    connectBtn.disabled = false;
    connectBtn.classList.remove("hidden");
    disconnectBtn.classList.add("hidden");
    bpmNumber.textContent = "--";
    heartIcon.textContent = "🤍";
    zonePill.textContent = "—";
    zonePill.className = "hr-zone-pill";
    // Run final analysis on disconnect if enough data exists
    if (state.readings.length) runBackendAnalysis();
  }

  async function disconnectBLE() {
    if (state.characteristic) {
      try { await state.characteristic.stopNotifications(); } catch(_) {}
    }
    if (state.device && state.device.gatt.connected) {
      state.device.gatt.disconnect();
    }
    if (state.connected) onDisconnected();
  }

  function resetSession() {
    clearTimeout(state.analysisTimer);
    state.revision++;
    state.cleared = true;
    state.analysisTimer = state.sessionStartTime = state.analysisResult = null;
    state.readings = [];
    state.sparklineReadings = [];
    drawSparkline([]);
    analysisPanel.classList.add("hidden");
    bpmNumber.textContent = "--";
    zonePill.textContent = "—";
  }
  document.getElementById("hr-reset").onclick = resetSession;
  for (const input of [ageInput, restingBpmInput]) input.addEventListener("change", runBackendAnalysis);
  connectBtn.addEventListener("click", connectBLE);
  disconnectBtn.addEventListener("click", disconnectBLE);

  // ── Manual BPM logging ────────────────────────────────────────────
  manualLogBtn.addEventListener("click", () => {
    const val = parseInt(manualBpmInput.value, 10);
    if (!val || val < 30 || val > 250) { manualBpmInput.focus(); return; }
    processBpm(val);
    manualBpmInput.value = "";
  });

  // Expose to form submit handler
  window._hrState          = state;
  window._hrGetAnalysis    = async () => { await runBackendAnalysis(); return state.analysisResult; };
  window._hrGetReadings    = () => state.readings;
  window._hrGetRestingBpm  = getRestingBpm;
})();
