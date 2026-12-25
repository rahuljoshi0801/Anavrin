// The form is a complete snapshot of the displayed local day.
const form = document.getElementById("fitness-form");
const catalog = JSON.parse(document.getElementById("nutrition-data").textContent);
const historyState = JSON.parse(document.getElementById("history-data").textContent);
function localDate(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,"0"), String(d.getDate()).padStart(2,"0")].join("-");
}
const logDay = localDate();
const saved = historyState.find(row => row.day === logDay)?.summary;
const lastProfile = saved || historyState.find(row => row.day)?.summary;
for (const field of ["sex","goal","age","heightCm","weightKg"]) {
  if (lastProfile?.[field]) form.elements[field].value = lastProfile[field];
}
for (const field of ["steps","workoutIntensity","workoutNotes"]) {
  if (saved) form.elements[field].value = saved[field];
}
const items = saved?.foodItems?.map(item => ({...item})) || [];
const slot = document.getElementById("meal-slot");
const rows = document.getElementById("meal-items");
const search = document.getElementById("dish-search");
const picker = document.getElementById("dish");
const choices = Array.from(picker.options);
search.addEventListener("input", () => {
  const query = search.value.trim().toLowerCase();
  picker.replaceChildren(...choices.filter(o => o.text.toLowerCase().includes(query)));
  document.getElementById("add-dish").disabled = !picker.value;
});

function updateTotals() {
  const sum = key => items.reduce((n, i) => n + catalog[i.id][key] * i.multiplier, 0);
  document.getElementById("meal-total").textContent = items.length
    ? Math.round(sum("calories")) + " kcal · " + sum("proteinG").toFixed(1) + " g protein · " +
      sum("carbsG").toFixed(1) + " g carbs · " + sum("fatG").toFixed(1) + " g fat"
    : "No food logged yet.";
}

function renderItems() {
  rows.replaceChildren();
  for (const item of items) {
    const info = catalog[item.id];
    const row = document.createElement("div");
    row.className = "meal-line";
    const label = document.createElement("label");
    label.textContent = item.slot + " · " + info.displayName + " · " + info.servingLabel;
    const amount = document.createElement("input");
    Object.assign(amount, {type:"number", min:"0.25", max:"50", step:"0.25", required:true, value:item.multiplier});
    amount.setAttribute("aria-label", "Servings of " + info.displayName + " at " + item.slot);
    amount.oninput = () => {
      item.multiplier = Number(amount.value);
      updateTotals();
    };
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "ghost-btn";
    remove.textContent = "Remove";
    remove.onclick = () => { items.splice(items.indexOf(item),1); renderItems(); };
    row.append(label, amount, remove);
    rows.append(row);
  }
  updateTotals();
}

function addDish(id) {
  if (!catalog[id]) return;
  const found = items.find(i => i.slot === slot.value && i.id === id);
  if (found) found.multiplier = Math.min(50, found.multiplier + 1);
  else items.push({id, multiplier:1, slot:slot.value});
  renderItems();
}
document.getElementById("add-dish").onclick = () => addDish(picker.value);
renderItems();

const photo = document.getElementById("meal-photo");
const statusText = document.getElementById("prediction-status");
const matches = document.getElementById("prediction-list");
let scanNumber = 0;
async function scanDish(file) {
  const scan = ++scanNumber;
  matches.replaceChildren();
  document.getElementById("prediction-panel").classList.add("hidden");
  statusText.textContent = "";
  if (!file) return;
  statusText.textContent = "Checking the photo…";
  try {
    const body = new FormData();
    body.append("image", file);
    const response = await fetch("/predict-food", {method:"POST",body});
    const data = await response.json();
    if (scan !== scanNumber) return;
    if (!response.ok) throw Error(data.error);
    for (const {foodId,label,probability} of data.predictions) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ghost-btn";
      button.textContent = (catalog[foodId]?.displayName || label) + " · " + Math.round(probability * 100) + "%";
      button.disabled = !catalog[foodId];
      button.onclick = () => { addDish(foodId); button.disabled = true; };
      const li = document.createElement("li");
      li.append(button);
      matches.append(li);
    }
    statusText.textContent = (data.predictions[0]?.probability < .7 ? "Uncertain match. " : "") +
      "Choose a match to add it to the selected meal.";
    document.getElementById("prediction-panel").classList.remove("hidden");
  } catch (error) {
    if (scan === scanNumber) statusText.textContent = error.message + " You can still add dishes manually.";
  }
}

const canvas = document.getElementById("plate-crop");
const context = canvas.getContext("2d");
const plate = document.getElementById("plate");
let bitmap, start;
function drawPlate() {
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
}
photo.addEventListener("change", async () => {
  const file = photo.files[0];
  plate.hidden = true;
  bitmap?.close();
  bitmap = start = null;
  if (file?.size > 10 * 1024 * 1024) {
    scanDish(null);
    statusText.textContent = "Use a photo under 10 MB.";
    return;
  }
  scanDish(file);
  if (!file) return;
  try {
    const image = await createImageBitmap(file);
    if (photo.files[0] !== file) return image.close();
    bitmap = image;
    const scale = Math.min(1, 1200 / Math.max(image.width, image.height));
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    drawPlate();
    plate.hidden = false;
  } catch { /* Full-photo recognition remains available. */ }
});
function point(event) {
  const box = canvas.getBoundingClientRect();
  return [Math.max(0,Math.min(1,(event.clientX-box.left)/box.width))*canvas.width,
          Math.max(0,Math.min(1,(event.clientY-box.top)/box.height))*canvas.height];
}
canvas.onpointerdown = event => {
  if (!bitmap || !event.isPrimary) return;
  canvas.setPointerCapture(event.pointerId);
  start = point(event);
};
canvas.onpointermove = event => {
  if (!start || !event.isPrimary) return;
  const [x,y] = point(event);
  drawPlate();
  context.strokeStyle = "white";
  context.lineWidth = 4;
  context.strokeRect(start[0],start[1],x-start[0],y-start[1]);
};
canvas.onpointercancel = () => { start = null; if (bitmap) drawPlate(); };
canvas.onpointerup = event => {
  if (!start || !event.isPrimary) return;
  const [x,y] = point(event);
  const [a,b] = start;
  start = null;
  const crop = document.createElement("canvas");
  crop.width = Math.abs(x-a);
  crop.height = Math.abs(y-b);
  if (Math.min(crop.width,crop.height) < 12) return drawPlate();
  drawPlate();
  crop.getContext("2d").drawImage(canvas, -Math.min(a,x), -Math.min(b,y));
  context.strokeRect(a,b,x-a,y-b);
  const token = ++scanNumber;
  crop.toBlob(blob => {
    if (blob && token === scanNumber) scanDish(new File([blob],"dish.jpg",{type:"image/jpeg"}));
  },"image/jpeg",.95);
};

function renderWeek(records) {
  const report = document.getElementById("history-section");
  if (!report) return;
  const week = Array.from({length:7}, (_,i) => {
    const day = localDate(i - 6);
    return records.find(row => row.day === day) || {day};
  });
  const chart = document.getElementById("week-chart");
  chart.replaceChildren();
  const peak = Math.max(1,...week.map(row => row.calorieIntake || 0));
  for (const row of week) {
    const cell = document.createElement("div");
    const bar = document.createElement("span");
    bar.style.height = (row.calorieIntake || 0) / peak * 85 + "px";
    cell.append(String(row.calorieIntake ?? "—"), bar, row.day.slice(5));
    chart.append(cell);
  }
  const days = records.filter(r => r.day >= localDate(-29) && r.day <= logDay && r.calorieIntake > 0);
  document.getElementById("month-summary").textContent = days.length
    ? "30-day average · " + Math.round(days.reduce((n,r) => n+r.calorieIntake,0)/days.length) +
      " kcal across " + days.length + " days with meals."
    : "Log a meal to see your average.";
  document.getElementById("week-csv").onclick = () => {
    const csv = ["Date,Calories,Steps,Activity kcal,Maintenance kcal,Goal",
      ...week.map(r => [r.day,r.calorieIntake,r.steps,r.caloriesBurned,r.maintenanceCalories,r.recommendedGoal].join(","))];
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv.join("\r\n")], {type:"text/csv"}));
    link.download = "anavrin-" + logDay + ".csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  document.getElementById("week-print").onclick = () => window.print();
  const historyList = document.getElementById("entries");
  historyList.replaceChildren();
  for (const r of records.slice(0, 7)) {
    const li = document.createElement("li");
    li.textContent = (r.day || r.createdAt.slice(0,10)) + " · " + r.calorieIntake + " kcal · " + r.steps +
      " steps · " + r.workoutIntensity + " · " + (r.day ? r.recommendedGoal : "Earlier check-in");
    historyList.append(li);
  }
}
renderWeek(historyState);
