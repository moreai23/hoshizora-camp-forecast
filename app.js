const LOCATIONS = [
  { id: "fukuoka", name: "福岡県 福岡市周辺", note: "現在地・市街地は光害多め", darkness: 0.32, latitude: 33.5902, longitude: 130.4017 },
  { id: "achi", name: "長野県 阿智村周辺", note: "高原・光害少なめ", darkness: 0.96, latitude: 35.4439, longitude: 137.7474 },
  { id: "fujigoko", name: "山梨県 富士五湖周辺", note: "湖畔・南の空が開けやすい", darkness: 0.82, latitude: 35.5170, longitude: 138.7520 },
  { id: "nasu", name: "栃木県 那須高原周辺", note: "高原・林間サイトも豊富", darkness: 0.78, latitude: 37.0200, longitude: 140.0000 },
  { id: "asokujyu", name: "熊本県 阿蘇・久住周辺", note: "草原・広い空", darkness: 0.93, latitude: 32.8800, longitude: 131.0500 },
];

const state = {
  location: LOCATIONS[0],
  viewDate: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  selectedDate: null,
  windThreshold: Number(localStorage.getItem("windThreshold") || 5),
  notes: JSON.parse(localStorage.getItem("campNotes") || "{}"),
  weatherByDate: {},
  weatherStatus: "loading",
};

const els = Object.fromEntries([
  "calendarGrid", "calendarTitle", "locationName", "quickSummary", "moonVisual", "moonTitle", "moonTip",
  "detailDialog", "detailLocation", "detailDate", "scoreRing", "scoreValue", "chanceTitle", "bestTime",
  "conditionList", "noteInput", "locationDialog", "locationOptions", "notesDialog", "savedNotes",
  "settingsDialog", "windThreshold", "windThresholdOutput", "toast", "dataStatus", "monthIndicator"
].map(id => [id, document.getElementById(id)]));

const pad = n => String(n).padStart(2, "0");
const dateKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

function moonAge(date) {
  const knownNewMoon = Date.UTC(2000, 0, 6, 18, 14);
  const days = (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 12) - knownNewMoon) / 86400000;
  return ((days % 29.53058867) + 29.53058867) % 29.53058867;
}

function moonInfo(date) {
  const age = moonAge(date);
  let name = "満ちていく月";
  let tip = "月が沈む時間を確認すると、星空の狙い目が分かります。";
  if (age < 2 || age > 27.5) { name = "新月前後"; tip = "月明かりが少なく、天の川や淡い星まで見つけやすい夜です。"; }
  else if (age < 6) { name = "三日月"; tip = "月が早めに沈むため、夜遅くは星空を楽しみやすくなります。"; }
  else if (age < 9) { name = "上弦の月"; tip = "夜前半は月明かりがあります。月が沈んだ後が星空の狙い目です。"; }
  else if (age < 13) { name = "満月へ向かう月"; tip = "空が明るくなりやすい時期です。月が低い時間を狙いましょう。"; }
  else if (age < 17) { name = "満月前後"; tip = "夜空が明るく、天の川は見えにくい時期です。月そのものを楽しむ夜です。"; }
  else if (age < 21) { name = "欠けていく月"; tip = "夜前半は比較的暗く、月が昇る前が星空向きです。"; }
  else if (age < 24.5) { name = "下弦の月"; tip = "夜後半から明け方に月明かりが出ます。夜前半が狙い目です。"; }
  else { name = "細い月"; tip = "月明かりの影響が少なく、天の川を狙いやすい時期です。"; }
  const illumination = (1 - Math.cos((age / 29.53058867) * Math.PI * 2)) / 2;
  return { age, name, tip, illumination };
}

function seasonFactor(date) {
  const month = date.getMonth() + 1;
  return ({1:.28,2:.34,3:.48,4:.63,5:.78,6:.92,7:1,8:.98,9:.86,10:.66,11:.45,12:.32})[month];
}

function forecastFor(date) {
  const moon = moonInfo(date);
  const weather = state.weatherByDate[dateKey(date)] || null;
  const moonScore = Math.pow(1 - moon.illumination, .7) * 25;
  const milkyScore = seasonFactor(date) * 30;
  const darkScore = state.location.darkness * 10;
  const astronomyScore = moonScore + milkyScore + darkScore;
  const cloudScore = weather ? (1 - weather.clouds / 100) * 25 : 0;
  const windScore = weather ? clamp((8 - weather.wind) / 8, 0, 1) * 10 : 0;
  const score = weather
    ? Math.round(clamp(astronomyScore + cloudScore + windScore, 0, 100))
    : Math.round(clamp((astronomyScore / 65) * 100, 0, 100));
  const level = score >= 78 ? "excellent" : score >= 62 ? "good" : score >= 45 ? "caution" : "poor";
  const symbol = level === "excellent" ? "◎" : level === "good" ? "○" : level === "caution" ? "△" : "×";
  const startHour = 22 + Math.round((1 - seasonFactor(date)) * 2);
  const bestTime = `${startHour}:30から${startHour >= 23 ? "2:00" : "1:30"}`;
  const tags = [];
  if (moon.illumination > .72) tags.push({ text: "月明", type: "moon" });
  else if (moon.illumination < .18) tags.push({ text: "新月", type: "moon" });
  if (weather?.wind >= state.windThreshold) tags.push({ text: `風${weather.wind}`, type: "alert" });
  if (weather?.clouds > 62) tags.push({ text: "雲多", type: "alert" });
  return { moon, weather, score, level, symbol, bestTime, tags };
}

function updateDataStatus(message, type = "ok") {
  els.dataStatus.innerHTML = `<span class="status-dot ${type}"></span><span>${message}</span>`;
}

async function loadWeather() {
  state.weatherStatus = "loading";
  state.weatherByDate = {};
  updateDataStatus("Open-Meteoから実際の天気予報を取得しています", "loading");
  renderCalendar();

  const params = new URLSearchParams({
    latitude: state.location.latitude,
    longitude: state.location.longitude,
    hourly: "cloud_cover,precipitation_probability,wind_speed_10m,wind_gusts_10m",
    forecast_days: "16",
    timezone: "auto",
    wind_speed_unit: "ms",
  });

  try {
    const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const grouped = {};
    const firstForecastDay = data.hourly.time[0].split("T")[0];
    data.hourly.time.forEach((time, index) => {
      const [rawDay, clock] = time.split("T");
      const hour = Number(clock.slice(0, 2));
      if (hour < 20 && hour > 4) return;
      const earlyMorning = hour <= 4;
      if (earlyMorning && rawDay === firstForecastDay) return;
      const groupedDate = new Date(`${rawDay}T12:00:00`);
      if (earlyMorning) groupedDate.setDate(groupedDate.getDate() - 1);
      const day = dateKey(groupedDate);
      grouped[day] ||= { clouds: [], rain: [], wind: [], gust: [] };
      grouped[day].clouds.push(data.hourly.cloud_cover[index]);
      grouped[day].rain.push(data.hourly.precipitation_probability[index]);
      grouped[day].wind.push(data.hourly.wind_speed_10m[index]);
      grouped[day].gust.push(data.hourly.wind_gusts_10m[index]);
    });
    Object.entries(grouped).forEach(([day, values]) => {
      const avg = list => list.reduce((sum, value) => sum + (value ?? 0), 0) / Math.max(list.length, 1);
      state.weatherByDate[day] = {
        clouds: Math.round(avg(values.clouds)),
        rain: Math.round(Math.max(...values.rain)),
        wind: Number(avg(values.wind).toFixed(1)),
        gust: Number(Math.max(...values.gust).toFixed(1)),
      };
    });
    state.weatherStatus = "ready";
    const days = Object.keys(state.weatherByDate);
    updateDataStatus(`実予報を表示中: ${days[0]}〜${days.at(-1)}（Open-Meteo）`);
  } catch (error) {
    state.weatherStatus = "error";
    updateDataStatus("天気予報を取得できませんでした。天文条件のみ表示します", "error");
  }
  renderCalendar();
}

function renderCalendar() {
  const today = new Date();
  const todayKey = dateKey(today);
  const year = state.viewDate.getFullYear();
  const month = state.viewDate.getMonth();
  els.calendarTitle.textContent = `${year}年${month + 1}月`;
  els.monthIndicator.textContent = `${month + 1}月`;
  const first = new Date(year, month, 1);
  const gridStart = new Date(year, month, 1 - first.getDay());
  els.calendarGrid.innerHTML = "";
  let best = null;
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    const f = forecastFor(d);
    if (d.getMonth() === month && (!best || f.score > best.score)) best = { date: d, ...f };
    const btn = document.createElement("button");
    btn.className = `day-cell ${d.getMonth() !== month ? "outside" : ""} ${d.getDay() === 0 || d.getDay() === 6 ? "weekend" : ""} ${dateKey(d) === todayKey ? "today" : ""}`;
    btn.dataset.date = dateKey(d);
    btn.setAttribute("aria-label", `${d.getMonth()+1}月${d.getDate()}日 星空チャンス${f.symbol}`);
    btn.innerHTML = `<span class="day-number">${d.getDate()}</span>${dateKey(d) === todayKey ? '<span class="today-label">今日</span>' : ''}<div class="day-score ${f.level}-text">${f.symbol}</div><div class="day-tags">${f.tags.slice(0,2).map(t => `<span class="tag ${t.type}">${t.text}</span>`).join("")}</div>`;
    btn.addEventListener("click", () => openDetail(d));
    els.calendarGrid.appendChild(btn);
  }
  if (best) {
    const label = best.weather ? "総合予報" : "天文条件";
    els.quickSummary.innerHTML = `<strong>${best.date.getMonth()+1}/${best.date.getDate()} が今月の狙い目</strong>${best.bestTime}・${label} ${best.score}点`;
  }
  renderMoonInsight(new Date(year, month, 15));
}

function renderMoonInsight(date) {
  const moon = moonInfo(date);
  els.moonTitle.textContent = moon.name;
  els.moonTip.textContent = moon.tip;
  const shadow = Math.round(12 + moon.illumination * 42);
  els.moonVisual.style.boxShadow = `inset -${shadow}px 0 0 #27313a`;
}

function openDetail(date) {
  state.selectedDate = date;
  const f = forecastFor(date);
  const key = `${state.location.id}:${dateKey(date)}`;
  els.detailLocation.textContent = state.location.name;
  els.detailDate.textContent = `${date.getFullYear()}年${date.getMonth()+1}月${date.getDate()}日`;
  els.scoreValue.textContent = f.score;
  els.scoreRing.style.borderColor = f.level === "excellent" ? "var(--cyan)" : f.level === "good" ? "var(--green)" : f.level === "caution" ? "var(--yellow)" : "#68747b";
  els.chanceTitle.textContent = f.level === "excellent" ? "天の川チャンス高め" : f.level === "good" ? "条件が合えば期待できます" : f.level === "caution" ? "注意条件があります" : "この日は厳しめです";
  els.bestTime.textContent = `${f.bestTime}が狙い目です`;
  els.noteInput.value = state.notes[key] || "";
  const moonImpact = f.moon.illumination > .72 ? "空が明るく天の川は見えにくいです" : f.moon.illumination < .18 ? "月明かりが少なく星空向きです" : f.moon.tip;
  const windTip = f.weather?.wind >= state.windThreshold ? "林間サイトや建物の陰を検討" : "キャンプしやすい風です";
  const items = [
    ["天の川", f.bestTime, `南から南西・季節条件 ${Math.round(seasonFactor(date)*100)}%`],
    ["月明かり", f.moon.name, moonImpact],
    ["光害", state.location.darkness > .8 ? "少なめ" : state.location.darkness > .5 ? "やや少なめ" : "多め", state.location.note],
  ];
  if (f.weather) {
    items.splice(2, 0,
      ["天気（実予報）", `雲量 ${f.weather.clouds}%`, `降水確率 ${f.weather.rain}%・Open-Meteo`],
      ["風（実予報）", `平均 ${f.weather.wind}m/s`, `突風 ${f.weather.gust}m/s・${windTip}`],
    );
  }
  els.conditionList.innerHTML = items.map(([label, value, tip]) => `<article class="condition-item"><header><span>${label}</span></header><strong>${value}</strong><p>${tip}</p></article>`).join("");
  els.detailDialog.showModal();
}

function renderLocations() {
  els.locationOptions.innerHTML = LOCATIONS.map(loc => `<button class="location-option" data-location="${loc.id}"><strong>${loc.name}</strong><span>${loc.note}</span></button>`).join("");
  els.locationOptions.querySelectorAll("button").forEach(btn => btn.addEventListener("click", () => {
    state.location = LOCATIONS.find(l => l.id === btn.dataset.location);
    els.locationName.textContent = state.location.name;
    els.locationDialog.close();
    loadWeather();
    showToast("観測場所を変更しました");
  }));
}

function renderNotes() {
  const entries = Object.entries(state.notes).filter(([,v]) => v.trim());
  els.savedNotes.innerHTML = entries.length ? entries.map(([key, text]) => {
    const [, date] = key.split(":");
    return `<article class="saved-note"><strong>${date}</strong><span>${text}</span></article>`;
  }).join("") : `<p class="support-copy">保存したメモはまだありません。日付詳細から残せます。</p>`;
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("visible");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => els.toast.classList.remove("visible"), 1800);
}

document.getElementById("prevMonth").addEventListener("click", () => { state.viewDate.setMonth(state.viewDate.getMonth() - 1); renderCalendar(); });
document.getElementById("nextMonth").addEventListener("click", () => { state.viewDate.setMonth(state.viewDate.getMonth() + 1); renderCalendar(); });
document.getElementById("locationButton").addEventListener("click", () => els.locationDialog.showModal());
document.getElementById("settingsButton").addEventListener("click", () => els.settingsDialog.showModal());
document.getElementById("saveNoteButton").addEventListener("click", () => {
  const key = `${state.location.id}:${dateKey(state.selectedDate)}`;
  state.notes[key] = els.noteInput.value;
  localStorage.setItem("campNotes", JSON.stringify(state.notes));
  els.detailDialog.close();
  showToast("メモを保存しました");
});
document.querySelectorAll("[data-close-dialog]").forEach(btn => btn.addEventListener("click", () => document.getElementById(btn.dataset.closeDialog).close()));
document.querySelectorAll(".nav-item").forEach(btn => btn.addEventListener("click", () => {
  document.querySelectorAll(".nav-item").forEach(n => n.classList.remove("active"));
  btn.classList.add("active");
  if (btn.dataset.view === "location") els.locationDialog.showModal();
  if (btn.dataset.view === "notes") { renderNotes(); els.notesDialog.showModal(); }
}));
els.windThreshold.addEventListener("input", () => {
  state.windThreshold = Number(els.windThreshold.value);
  els.windThresholdOutput.textContent = `${state.windThreshold.toFixed(1)} m/s`;
  localStorage.setItem("windThreshold", state.windThreshold);
  renderCalendar();
});

els.windThreshold.value = state.windThreshold;
els.windThresholdOutput.textContent = `${state.windThreshold.toFixed(1)} m/s`;
renderLocations();
renderCalendar();
loadWeather();
