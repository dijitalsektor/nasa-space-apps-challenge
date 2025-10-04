// MARS EXPLORATION MISSION
// Simple canvas game: Move the Rover,
// Scan photo points from NASA API (E),
// Collect score

"use strict";

// ------------------------ Constants and Helpers ------------------------
const API_URL = "https://api.nasa.gov/mars-photos/api/v1/rovers/curiosity/photos?sol=1000&api_key=puIlu3RFFU0AlWaYQ0I1LguxQXmuh4x4eLhagXE3";
const CANVAS_W = 1024;
const CANVAS_H = 576;
const WORLD_W = 4096;
const WORLD_H = 3072;
const ROVER_SPEED = 220; // px/s
const SCAN_RADIUS = 120; // px
const GAME_DURATION_S = 1 * 60; // 1 minute
const MARS_BG_URL = "img/bg.jpg";
const LS_BG_KEY = "custom_bg_url";

/** Random but deterministic number generator (seed -> [0,1)) */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function() {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

function formatTime(seconds) {
  const m = Math.floor(seconds / 60).toString().padStart(2, "0");
  const s = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

// ------------------------ Game State ------------------------
const state = {
  canvas: null,
  ctx: null,
  keys: new Set(),
  lastTime: 0,
  paused: false,
  timeLeft: GAME_DURATION_S,
  score: 0,
  scannedCount: 0,
  targetCount: 0,
  quizCorrect: 0,
  quizWrong: 0,
  tutorialSpeechIdx: 0,
  rover: {
    x: WORLD_W / 2,
    y: WORLD_H / 2,
    w: 48,
    h: 32,
    angle: 0,
    vx: 0,
    vy: 0,
    bobT: 0,
    bobY: 0,
    facing: 1
  },
  camera: { x: 0, y: 0 },
  worldLayers: {
    terrainPattern: null
  },
  spots: [], // { id, x, y, data: photo, scanned }
  images: {
    rover: null,
    marker: null
  }
};

// ------------------------ UI Elements ------------------------
const els = {
  score: document.getElementById("score"),
  timer: document.getElementById("timer"),
  scanned: document.getElementById("scanned"),
  target: document.getElementById("target"),
  missionLog: document.getElementById("mission-log"),
  pause: document.getElementById("pause-overlay"),
  resumeBtn: document.getElementById("resume-btn"),
  gameover: document.getElementById("gameover-overlay"),
  gameoverText: document.getElementById("gameover-text"),
  restartBtn: document.getElementById("restart-btn"),
  toast: document.getElementById("toast"),
  photoModal: document.getElementById("photo-modal"),
  photoClose: document.getElementById("photo-close"),
  photoImg: document.getElementById("photo-img"),
  photoMeta: document.getElementById("photo-meta"),
  photoEdu: document.getElementById("photo-edu"),
  eduToggle: document.getElementById("edu-toggle"),
  eduPanel: document.getElementById("edu-panel"),
  eduClose: document.getElementById("edu-close"),
  eduTabs: null,
  eduMarsList: document.getElementById("edu-mars-list"),
  eduRoverList: document.getElementById("edu-rover-list"),
  eduCamList: document.getElementById("edu-cam-list"),
  quizOverlay: document.getElementById("quiz-overlay"),
  quizQuestion: document.getElementById("quiz-question"),
  quizOptions: document.getElementById("quiz-options"),
  quizSkip: document.getElementById("quiz-skip"),
  quizCorrectVal: document.getElementById("quiz-correct"),
  quizWrongVal: document.getElementById("quiz-wrong"),
  tutorialOverlay: document.getElementById("tutorial-overlay"),
  startMissionBtn: null,
  tutTabs: null,
  tutMarsList: document.getElementById("tut-mars-list"),
  tutRoverList: document.getElementById("tut-rover-list"),
  tutCamList: document.getElementById("tut-cam-list"),
  feedbackFlash: document.getElementById("feedback-flash"),
  fsBtn: document.getElementById("fs-btn"),
  bgBtn: document.getElementById("bg-btn"),
  bgPanel: document.getElementById("bg-panel"),
  bgUrl: document.getElementById("bg-url"),
  bgApply: document.getElementById("bg-apply"),
  bgReset: document.getElementById("bg-reset"),
  bgSamplesGrid: document.getElementById("bg-samples-grid"),
  speechText: document.getElementById("speech-text"),
  speechNext: document.getElementById("speech-next"),
  // Scores UI
  scoreBtn: document.getElementById("score-btn"),
  scorePanel: document.getElementById("score-panel"),
  scoreClose: document.getElementById("score-close"),
  scoreList: document.getElementById("score-list"),
  saveScoreBtn: document.getElementById("save-score-btn"),
  playerNameInput: document.getElementById("player-name"),
  openScoresBtn: document.getElementById("open-scores-btn"),
};

// ------------------------ Initialization ------------------------
window.addEventListener("load", init);

function init() {
  state.canvas = document.getElementById("game-canvas");
  state.ctx = state.canvas.getContext("2d");

  loadAssets().then(() => {
    setupInput();
    setupUI();
    setupEduPanel();
    populateEduContent();
    setupTutorial();
    populateTutorialContent();
    return buildTerrainPattern();
  }).then(() => {
    return fetchNasaPhotos()
      .then(photos => createSpotsFromPhotos(photos))
      .catch(err => showToast(`Data could not be retrieved: ${err?.message ?? err}`));
  }).finally(() => {
    state.lastTime = performance.now();
    // Game should be paused until training is completed
    state.paused = true;
    els.tutorialOverlay.classList.remove("hidden");
    requestAnimationFrame(tick);
  });
}

function setupUI() {
  els.resumeBtn.addEventListener("click", togglePause);
  els.restartBtn.addEventListener("click", restartGame);
  els.photoClose.addEventListener("click", closePhotoModal);
  state.canvas.addEventListener("click", () => state.canvas.focus());
  els.quizSkip.addEventListener("click", () => closeQuiz());
  els.eduClose.addEventListener("click", () => {
    els.eduPanel.classList.add("hidden");
  });
  els.fsBtn.addEventListener("click", toggleFullscreen);
  document.addEventListener("fullscreenchange", onFullscreenChange);
  // BG panel
  els.bgBtn.addEventListener("click", () => {
    els.bgPanel.classList.toggle("hidden");
    if (!els.bgPanel.classList.contains("hidden")) {
      els.bgUrl.value = getCurrentBgUrl();
    }
  });
  els.bgApply.addEventListener("click", async () => {
    const url = (els.bgUrl.value || "").trim();
    if (!url) { showToast("Please enter a URL." ); return; }
    setCustomBgUrl(url);
    await rebuildBackground();
    showToast("Background updated.");
  });
  els.bgReset.addEventListener("click", async () => {
    clearCustomBgUrl();
    els.bgUrl.value = getCurrentBgUrl();
    await rebuildBackground();
    showToast("Background reset.");
  });
  setupBgSamples();
  // Scores UI
  if (els.scoreBtn) els.scoreBtn.addEventListener("click", () => toggleScorePanel(true));
  if (els.openScoresBtn) els.openScoresBtn.addEventListener("click", () => toggleScorePanel(true));
  if (els.scoreClose) els.scoreClose.addEventListener("click", () => toggleScorePanel(false));
  if (els.saveScoreBtn) els.saveScoreBtn.addEventListener("click", saveCurrentScore);
  renderScores();
}

function setupInput() {
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      togglePause();
      return;
    }
    state.keys.add(e.key);
  });
  window.addEventListener("keyup", (e) => {
    state.keys.delete(e.key);
  });
}

function togglePause() {
  state.paused = !state.paused;
  els.pause.classList.toggle("hidden", !state.paused);
}

function restartGame() {
  state.score = 0;
  state.scannedCount = 0;
  state.timeLeft = GAME_DURATION_S;
  state.rover.x = WORLD_W / 2;
  state.rover.y = WORLD_H / 2;
  state.spots.forEach(s => s.scanned = false);
  state.quizCorrect = 0;
  state.quizWrong = 0;
  state._quizCount = 0;
  els.gameover.classList.add("hidden");
  els.pause.classList.add("hidden");
  els.photoModal.classList.add("hidden");
  toggleScorePanel(false);
  // Update HUD immediately
  els.score.textContent = String(state.score);
  els.scanned.textContent = String(state.scannedCount);
  els.timer.textContent = formatTime(state.timeLeft);
  els.quizCorrectVal.textContent = String(state.quizCorrect);
  els.quizWrongVal.textContent = String(state.quizWrong);
  // Continue
  state.paused = false;
}

// ------------------------ Scores ------------------------
const LS_SCORES_KEY = "scores_v1";

function readScores() {
  try { return JSON.parse(localStorage.getItem(LS_SCORES_KEY) || "[]"); } catch { return []; }
}

function writeScores(scores) {
  try { localStorage.setItem(LS_SCORES_KEY, JSON.stringify(scores)); } catch {}
}

function renderScores() {
  if (!els.scoreList) return;
  const scores = readScores().sort((a, b) => b.score - a.score).slice(0, 20);
  els.scoreList.innerHTML = "";
  scores.forEach(s => {
    const li = document.createElement("li");
    const date = new Date(s.time).toLocaleString();
    li.textContent = `${s.name || "Anon"} — ${s.score} points — ${date}`;
    els.scoreList.appendChild(li);
  });
}

function saveCurrentScore() {
  if (!els.playerNameInput) return;
  const name = (els.playerNameInput.value || "Anon").trim();
  localStorage.setItem("last_player_name", name);
  const entry = { name, score: state.score, scanned: state.scannedCount, time: Date.now() };
  const scores = readScores();
  scores.push(entry);
  writeScores(scores);
  renderScores();
  showToast("Score saved.");
  
  // Oyunu yeniden başlat
  restartGame();
}

function toggleScorePanel(show) {
  if (!els.scorePanel) return;
  els.scorePanel.classList.toggle("hidden", show === false);
  if (show) renderScores();
}

// export/import removed

// ------------------------ Assets ------------------------
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

async function loadAssets() {
  // Using small images instead of simple shapes (optional)
  const [rover, marker] = await Promise.all([
    // Moving character: local file img/player.png
    loadImage("img/player.png"),
    // Marker: SVG (remains the same)
    loadImage("data:image/svg+xml;utf8,"
      + encodeURIComponent(`
<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32'>
  <circle cx='16' cy='16' r='10' fill='none' stroke='#ff6b35' stroke-width='3'/>
  <circle cx='16' cy='16' r='3' fill='#ff6b35'/>
</svg>`))
  ]);
  state.images.rover = rover;
  state.images.marker = marker;
}

function loadImageCors(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const isHttp = /^https?:/i.test(src);
    img.onload = () => resolve(img);
    img.onerror = reject;
    if (isHttp) {
      img.crossOrigin = "anonymous";
      img.src = proxifyImageUrl(src);
    } else {
      // Local/relative paths: Don't use CORS, don't use proxy
      img.src = src;
    }
  });
}

function getCurrentBgUrl() {
  try { return localStorage.getItem(LS_BG_KEY) || MARS_BG_URL; } catch { return MARS_BG_URL; }
}

function setCustomBgUrl(url) {
  try { localStorage.setItem(LS_BG_KEY, url); } catch {}
}

function clearCustomBgUrl() {
  try { localStorage.removeItem(LS_BG_KEY); } catch {}
}

async function rebuildBackground() {
  await buildTerrainPattern();
}

async function buildTerrainPattern() {
  try {
    const img = await loadImageCors(getCurrentBgUrl());
    const off = document.createElement("canvas");
    off.width = img.width; off.height = img.height;
    const c = off.getContext("2d");
    c.drawImage(img, 0, 0);
    state.worldLayers.terrainPattern = state.ctx.createPattern(off, "repeat");
    return;
  } catch {
    // Fallback: procedural texture
    const off = document.createElement("canvas");
    off.width = 256; off.height = 256;
    const c = off.getContext("2d");
    const grad = c.createRadialGradient(128,128,20,128,128,180);
    grad.addColorStop(0, "#5a2d18");
    grad.addColorStop(1, "#3a1e10");
    c.fillStyle = grad; c.fillRect(0,0,256,256);
    c.globalAlpha = 0.1;
    for (let i=0;i<200;i++) {
      c.fillStyle = i % 2 ? "#000" : "#fff";
      const x = Math.random()*256, y = Math.random()*256;
      const r = Math.random()*2;
      c.beginPath(); c.arc(x,y,r,0,Math.PI*2); c.fill();
    }
    state.worldLayers.terrainPattern = state.ctx.createPattern(off, "repeat");
  }
}

// ------------------------ BG Samples ------------------------
const SAMPLE_SOLS = [1000, 1001, 1002, 1003, 1004];
async function setupBgSamples() {
  try {
    const urls = await fetchSampleBackgrounds(10);
    els.bgSamplesGrid.innerHTML = "";
    urls.slice(0,10).forEach(u => {
      const btn = document.createElement("button");
      const img = document.createElement("img");
      // Proxified and resized URL for small preview
      img.src = proxifyImageUrl(u, { w: 88, h: 88, fit: "cover" });
      img.alt = "bg";
      btn.appendChild(img);
      btn.addEventListener("click", async () => {
        setCustomBgUrl(u);
        els.bgUrl.value = getCurrentBgUrl();
        await rebuildBackground();
        showToast("Background updated.");
      });
      els.bgSamplesGrid.appendChild(btn);
    });
  } catch (e) {
    els.bgSamplesGrid.textContent = "Examples could not be loaded.";
  }
}

async function fetchSampleBackgrounds(limit = 10) {
  // Collect photos from different sol values
  const results = [];
  for (const sol of SAMPLE_SOLS) {
    const url = `https://api.nasa.gov/mars-photos/api/v1/rovers/curiosity/photos?sol=${sol}&api_key=puIlu3RFFU0AlWaYQ0I1LguxQXmuh4x4eLhagXE3`;
    const res = await fetch(url);
    if (!res.ok) continue;
    const data = await res.json();
    const photos = Array.isArray(data?.photos) ? data.photos : [];
    for (const p of photos) {
      if (p?.img_src) results.push(p.img_src);
      if (results.length >= limit) return results;
    }
  }
  return results.slice(0, limit);
}

// ------------------------ Image Proxy (CORS bypass) ------------------------
function proxifyImageUrl(url, opts) {
  try {
    if (!url) return url;
    if (url.startsWith("data:")) return url;
    const u = new URL(url);
    const base = `${u.host}${u.pathname}${u.search}`;
    const params = [];
    if (opts?.w) params.push(`w=${encodeURIComponent(String(opts.w))}`);
    if (opts?.h) params.push(`h=${encodeURIComponent(String(opts.h))}`);
    if (opts?.fit) params.push(`fit=${encodeURIComponent(String(opts.fit))}`);
    const qp = params.length ? `&${params.join("&")}` : "";
    return `https://images.weserv.nl/?url=${encodeURIComponent(base)}${qp}`;
  } catch {
    return url;
  }
}

// ------------------------ NASA API ------------------------
async function fetchNasaPhotos() {
  // Simple cache
  try {
    const cached = sessionStorage.getItem("nasa_mars_photos_sol_1000");
    if (cached) {
      const parsed = JSON.parse(cached);
      updateTargets(parsed.length);
      return parsed;
    }
  } catch {}

  const res = await fetch(API_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const photos = Array.isArray(data?.photos) ? data.photos.slice(0, 50) : [];
  updateTargets(photos.length);
  try { sessionStorage.setItem("nasa_mars_photos_sol_1000", JSON.stringify(photos)); } catch {}
  return photos;
}

function updateTargets(n) {
  state.targetCount = n;
  els.target.textContent = String(n);
}

function createSpotsFromPhotos(photos) {
  const seed = 1000 + photos.length;
  const rnd = mulberry32(seed);
  state.spots = photos.map((p, idx) => {
    const x = Math.floor(rnd() * (WORLD_W - 400)) + 200;
    const y = Math.floor(rnd() * (WORLD_H - 400)) + 200;
    return { id: idx, x, y, data: p, scanned: false };
  });
}

// ------------------------ Game Loop ------------------------
function tick(now) {
  const dt = Math.min(0.033, (now - state.lastTime) / 1000);
  state.lastTime = now;

  if (!state.paused) {
    update(dt);
    render();
  }

  requestAnimationFrame(tick);
}

function update(dt) {
  // Zaman
  state.timeLeft -= dt;
  if (state.timeLeft <= 0) { endGame(); return; }
  els.timer.textContent = formatTime(state.timeLeft);

  // Girdi -> Hareket
  const up = state.keys.has("ArrowUp") || state.keys.has("w") || state.keys.has("W");
  const down = state.keys.has("ArrowDown") || state.keys.has("s") || state.keys.has("S");
  const left = state.keys.has("ArrowLeft") || state.keys.has("a") || state.keys.has("A");
  const right = state.keys.has("ArrowRight") || state.keys.has("d") || state.keys.has("D");
  const scan = state.keys.has("e") || state.keys.has("E");

  let vx = 0, vy = 0;
  if (up) vy -= 1;
  if (down) vy += 1;
  if (left) vx -= 1;
  if (right) vx += 1;
  if (vx !== 0 && vy !== 0) { const inv = 1/Math.sqrt(2); vx*=inv; vy*=inv; }

  state.rover.x += vx * ROVER_SPEED * dt;
  state.rover.y += vy * ROVER_SPEED * dt;
  state.rover.x = clamp(state.rover.x, 0, WORLD_W);
  state.rover.y = clamp(state.rover.y, 0, WORLD_H);
  // Direction tracking (flip): straight when going left (facing = -1), reversed when going right (facing = 1)
  if (vx < -0.001) state.rover.facing = -1;
  else if (vx > 0.001) state.rover.facing = 1;
  // Don't use rotation
  state.rover.angle = 0;

  // Slight bounce (bob) for space walk feeling
  // Write instant speeds to state and control movement accordingly
  state.rover.vx = vx; state.rover.vy = vy;
  const isMoving = Math.abs(state.rover.vx) > 0.001 || Math.abs(state.rover.vy) > 0.001;
  const bobSpeed = isMoving ? 6 : 2;
  const bobAmp = isMoving ? 4 : 1.5;
  state.rover.bobT += bobSpeed * dt;
  state.rover.bobY = Math.sin(state.rover.bobT) * bobAmp;

  // Camera follow (smooth)
  const targetCamX = clamp(state.rover.x - CANVAS_W/2, 0, WORLD_W - CANVAS_W);
  const targetCamY = clamp(state.rover.y - CANVAS_H/2, 0, WORLD_H - CANVAS_H);
  state.camera.x += (targetCamX - state.camera.x) * 10 * dt;
  state.camera.y += (targetCamY - state.camera.y) * 10 * dt;

  // Tarama
  if (scan) tryScan();

  // HUD
  els.score.textContent = String(state.score);
  els.scanned.textContent = String(state.scannedCount);
  els.quizCorrectVal.textContent = String(state.quizCorrect);
  els.quizWrongVal.textContent = String(state.quizWrong);
}

function endGame() {
  state.paused = true;
  els.gameoverText.textContent = `Collected data: ${state.scannedCount}/${state.targetCount} | Score: ${state.score}`;
  els.gameover.classList.remove("hidden");
  if (els.playerNameInput) {
    els.playerNameInput.value = localStorage.getItem("last_player_name") || "";
  }
}

function tryScan() {
  // Is there an unscanned point nearby?
  const cx = state.rover.x;
  const cy = state.rover.y;
  let nearest = null;
  let nearestDist = Infinity;
  for (const s of state.spots) {
    if (s.scanned) continue;
    const dx = s.x - cx; const dy = s.y - cy;
    const d = Math.hypot(dx, dy);
    if (d < nearestDist) { nearest = s; nearestDist = d; }
  }
  if (nearest && nearestDist <= SCAN_RADIUS) {
    // Scan
    nearest.scanned = true;
    state.scannedCount += 1;
    state.score += Math.max(10, Math.floor(200 - nearestDist));
    logMission(`Photo scanned: ${nearest.data?.camera?.full_name ?? "Unknown"} (${nearest.data?.earth_date ?? "?"})`);
    openPhotoModal(nearest.data);
    // Educational information display
    showRandomFactToast();
    // Mini-quiz every 5 scans
    state._quizCount = (state._quizCount || 0) + 1;
    if (state._quizCount % 5 === 0) {
      setTimeout(() => openQuiz(), 300);
    }
    // Small wait, we wait until the key is released so it doesn't repeat in the same frame
    state.keys.delete("e"); state.keys.delete("E");
    if (state.scannedCount === state.targetCount) {
      showToast("Congratulations! All data points scanned.");
      endGame();
    }
  }
}

// ------------------------ Rendering ------------------------
function render() {
  const ctx = state.ctx;
  ctx.save();
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

  // World -> camera offset
  ctx.translate(-Math.floor(state.camera.x), -Math.floor(state.camera.y));

  // Ground
  if (state.worldLayers.terrainPattern) {
    ctx.fillStyle = state.worldLayers.terrainPattern;
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  } else {
    ctx.fillStyle = "#3a1e10";
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  }

  // Spots (markers)
  for (const s of state.spots) {
    const alpha = s.scanned ? 0.2 : 0.9;
    ctx.globalAlpha = alpha;
    if (state.images.marker) {
      ctx.drawImage(state.images.marker, s.x - 16, s.y - 16, 32, 32);
    } else {
      ctx.fillStyle = "#ff6b35";
      ctx.beginPath(); ctx.arc(s.x, s.y, 8, 0, Math.PI*2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Rover
  ctx.save();
  // apply slight bounce offset
  ctx.translate(state.rover.x, state.rover.y + state.rover.bobY);
  // straight when going left (facing=-1), reversed when going right (facing=1)
  const flipX = state.rover.facing;
  if (flipX === -1) ctx.scale(-1, 1);
  if (state.images.rover) {
    // always draw from -32, -32 to keep it centered; scale only mirrors
    ctx.drawImage(state.images.rover, -32, -32, 64, 64);
  } else {
    ctx.fillStyle = "#dfe8f5"; ctx.fillRect(-24, -16, 48, 32);
  }
  ctx.restore();

  // Scan radius
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = "#00d1ff";
  ctx.beginPath(); ctx.arc(state.rover.x, state.rover.y, SCAN_RADIUS, 0, Math.PI*2); ctx.fill();
  ctx.globalAlpha = 1;

  // Border (world boundary)
  ctx.strokeStyle = "#2a3a52";
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, WORLD_W-4, WORLD_H-4);

  ctx.restore();
}

// ------------------------ UI Helpers ------------------------
function logMission(text) {
  const div = document.createElement("div");
  const ts = new Date().toLocaleTimeString();
  div.textContent = `[${ts}] ${text}`;
  els.missionLog.prepend(div);
  while (els.missionLog.children.length > 8) {
    els.missionLog.lastChild?.remove();
  }
}

function showToast(text, ms = 2000) {
  els.toast.textContent = text;
  els.toast.classList.remove("hidden");
  setTimeout(() => els.toast.classList.add("hidden"), ms);
}

function openPhotoModal(photo) {
  els.photoImg.src = photo?.img_src ?? "";
  const cam = photo?.camera?.full_name ?? photo?.camera?.name ?? "Unknown";
  const rover = photo?.rover?.name ?? "Curiosity";
  const date = photo?.earth_date ?? "?";
  els.photoMeta.innerHTML = `
    <strong>Camera:</strong> ${cam} &nbsp; | &nbsp;
    <strong>Rover:</strong> ${rover} &nbsp; | &nbsp;
    <strong>Date:</strong> ${date}
  `;
  els.photoModal.classList.remove("hidden");
}

function closePhotoModal() {
  els.photoModal.classList.add("hidden");
}

// ------------------------ Education Panel & Content ------------------------
const EDU_FACTS = {
  mars: [
    "Mars' atmosphere consists mostly of carbon dioxide (95%).",
    "A day on Mars (sol) is approximately 24 hours and 39 minutes.",
    "Mars has two small moons: Phobos and Deimos.",
    "Mars surface appears red due to iron oxide.",
    "The highest volcano on Mars is Olympus Mons (about 3 times higher than Everest)."
  ],
  rover: [
    "Curiosity landed on Mars in 2012, Perseverance in 2021.",
    "Rovers collect samples, take images, and analyze with spectrometers.",
    "Perseverance worked together with the Ingenuity helicopter.",
    "Rover wheels are made of special alloys developed for terrain conditions.",
    "Rovers can enter sleep mode at night to conserve energy."
  ],
  cameras: [
    "MAST (Mastcam): Provides color panorama and stereoscopic images.",
    "NAVCAM: Produces wide-angle images for navigation.",
    "RHAZ/FHAZ: Front/rear hazard cameras; detects obstacles.",
    "MAHLI: Used for close-up macro images.",
    "CHEMCAM/SuperCam: Vaporizes rock targets with laser for spectral analysis."
  ]
};

const CAMERA_EXPLAINS = {
  FHAZ: "Front Hazard Avoidance Camera: Front hazard cameras, detects obstacles.",
  RHAZ: "Rear Hazard Avoidance Camera: Rear hazard cameras.",
  MAST: "Mastcam: Color panorama and stereo images.",
  NAVCAM: "Navigation camera: Wide-angle, path planning.",
  MAHLI: "Camera on the arm for macro imaging.",
  MARDI: "Surface imaging camera during landing.",
  CHEMCAM: "Composition analysis with laser spectroscopy.",
  PANCAM: "Panoramic camera (Spirit/Opportunity)."
};

function setupEduPanel() {
  els.eduToggle.addEventListener("click", () => {
    els.eduPanel.classList.toggle("hidden");
  });
  const tabBar = els.eduPanel?.querySelector?.(".edu-tabs");
  els.eduTabs = tabBar ? Array.from(tabBar.querySelectorAll("button")) : [];
  els.eduTabs.forEach(btn => {
    btn.addEventListener("click", () => activateEduTab(btn.dataset.tab));
  });
}

function activateEduTab(tab) {
  els.eduTabs.forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
  const sections = els.eduPanel.querySelectorAll('[data-content]');
  sections.forEach(sec => sec.classList.toggle("active", sec.getAttribute("data-content") === tab));
}

function populateEduContent() {
  // Mars
  els.eduMarsList.innerHTML = "";
  EDU_FACTS.mars.forEach(t => {
    const li = document.createElement("li"); li.textContent = t; els.eduMarsList.appendChild(li);
  });
  // Rover
  els.eduRoverList.innerHTML = "";
  EDU_FACTS.rover.forEach(t => {
    const li = document.createElement("li"); li.textContent = t; els.eduRoverList.appendChild(li);
  });
  // Kameralar
  els.eduCamList.innerHTML = "";
  EDU_FACTS.cameras.forEach(t => {
    const li = document.createElement("li"); li.textContent = t; els.eduCamList.appendChild(li);
  });
}

function showRandomFactToast() {
  const pools = [...EDU_FACTS.mars, ...EDU_FACTS.rover, ...EDU_FACTS.cameras];
  const fact = pools[Math.floor(Math.random() * pools.length)];
  showCenteredToast(fact, 3000);
}

function showCenteredToast(text, ms = 2500) {
  els.toast.textContent = text;
  els.toast.classList.remove("hidden");
  els.toast.classList.add("centered");
  setTimeout(() => {
    els.toast.classList.add("hidden");
    els.toast.classList.remove("centered");
  }, ms);
}

// ------------------------ Photo Education Text ------------------------
function cameraExplainFor(photo) {
  const name = photo?.camera?.name || "";
  const full = photo?.camera?.full_name || name;
  const key = name.toUpperCase();
  const extra = CAMERA_EXPLAINS[key];
  return extra ? `${full}: ${extra}` : `${full}`;
}

// Expand modal content
const _openPhotoModal = openPhotoModal;
openPhotoModal = function(photo) {
  _openPhotoModal(photo);
  els.photoEdu.textContent = cameraExplainFor(photo);
};

// ------------------------ Mini Quiz ------------------------
const QUIZ = [
  {
    q: "What gas does Mars' atmosphere mostly consist of?",
    a: ["Oxygen", "Carbon dioxide", "Nitrogen"],
    i: 1
  },
  {
    q: "How long is a day on Mars (sol) approximately?",
    a: ["12 hours", "24 hours 39 minutes", "48 hours"],
    i: 1
  },
  {
    q: "What are the names of Mars' two small moons?",
    a: ["Europa and Ganymede", "Phobos and Deimos", "Titan and Enceladus"],
    i: 1
  },
  {
    q: "What causes Mars to appear red?",
    a: ["Volcanic lava", "Iron oxide", "Glaciers"],
    i: 1
  },
  {
    q: "What is the highest volcano on Mars?",
    a: ["Olympus Mons", "Erebus", "Mauna Loa"],
    i: 0
  },
  {
    q: "In which year did Curiosity land on Mars?",
    a: ["2004", "2012", "2021"],
    i: 1
  },
  {
    q: "What is the name of the helicopter sent to Mars with Perseverance?",
    a: ["Dragonfly", "Ingenuity", "Phoenix"],
    i: 1
  },
  {
    q: "Why are rover wheels made of special alloy?",
    a: ["For aesthetics", "To be durable on terrain", "To move faster"],
    i: 1
  },
  {
    q: "Why do rovers enter sleep mode at night?",
    a: ["To conserve energy", "To charge faster", "To self-repair"],
    i: 0
  },
  {
    q: "What is the purpose of MAST (Mastcam) cameras?",
    a: ["Geological drilling", "Color panorama and stereo imaging", "Energy production"],
    i: 1
  },
  {
    q: "What are NAVCAM cameras used for?",
    a: ["Wide-angle images for navigation", "Close-up macro photos", "Panoramic color images"],
    i: 0
  },
  {
    q: "What is the function of RHAZ cameras?",
    a: ["They are rear hazard cameras", "They take panoramas", "They analyze rocks"],
    i: 0
  },
  {
    q: "What do FHAZ cameras do?",
    a: ["Front hazard cameras, detect obstacles", "Perform geological analysis", "Generate energy"],
    i: 0
  },
  {
    q: "What is the feature of MAHLI cameras?",
    a: ["They do macro imaging", "They provide navigation", "They produce panoramic images"],
    i: 0
  },
  {
    q: "What is the main purpose of CHEMCAM/SuperCam?",
    a: ["Analyzing rock composition with laser", "Determining rover direction", "Storing samples"],
    i: 0
  }
];

function openQuiz() {
  state.paused = true;
  els.pause.classList.add("hidden");
  const item = QUIZ[Math.floor(Math.random()*QUIZ.length)];
  els.quizQuestion.textContent = item.q;
  els.quizOptions.innerHTML = "";
  item.a.forEach((opt, idx) => {
    const b = document.createElement("button");
    b.textContent = opt;
    b.addEventListener("click", () => {
      const correct = idx === item.i;
      b.classList.add(correct ? "correct" : "wrong");
      // Score bonus/penalty
      if (correct) {
        state.score += 50;
        state.quizCorrect += 1;
        triggerCanvasAnim(true);
        triggerFlash(true);
        showToast("Correct! +50 score", 1600);
      } else {
        state.quizWrong += 1;
        triggerCanvasAnim(false);
        triggerFlash(false);
        showToast("Wrong answer. You can find the correct answer in the education panel.", 2200);
      }
      setTimeout(() => closeQuiz(), 900);
    });
    els.quizOptions.appendChild(b);
  });
  els.quizOverlay.classList.remove("hidden");
}

function closeQuiz() {
  els.quizOverlay.classList.add("hidden");
  state.paused = false;
}

function triggerCanvasAnim(isCorrect) {
  const c = state.canvas;
  const cls = isCorrect ? "pulse-correct" : "shake-wrong";
  c.classList.remove("pulse-correct", "shake-wrong");
  // reflow to restart animation
  void c.offsetWidth;
  c.classList.add(cls);
  setTimeout(() => c.classList.remove(cls), isCorrect ? 650 : 450);
}

function triggerFlash(isCorrect) {
  const f = els.feedbackFlash;
  f.classList.remove("hidden", "correct", "wrong");
  // reflow
  void f.offsetWidth;
  f.classList.add(isCorrect ? "correct" : "wrong");
  setTimeout(() => {
    f.classList.add("hidden");
    f.classList.remove("correct", "wrong");
  }, 350);
}

// ------------------------ Tutorial Overlay ------------------------
function setupTutorial() {
  els.startMissionBtn = document.getElementById("start-mission");
  els.startMissionBtn.addEventListener("click", () => {
    els.tutorialOverlay.classList.add("hidden");
    state.paused = false;
  });

  const tabBar = els.tutorialOverlay.querySelector(".tut-tabs");
  els.tutTabs = Array.from(tabBar.querySelectorAll("button"));
  els.tutTabs.forEach(btn => btn.addEventListener("click", () => activateTutTab(btn.dataset.tab)));

  // Astronaut speech flow (single sequence: Mars, Rover, Cameras, Purpose&Gameplay)
  const SPEECH_FLOW = [
    // Mars 
    "Mars' atmosphere consists mostly of carbon dioxide (95%). \n A day on Mars (sol) is approximately 24 hours and 39 minutes. Mars has two small moons: Phobos and Deimos. Mars surface appears red due to iron oxide. The highest volcano on Mars is Olympus Mons (about 3 times higher than Everest).",
    // Rover 
    "Curiosity landed on Mars in 2012, Perseverance in 2021. Rovers collect samples, take images, and analyze with spectrometers. Perseverance worked together with the Ingenuity helicopter. Rover wheels are made of special alloys developed for terrain conditions. Rovers can enter sleep mode at night to conserve energy.",
    // Cameras
    "MAST (Mastcam): Provides color panorama and stereoscopic images. NAVCAM: Produces wide-angle images for navigation. RHAZ/FHAZ: Front/rear hazard cameras; detects obstacles. MAHLI: Used for close-up macro images. CHEMCAM/SuperCam: Vaporizes rock targets with laser for spectral analysis.",
    // Purpose and gameplay
    "Objective: Scan photo points with E to collect data and achieve a high score.",
    "Gameplay: Move with WASD/Arrow keys, scan with E, pause with Esc.",
    "When you're ready, let's start with 'Start Mission'!"
  ];

  state.tutorialSpeechIdx = 0;
  if (els.speechText) els.speechText.textContent = "Hello! I'm your mission astronaut. I'll give you brief information about Mars, rover, and cameras.";
  if (els.speechNext) {
    els.speechNext.disabled = false;
    els.speechNext.textContent = "Next →";
    els.speechNext.addEventListener("click", () => {
      // Speech progression
      if (state.tutorialSpeechIdx < SPEECH_FLOW.length) {
        els.speechText.textContent = SPEECH_FLOW[state.tutorialSpeechIdx];
        state.tutorialSpeechIdx += 1;
        // If last message is reached, prepare button for mission start
        if (state.tutorialSpeechIdx >= SPEECH_FLOW.length) {
          els.speechNext.textContent = "Start Mission";
        }
      } else {
        // Speech complete: start the game
        els.tutorialOverlay.classList.add("hidden");
        state.paused = false;
      }
    });
  }
}

function activateTutTab(tab) {
  els.tutTabs.forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
  const sections = els.tutorialOverlay.querySelectorAll('[data-content]');
  sections.forEach(sec => sec.classList.toggle("active", sec.getAttribute("data-content") === tab));
}

function populateTutorialContent() {
  els.tutMarsList.innerHTML = "";
  EDU_FACTS.mars.forEach(t => { const li = document.createElement("li"); li.textContent = t; els.tutMarsList.appendChild(li); });
  els.tutRoverList.innerHTML = "";
  EDU_FACTS.rover.forEach(t => { const li = document.createElement("li"); li.textContent = t; els.tutRoverList.appendChild(li); });
  els.tutCamList.innerHTML = "";
  EDU_FACTS.cameras.forEach(t => { const li = document.createElement("li"); li.textContent = t; els.tutCamList.appendChild(li); });
}

// ------------------------ Fullscreen ------------------------
function toggleFullscreen() {
  const root = document.documentElement;
  const exit = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
  const req = root.requestFullscreen || root.webkitRequestFullscreen || root.msRequestFullscreen;
  if (!document.fullscreenElement && req) {
    req.call(root);
  } else if (exit) {
    exit.call(document);
  }
}

function onFullscreenChange() {
  if (document.fullscreenElement) {
    els.fsBtn.textContent = "⤢"; // exit-like icon
    els.fsBtn.title = "Exit Fullscreen";
  } else {
    els.fsBtn.textContent = "⛶";
    els.fsBtn.title = "Fullscreen";
  }
}


