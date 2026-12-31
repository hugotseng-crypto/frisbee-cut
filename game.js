const canvas = document.getElementById("c");
const ctx = canvas.getContext("2d");
const BEST_KEY = "cut.best.v2";

const THROW = {
  flat: { label: "平傳", peak: 0.055, hang: 0.72, curve: 0 },
  io: { label: "外側彎", peak: 0.07, hang: 0.86, curve: 0.11 },
  hammer: { label: "錘子", peak: 0.2, hang: 1.05, curve: 0.02 },
};

const state = {
  mode: "menu",
  score: 0,
  combo: 0,
  turns: 0,
  stall: 0,
  stallAcc: 0,
  throwType: "flat",
  cut: "under",
  force: 1,
  best: 0,
  banner: "",
  bannerT: 0,
  shake: 0,
  flash: 0,
  lock: 0,
  after: "",
  lastReason: "",
};

let W = 0;
let H = 0;
let field = { x: 0, y: 0, w: 1, h: 1 };
let handler;
let cutters = [];
let defender;
let disc;
let particles = [];
let drag = null;
let last = performance.now();

function bestScore() {
  return Number(localStorage.getItem(BEST_KEY) || 0);
}

function saveBest() {
  if (state.score > bestScore()) localStorage.setItem(BEST_KEY, String(state.score));
  state.best = bestScore();
  document.getElementById("best").textContent = state.best;
}

function hud() {
  document.getElementById("score").textContent = state.score;
  document.getElementById("combo").textContent = state.combo;
  document.getElementById("turns").textContent = state.turns;
  const stall = document.getElementById("stall");
  stall.textContent = String(Math.floor(state.stall));
  stall.className = state.stall >= 8 ? "hot" : state.stall >= 6 ? "warn" : "";
}

function showBanner(text, seconds = 0.9) {
  state.banner = text;
  state.bannerT = seconds;
  const el = document.getElementById("banner");
  el.hidden = false;
  el.textContent = text;
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function resize() {
  const stage = document.getElementById("stage");
  const rect = stage.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = Math.max(1, rect.width);
  H = Math.max(1, rect.height);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const pad = 8;
  field = { x: pad, y: pad, w: W - pad * 2, h: H - pad * 2 };
}

function px(nx, ny) {
  return {
    x: field.x + nx * field.w,
    y: field.y + (1 - ny) * field.h,
  };
}

function inAttackEndzone(ny) {
  return ny >= 0.84;
}

function makePlayer(nx, ny, role, label) {
  return { nx, ny, vx: 0, vy: 0, role, label, r: role === "handler" ? 16 : 15 };
}

function resetFormation(keepScore) {
  state.force = Math.random() < 0.5 ? -1 : 1;
  handler = makePlayer(0.5, 0.2, "handler", "盤");
  cutters = [
    makePlayer(0.68, 0.4, "under", "邊"),
    makePlayer(0.34, 0.48, "deep", "深"),
  ];
  defender = makePlayer(0.5 + state.force * 0.06, 0.28, "mark", "D");
  disc = {
    flying: false,
    nx: handler.nx,
    ny: handler.ny,
    z: 0.02,
    t: 0,
    dur: 1,
    fromNx: handler.nx,
    fromNy: handler.ny,
    toNx: handler.nx,
    toNy: handler.ny,
    curve: 0,
    peak: 0.05,
    spin: 0,
  };
  particles = [];
  drag = null;
  state.stall = 0;
  state.stallAcc = 0;
  state.lock = 0;
  state.after = "";
  if (!keepScore) {
    state.score = 0;
    state.combo = 0;
    state.turns = 0;
  }
  hud();
}

function calledCutter() {
  return cutters.find((c) => c.role === state.cut) || cutters[0];
}

function setThrow(type) {
  state.throwType = type;
  document.querySelectorAll("[data-throw]").forEach((btn) => {
    btn.classList.toggle("on", btn.dataset.throw === type);
  });
}

function setCut(cut, announce = true) {
  state.cut = cut;
  document.querySelectorAll("[data-cut]").forEach((btn) => {
    btn.classList.toggle("on", btn.dataset.cut === cut);
  });
  if (announce && calledCutter()) showBanner(cut === "deep" ? "切深" : "切邊", 0.55);
}

document.querySelectorAll("[data-throw]").forEach((btn) => {
  btn.addEventListener("click", () => setThrow(btn.dataset.throw));
});
document.querySelectorAll("[data-cut]").forEach((btn) => {
  btn.addEventListener("click", () => setCut(btn.dataset.cut));
});

function pointerOnCanvas(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

function nearestCutter(p) {
  let best = null;
  let bestD = 28;
  for (const c of cutters) {
    const q = px(c.nx, c.ny);
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

canvas.addEventListener("pointerdown", (e) => {
  if (state.mode !== "play" || state.lock > 0 || disc.flying) return;
  const p = pointerOnCanvas(e);
  const tapped = nearestCutter(p);
  if (tapped) {
    setCut(tapped.role);
    return;
  }
  canvas.setPointerCapture(e.pointerId);
  const from = px(handler.nx, handler.ny);
  drag = { x0: from.x, y0: from.y, x1: p.x, y1: p.y };
});

canvas.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const p = pointerOnCanvas(e);
  drag.x1 = p.x;
  drag.y1 = p.y;
});

function releaseThrow() {
  if (!drag || state.mode !== "play" || disc.flying) {
    drag = null;
    return;
  }
  const dx = drag.x1 - drag.x0;
  const dy = drag.y1 - drag.y0;
  const len = Math.hypot(dx, dy);
  drag = null;
  if (len < 24) return;
  launch(dx, dy, len);
}

canvas.addEventListener("pointerup", releaseThrow);
canvas.addEventListener("pointercancel", () => {
  drag = null;
});

function launch(dx, dy, len) {
  const power = clamp(len / (H * 0.42), 0.16, 1);
  const dirNx = dx / len;
  const dirNy = -dy / len;
  const range = 0.18 + power * 0.78;
  const spec = THROW[state.throwType];
  disc.flying = true;
  disc.t = 0;
  disc.dur = spec.hang * (0.78 + power * 0.4);
  disc.fromNx = handler.nx;
  disc.fromNy = handler.ny + 0.02;
  disc.toNx = handler.nx + dirNx * range;
  disc.toNy = handler.ny + dirNy * range;
  const outside = disc.toNx >= handler.nx ? 1 : -1;
  disc.curve = -outside * spec.curve;
  disc.peak = spec.peak * (0.75 + power * 0.45);
  disc.nx = disc.fromNx;
  disc.ny = disc.fromNy;
  disc.z = 0.03;
  state.stall = 0;
  state.stallAcc = 0;
  hud();
}

function discAt(t) {
  const u = clamp(t, 0, 1);
  const ease = u * u * (3 - 2 * u);
  const nx = disc.fromNx + (disc.toNx - disc.fromNx) * ease;
  const ny = disc.fromNy + (disc.toNy - disc.fromNy) * ease;
  const dirNx = disc.toNx - disc.fromNx;
  const dirNy = disc.toNy - disc.fromNy;
  const mag = Math.hypot(dirNx, dirNy) || 1;
  const pxn = -dirNy / mag;
  const pyn = dirNx / mag;
  const bulge = Math.sin(Math.PI * u) * disc.curve;
  return {
    nx: nx + pxn * bulge,
    ny: ny + pyn * bulge,
    z: 0.025 + Math.sin(Math.PI * u) * disc.peak,
  };
}

function seek(ent, tx, ty, speed, dt) {
  const dx = tx - ent.nx;
  const dy = ty - ent.ny;
  const d = Math.hypot(dx, dy) || 1;
  const step = Math.min(d, speed * dt);
  ent.nx += (dx / d) * step;
  ent.ny += (dy / d) * step;
}

function routeTarget(cutter) {
  const open = state.force;
  if (cutter.role === "deep") {
    return { nx: clamp(0.5 - open * 0.16, 0.16, 0.84), ny: 0.9 };
  }
  return { nx: clamp(0.5 + open * 0.28, 0.16, 0.84), ny: 0.4 };
}

function clearTarget(cutter) {
  if (cutter.role === "deep") return { nx: 0.22, ny: 0.62 };
  return { nx: 0.78, ny: 0.34 };
}

function updatePlayers(dt) {
  const called = calledCutter();
  const route = routeTarget(called);
  for (const cutter of cutters) {
    let target;
    if (cutter === called) {
      target = route;
      if (disc.flying && disc.t > 0.4) {
        const look = discAt(Math.min(1, disc.t + 0.08));
        const land = discAt(1);
        const near = Math.hypot(look.nx - route.nx, look.ny - route.ny) < 0.26;
        const defended = Math.hypot(land.nx - defender.nx, land.ny - defender.ny) + 0.03
          < Math.hypot(land.nx - route.nx, land.ny - route.ny);
        if (near && !defended) target = look;
      }
    } else {
      target = clearTarget(cutter);
    }
    const speed = disc.flying && cutter === called ? 0.58 : 0.46;
    seek(cutter, target.nx, target.ny, speed, dt);
    cutter.nx = clamp(cutter.nx, 0.06, 0.94);
    cutter.ny = clamp(cutter.ny, 0.08, 0.96);
    if (cutter === called && cutter.role === "deep" && route.ny >= 0.86 && cutter.ny > 0.8) {
      cutter.ny = Math.max(cutter.ny, 0.86);
    }
  }

  let mark = {
    nx: called.nx - state.force * 0.09,
    ny: Math.min(0.94, called.ny + 0.07),
  };
  if (disc.flying && disc.t > 0.5) {
    const look = discAt(1);
    mark = { nx: look.nx, ny: look.ny };
  }
  const defSpeed = (called.role === "deep" ? 0.46 : 0.36) + Math.min(0.16, state.score * 0.02);
  seek(defender, mark.nx, mark.ny, defSpeed, dt);
  defender.nx = clamp(defender.nx, 0.05, 0.95);
  defender.ny = clamp(defender.ny, 0.06, 0.97);
}

function burst(nx, ny, color, n = 12) {
  const p = px(nx, ny);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = 40 + Math.random() * 150;
    particles.push({
      x: p.x,
      y: p.y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      life: 1,
      color,
    });
  }
}

function catchRadius() {
  return state.throwType === "hammer" ? 0.062 : 0.048;
}

function resolveCatch(cutter) {
  disc.flying = false;
  disc.nx = cutter.nx;
  disc.ny = cutter.ny;
  disc.z = 0.02;
  state.lock = 0.7;
  if (cutter.ny >= 0.82 || inAttackEndzone(disc.ny)) {
    state.combo += 1;
    state.score += 1;
    state.flash = 1;
    state.shake = 8;
    state.after = "reset";
    saveBest();
    hud();
    burst(cutter.nx, cutter.ny, "#ffd60a", 18);
    showBanner(state.combo > 1 ? `得分  連續 ${state.combo}` : "得分", 0.9);
    return;
  }
  state.combo += 1;
  state.after = "continue";
  hud();
  burst(cutter.nx, cutter.ny, "#3ddc73", 10);
  showBanner("接住", 0.55);
  handler = makePlayer(cutter.nx, cutter.ny, "handler", "盤");
  const underNy = clamp(handler.ny + 0.18, 0.28, 0.58);
  const deepNy = clamp(handler.ny + 0.42, 0.62, 0.9);
  cutters = [
    makePlayer(clamp(handler.nx + state.force * 0.24, 0.16, 0.84), underNy, "under", "邊"),
    makePlayer(clamp(handler.nx - state.force * 0.16, 0.16, 0.84), deepNy, "deep", "深"),
  ];
  defender = makePlayer(cutters[0].nx - state.force * 0.08, cutters[0].ny + 0.06, "mark", "D");
  setCut("under", false);
  state.stall = 0;
  state.stallAcc = 0;
}

function turnover(reason) {
  if (state.mode !== "play" || state.lock > 0) return;
  disc.flying = false;
  state.turns += 1;
  state.combo = 0;
  state.shake = 7;
  state.lock = 0.85;
  state.after = state.turns >= 3 ? "over" : "reset";
  hud();
  burst(disc.nx, disc.ny, "#ff5a4e", 14);
  state.lastReason = reason;
  showBanner(reason, 0.9);
  if (state.turns >= 3) state.mode = "ending";
}

function finishLock() {
  if (state.after === "over" || state.mode === "ending") {
    state.mode = "over";
    state.after = "";
    document.getElementById("overlay").classList.remove("hide");
    document.querySelector("#overlay h1").textContent = "比賽結束";
    document.getElementById("rules").textContent = `最後掉盤：${state.lastReason || "掉盤"} · 得分 ${state.score} · 最佳 ${bestScore()}`;
    document.getElementById("startBtn").textContent = "再來一局";
    return;
  }
  if (state.after === "reset") {
    const scored = state.banner.startsWith("得分");
    resetFormation(true);
    if (scored) showBanner("重新開盤", 0.6);
    return;
  }
  state.after = "";
}

function updateDisc(dt) {
  if (!disc.flying) {
    disc.nx = handler.nx;
    disc.ny = handler.ny + 0.015;
    disc.z = 0.02;
    return;
  }
  disc.t += dt / disc.dur;
  const now = discAt(disc.t);
  disc.nx = now.nx;
  disc.ny = now.ny;
  disc.z = now.z;
  disc.spin += dt * 14;

  const out = disc.nx < -0.01 || disc.nx > 1.01 || disc.ny < -0.01 || disc.ny > 1.01;
  if (out) {
    turnover("出界");
    return;
  }

  const arriving = disc.t >= 0.94;
  const catchable = arriving && disc.z < (state.throwType === "hammer" ? 0.1 : 0.08);
  if (catchable) {
    const called = calledCutter();
    const cutD = Math.hypot(called.nx - disc.nx, called.ny - disc.ny);
    const defD = Math.hypot(defender.nx - disc.nx, defender.ny - disc.ny);
    const aimedAtCutter = Math.hypot(called.nx - disc.toNx, called.ny - disc.toNy) < 0.12;
    if (aimedAtCutter && cutD < catchRadius() + 0.02) {
      resolveCatch(called);
      return;
    }
    if (defD < 0.06 && defD < cutD) {
      turnover("被斷");
      return;
    }
    if (cutD < catchRadius()) {
      resolveCatch(called);
      return;
    }
  }

  if (disc.t >= 1) turnover("落地");
}

function tick(dt) {
  if (state.bannerT > 0) {
    state.bannerT -= dt;
    if (state.bannerT <= 0) document.getElementById("banner").hidden = true;
  }
  particles.forEach((p) => {
    p.life -= dt * 1.7;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  });
  particles = particles.filter((p) => p.life > 0);
  state.shake *= 0.86;
  state.flash *= 0.9;

  if (state.mode !== "play" && state.mode !== "ending") return;

  if (state.lock > 0) {
    state.lock -= dt;
    if (state.lock <= 0) finishLock();
    return;
  }

  if (state.mode !== "play") return;

  if (!disc.flying) {
    state.stallAcc += dt;
    if (state.stallAcc >= 1) {
      state.stall += 1;
      state.stallAcc = 0;
      hud();
    }
    if (state.stall >= 10) {
      turnover("Stall");
      return;
    }
  }

  updatePlayers(dt);
  updateDisc(dt);
}

function drawField() {
  ctx.fillStyle = "#146b34";
  ctx.fillRect(field.x, field.y, field.w, field.h);

  const stripes = 8;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.05)";
    ctx.fillRect(field.x, field.y + (field.h / stripes) * i, field.w, field.h / stripes);
  }

  const ez = field.h * 0.16;
  ctx.fillStyle = "rgba(8, 48, 24, 0.55)";
  ctx.fillRect(field.x, field.y, field.w, ez);
  ctx.fillRect(field.x, field.y + field.h - ez, field.w, ez);

  ctx.strokeStyle = "rgba(255,255,255,0.88)";
  ctx.lineWidth = 2;
  ctx.strokeRect(field.x, field.y, field.w, field.h);
  ctx.beginPath();
  ctx.moveTo(field.x, field.y + ez);
  ctx.lineTo(field.x + field.w, field.y + ez);
  ctx.moveTo(field.x, field.y + field.h - ez);
  ctx.lineTo(field.x + field.w, field.y + field.h - ez);
  ctx.stroke();

  ctx.fillStyle = "rgba(255,255,255,0.7)";
  ctx.font = "800 11px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("達陣區", field.x + field.w / 2, field.y + 16);
  if (field.h > 320) {
    ctx.fillText(state.force > 0 ? "開放側 右" : "開放側 左", field.x + field.w / 2, field.y + field.h - 10);
  }

  if (state.flash > 0.03) {
    ctx.fillStyle = `rgba(255, 214, 10, ${state.flash * 0.28})`;
    ctx.fillRect(field.x, field.y, field.w, ez);
  }
}

function drawPlayer(ent, fill) {
  const p = px(ent.nx, ent.ny);
  ctx.beginPath();
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.ellipse(p.x, p.y + 8, ent.r * 0.85, 5, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.fillStyle = fill;
  ctx.arc(p.x, p.y, ent.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#fff";
  ctx.stroke();

  ctx.fillStyle = "#06210d";
  ctx.font = "800 11px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(ent.label, p.x, p.y + 0.5);
  ctx.textBaseline = "alphabetic";
}

function drawDisc() {
  const p = px(disc.nx, disc.ny);
  const lift = disc.z * field.h * 0.55;
  ctx.beginPath();
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.ellipse(p.x + 3, p.y + 8, 8 + disc.z * 18, 3.5, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.translate(p.x, p.y - lift);
  ctx.rotate(disc.spin * 0.15);
  ctx.beginPath();
  ctx.fillStyle = "#f7f4ea";
  ctx.ellipse(0, 0, 10, 5.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#d7c27a";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

function drawAim() {
  if (!drag) return;
  const spec = THROW[state.throwType];
  const dx = drag.x1 - drag.x0;
  const dy = drag.y1 - drag.y0;
  const len = Math.hypot(dx, dy) || 1;
  const power = clamp(len / (H * 0.42), 0.16, 1);
  const range = 0.18 + power * 0.78;
  const toNx = handler.nx + (dx / len) * range;
  const toNy = handler.ny + (-dy / len) * range;
  const curve = -spec.curve * (toNx >= handler.nx ? 1 : -1);

  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  for (let i = 0; i <= 16; i++) {
    const u = i / 16;
    const ease = u * u * (3 - 2 * u);
    let nx = handler.nx + (toNx - handler.nx) * ease;
    let ny = handler.ny + (toNy - handler.ny) * ease;
    const dirNx = toNx - handler.nx;
    const dirNy = toNy - handler.ny;
    const mag = Math.hypot(dirNx, dirNy) || 1;
    const bulge = Math.sin(Math.PI * u) * curve;
    nx += (-dirNy / mag) * bulge;
    ny += (dirNx / mag) * bulge;
    const p = px(nx, ny);
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  const land = px(toNx, toNy);
  ctx.beginPath();
  ctx.strokeStyle = power > 0.92 ? "#ffd60a" : "#fff";
  ctx.arc(land.x, land.y, 10, 0, Math.PI * 2);
  ctx.stroke();
}

function drawStallRing() {
  if (!handler || disc.flying || state.mode !== "play") return;
  const p = px(handler.nx, handler.ny);
  const t = clamp(state.stall / 10, 0, 1);
  ctx.beginPath();
  ctx.strokeStyle = "rgba(255,255,255,0.2)";
  ctx.lineWidth = 3;
  ctx.arc(p.x, p.y, 24, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.strokeStyle = t > 0.8 ? "#ff5a4e" : t > 0.6 ? "#ffd60a" : "#3ddc73";
  ctx.arc(p.x, p.y, 24, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * t);
  ctx.stroke();
}

function render() {
  ctx.fillStyle = "#07140e";
  ctx.fillRect(0, 0, W, H);
  if (!handler) return;

  ctx.save();
  if (state.shake > 0.4) {
    ctx.translate((Math.random() - 0.5) * state.shake, (Math.random() - 0.5) * state.shake);
  }
  drawField();
  drawStallRing();
  drawPlayer(defender, "#3b82f6");
  for (const cutter of cutters) {
    const active = cutter.role === state.cut;
    drawPlayer(cutter, active ? "#f0b429" : "#5ee0c5");
  }
  drawPlayer(handler, "#ff8a3d");
  drawAim();
  drawDisc();
  particles.forEach((p) => {
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  });
  ctx.restore();
}

function loop(now) {
  const dt = Math.min(0.033, (now - last) / 1000);
  last = now;
  tick(dt);
  render();
  requestAnimationFrame(loop);
}

function startGame() {
  document.getElementById("overlay").classList.add("hide");
  document.querySelector("#overlay h1").textContent = "切傳 CUT";
  document.getElementById("rules").textContent =
    "叫 Under 或 Deep，拖曳決定方向和力道。把盤傳到選手身前的開放側。達陣區接住得分。出界、落地、被斷或 Stall 到 10 算一次掉盤，三次結束。";
  document.getElementById("startBtn").textContent = "開打";
  state.mode = "play";
  setCut("under");
  setThrow("flat");
  resetFormation(false);
  saveBest();
  showBanner(state.force > 0 ? "開放側 右" : "開放側 左", 1);
}

document.getElementById("startBtn").addEventListener("click", startGame);
window.addEventListener("resize", resize);
window.addEventListener("keydown", (e) => {
  if (e.key === "1") setThrow("flat");
  if (e.key === "2") setThrow("io");
  if (e.key === "3") setThrow("hammer");
  if (e.key === "q" || e.key === "Q") setCut("under");
  if (e.key === "e" || e.key === "E") setCut("deep");
});

resize();
resetFormation(false);
saveBest();
requestAnimationFrame(loop);
