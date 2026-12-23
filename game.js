"use strict";

// Clock Tower Quest - Phases 1-13 implementation
const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");
const W = canvas.width;
const H = canvas.height;

const Input = {
  keys: new Set(),
  pressed: new Set(),
  down(code) { return this.keys.has(code); },
  consume(code) {
    if (!this.pressed.has(code)) return false;
    this.pressed.delete(code);
    return true;
  }
};

window.addEventListener("keydown", event => {
  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space", "KeyE", "Enter", "Escape", "KeyR"].includes(event.code)) {
    event.preventDefault();
  }
  if (!Input.keys.has(event.code)) Input.pressed.add(event.code);
  Input.keys.add(event.code);
});
window.addEventListener("keyup", event => Input.keys.delete(event.code));

const Rect = (x, y, w, h) => ({ x, y, w, h });
const overlap = (a, b) =>
  a.x < b.x + b.w && a.x + a.w > b.x &&
  a.y < b.y + b.h && a.y + a.h > b.y;

class AudioSystem {
  constructor() {
    this.context = null;
  }

  ensureContext() {
    if (!this.context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) this.context = new AudioContext();
    }
    if (this.context && this.context.state === "suspended") this.context.resume();
  }

  tone(frequency, duration, type = "sine", volume = 0.05) {
    if (!game.settings.sound) return;
    this.ensureContext();
    if (!this.context) return;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.frequency.value = frequency;
    oscillator.type = type;
    gain.gain.setValueAtTime(volume, this.context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.context.currentTime + duration);
    oscillator.connect(gain);
    gain.connect(this.context.destination);
    oscillator.start();
    oscillator.stop(this.context.currentTime + duration);
  }

  movement() { this.tone(110, 0.04, "triangle", 0.018); }
  gear() { this.tone(220, 0.10, "square", 0.025); }
  jump() { this.tone(180, 0.08, "triangle", 0.035); }
  interface() { this.tone(320, 0.06, "sine", 0.025); }
  miss() { this.tone(135, 0.16, "sawtooth", 0.04); }
  repair(perfect) { this.tone(perfect ? 660 : 440, perfect ? 0.18 : 0.10, "triangle", 0.055); }
  victory() { [440, 554, 659].forEach((f, i) => setTimeout(() => this.tone(f, 0.28, "triangle", 0.06), i * 140)); }
  failure() { [180, 150, 120].forEach((f, i) => setTimeout(() => this.tone(f, 0.24, "sawtooth", 0.04), i * 160)); }
}

class Player {
  constructor() {
    this.spawn = { x: 64, y: 398 };
    this.reset();
  }

  reset() {
    this.x = this.spawn.x;
    this.y = this.spawn.y;
    this.w = 34;
    this.h = 48;
    this.vx = 0;
    this.vy = 0;
    this.moveVelocity = 0;
    this.coyoteTime = 0;
    this.jumpBuffer = 0;
    this.speed = 220;
    this.jump = 510;
    this.onGround = false;
    this.facing = 1;
    this.animTime = 0;
    this.moveVelocity = 0;
    this.coyoteTime = 0;
    this.jumpBuffer = 0;
    this.animationState = "idle";
    this.isRepairing = false;
  }

  update(dt, platforms, stairs = []) {
    const left = Input.down("ArrowLeft") || Input.down("KeyA");
    const right = Input.down("ArrowRight") || Input.down("KeyD");
    const moveDirection = (right ? 1 : 0) - (left ? 1 : 0);
    const targetVelocity = moveDirection * this.speed;
    const acceleration = moveDirection ? 1550 : 2050;
    this.moveVelocity += Math.max(-acceleration * dt, Math.min(acceleration * dt, targetVelocity - this.moveVelocity));
    this.vx = this.moveVelocity;
    if (moveDirection) this.facing = moveDirection;

    if (Input.consume("ArrowUp") || Input.consume("KeyW") || Input.consume("Space")) {
      this.jumpBuffer = 0.12;
    } else {
      this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    }

    this.coyoteTime = this.onGround ? 0.12 : Math.max(0, this.coyoteTime - dt);
    if (this.jumpBuffer > 0 && this.coyoteTime > 0) {
      this.vy = -this.jump;
      this.onGround = false;
      this.coyoteTime = 0;
      this.jumpBuffer = 0;
    }

    const climbing = stairs.some(s => CollisionSystem.overlaps(this, s));
    if (climbing) {
      const climbUp = Input.down("ArrowUp") || Input.down("KeyW");
      const climbDown = Input.down("ArrowDown") || Input.down("KeyS");
      if (climbUp || climbDown) {
        this.vy = climbUp ? -150 : 150;
        this.onGround = false;
      } else if (this.vy > 0) {
        this.vy = 0;
      }
    }

    this.vy += 1250 * dt;
    this.vy = Math.min(this.vy, 720);

    this.x += this.vx * dt;
    this.resolvePlatforms(platforms, "x");
    this.y += this.vy * dt;
    this.onGround = false;
    this.resolvePlatforms(platforms, "y");

    if (this.x < 18) this.x = 18;
    if (this.x + this.w > W - 18) this.x = W - 18 - this.w;
    if (this.y > H + 80) {
      this.x = this.spawn.x;
      this.y = this.spawn.y;
      this.vx = 0;
      this.vy = 0;
    }
    this.animTime += dt;
    if (!this.onGround) {
      this.animationState = "jump";
    } else if (this.isRepairing) {
      this.animationState = "repair";
    } else if (Math.abs(this.moveVelocity) > 12) {
      this.animationState = "walk";
    } else {
      this.animationState = "idle";
    }
  }

  resolvePlatforms(platforms, axis) {
    for (const p of platforms) {
      if (!CollisionSystem.overlaps(this, p)) continue;
      if (axis === "x") {
        if (this.vx > 0) this.x = p.x - this.w;
        else if (this.vx < 0) this.x = p.x + p.w;
      } else {
        if (this.vy > 0) {
          this.y = p.y - this.h;
          this.vy = 0;
          this.onGround = true;
        } else if (this.vy < 0) {
          this.y = p.y + p.h;
          this.vy = 0;
        }
      }
    }
  }

  draw() {
    ctx.save();
    ctx.translate(this.x + this.w / 2, this.y);
    ctx.scale(this.facing, 1);

    const stride = this.animationState === "walk" ? Math.sin(this.animTime * 10) * 3 : 0;
    const idleBob = this.animationState === "idle" ? Math.sin(this.animTime * 2.4) * 1.2 : 0;
    const jumpPose = this.animationState === "jump" ? -4 : 0;
    ctx.translate(0, idleBob + jumpPose);
    ctx.fillStyle = "#d7a85d";
    ctx.fillRect(-11, 7, 22, 15);
    ctx.fillStyle = "#8b4f2d";
    ctx.beginPath();
    ctx.arc(0, 3, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#3e2a28";
    ctx.fillRect(-12, -2, 24, 5);
    ctx.fillStyle = "#526c91";
    ctx.fillRect(-12, 19, 24, 21);
    ctx.fillStyle = "#251d27";
    ctx.fillRect(-12, 38, 9, 10 + stride);
    ctx.fillRect(3, 38, 9, 10 - stride);
    ctx.fillStyle = "#f1c4a0";
    ctx.fillRect(11, 19, 6, 15);
    if (this.animationState === "repair") {
      ctx.fillStyle = "#f4c96b";
      ctx.save();
      ctx.translate(14, 22);
      ctx.rotate(-0.7 + Math.sin(this.animTime * 8) * 0.15);
      ctx.fillRect(0, 0, 18, 5);
      ctx.restore();
    }
    ctx.restore();
  }
}

class CollisionSystem {
  static getBounds(entity) {
    return Rect(entity.x, entity.y, entity.w, entity.h);
  }
  static overlaps(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x &&
      a.y < b.y + b.h && a.y + a.h > b.y;
  }
}

class Hud {
  constructor() { this.score = 0; this.lastReward = 0; }
  reset() { this.score = 0; this.lastReward = 0; }
  addRepair(feedback = "GOOD") {
    const reward = feedback === "PERFECT" ? 750 : feedback === "GOOD" ? 500 : 300;
    this.score += reward;
    this.lastReward = reward;
  }
  draw(levelName, objectives, showPrompt, timeRemaining = 0, levelNumber = 1, playerStatus = "Active") {
    ctx.fillStyle = "rgba(12, 14, 31, 0.88)";
    ctx.fillRect(18, 16, 924, 72);
    ctx.strokeStyle = "rgba(244,201,107,0.45)";
    ctx.strokeRect(18, 16, 924, 72);

    ctx.fillStyle = "#f4c96b";
    ctx.font = "bold 18px Georgia";
    ctx.fillText(`Level ${levelNumber}: ${levelName}`, 34, 39);
    ctx.font = "14px Georgia";
    ctx.fillStyle = "#ddd9c6";
    ctx.fillText(`Score: ${this.score}   Player: ${playerStatus}`, 34, 59);
    if (this.lastReward > 0) {
      ctx.fillStyle = "#7ee2a8";
      ctx.fillText(`Repair Reward +${this.lastReward}`, 34, 74);
    }
    ctx.fillStyle = "rgba(244,201,107,0.12)";
    ctx.fillRect(34, 64, 190, 3);

    const minutes = Math.floor(timeRemaining / 60);
    const seconds = Math.ceil(timeRemaining % 60).toString().padStart(2, "0");
    ctx.textAlign = "right";
    ctx.fillStyle = timeRemaining <= 20 ? "#ff7567" : "#f4c96b";
    ctx.font = "bold 18px Georgia";
    ctx.fillText(`Time ${minutes}:${seconds}`, 925, 39);
    ctx.textAlign = "left";

    let status = "";
    objectives.forEach((o, i) => {
      status += `${i + 1}. ${o.name}: ${o.repaired ? "REPAIRED" : "Damaged"}   `;
    });
    ctx.fillStyle = "#e9cf91";
    ctx.fillText(status, 240, 50);
    const completed = objectives.filter(o => o.repaired).length;
    ctx.fillStyle = "#aab7ce";
    ctx.font = "bold 11px Georgia";
    ctx.fillText(`Objectives ${completed}/${objectives.length}`, 820, 67);
    objectives.forEach((o, i) => {
      const bx = 240 + i * 250;
      ctx.fillStyle = "#24263c";
      ctx.fillRect(bx, 58, 220, 8);
      ctx.fillStyle = o.repaired ? "#65a88a" : "#d39a5a";
      ctx.fillRect(bx, 58, 220 * o.progress / 100, 8);
      ctx.fillStyle = o.repaired ? "#65a88a" : "#d39a5a";
      ctx.font = "bold 10px Georgia";
      ctx.textAlign = "right";
      ctx.fillText(`${Math.floor(o.progress)}%`, bx + 220, 55);
      ctx.textAlign = "left";
    });

    if (showPrompt) {
      ctx.fillStyle = "rgba(20,22,38,0.95)";
      ctx.fillRect(340, 472, 280, 40);
      ctx.strokeStyle = "#f4c96b";
      ctx.strokeRect(340, 472, 280, 40);
      ctx.fillStyle = "#fff3c4";
      ctx.font = "bold 16px Georgia";
      ctx.textAlign = "center";
      ctx.fillText("Press E to repair", 480, 497);
      ctx.textAlign = "left";
    }
  }
}

class Level {
  constructor(config) {
    this.config = config;
    this.platforms = config.platforms.map(p => Rect(p[0], p[1], p[2], p[3]));
    this.targets = config.targets.map(t => ({
      ...t,
      w: 54,
      h: 58,
      repaired: false,
      progress: 0,
      flash: 0,
      active: false,
      precision: 0,
      precisionDirection: 1,
      feedback: ""
    }));
    this.hazards = (config.hazards || []).map(h => ({
      ...h,
      baseX: h.x,
      baseY: h.y,
      time: 0
    }));
    this.stairs = (config.stairs || []).map(s => Rect(s[0], s[1], s[2], s[3]));
  }

  reset() {
    this.targets.forEach(t => {
      t.repaired = false;
      t.progress = 0;
      t.flash = 0;
      t.active = false;
      t.precision = 0;
      t.precisionDirection = 1;
      t.feedback = "";
    });
    this.hazards.forEach(h => {
      h.time = 0;
      h.x = h.baseX;
      h.y = h.baseY;
    });
  }

  update(dt) {
    if ((this.state === "playing" || this.state === "paused" || this.state === "defeat") &&
      Input.consume("KeyR")) {
      this.startLevel(this.levelIndex);
      return;
    }
    this.hazards.forEach(h => {
      h.time += dt;
      h.x = h.baseX + (h.axis === "x" ? Math.sin(h.time * h.speed) * h.range : 0);
      h.y = h.baseY + (h.axis === "y" ? Math.sin(h.time * h.speed) * h.range : 0);
    });
    this.targets.forEach(t => {
      if (t.repaired) return;
      t.precision += t.precisionDirection * dt * 0.75;
      if (t.precision >= 1) {
        t.precision = 1;
        t.precisionDirection = -1;
      } else if (t.precision <= 0) {
        t.precision = 0;
        t.precisionDirection = 1;
      }
    });
  }

  drawBackground(levelNumber) {
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#25284a");
    bg.addColorStop(0.65, "#17182d");
    bg.addColorStop(1, "#0d1020");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = "#191a30";
    ctx.fillRect(40, 84, 880, 456);
    ctx.fillStyle = "#23264a";
    for (let x = 40; x < 920; x += 80) {
      ctx.fillRect(x, 84, 8, 456);
    }

    ctx.fillStyle = "rgba(109,82,55,0.35)";
    for (let y = 170; y < 500; y += 86) {
      ctx.fillRect(48, y, 864, 4);
    }

    ctx.strokeStyle = "#4f3d42";
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(72, 96); ctx.lineTo(72, 300); ctx.lineTo(116, 300);
    ctx.moveTo(888, 96); ctx.lineTo(888, 330); ctx.lineTo(842, 330);
    ctx.stroke();
    ctx.fillStyle = "rgba(244,201,107,0.035)";
    ctx.beginPath();
    ctx.moveTo(levelNumber === 1 ? 760 : 480, 96);
    ctx.lineTo(levelNumber === 1 ? 620 : 340, 510);
    ctx.lineTo(levelNumber === 1 ? 820 : 540, 510);
    ctx.closePath();
    ctx.fill();

    for (let i = 0; i < 18; i++) {
      const px = (i * 83 + levelNumber * 37) % 860 + 50;
      const py = 110 + ((i * 47) % 380);
      ctx.fillStyle = "rgba(244,201,107,0.24)";
      ctx.fillRect(px, py, 2, 2);
    }

    // Clock face
    ctx.save();
    ctx.translate(levelNumber === 1 ? 760 : 480, 154);
    ctx.strokeStyle = "#65593f";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(0, 0, 58, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath();
    const minuteAngle = performance.now() * 0.0002;
    const hourAngle = performance.now() * 0.00004;
    ctx.moveTo(0, 0); ctx.lineTo(Math.sin(minuteAngle) * 38, -Math.cos(minuteAngle) * 38);
    ctx.moveTo(0, 0); ctx.lineTo(Math.sin(hourAngle) * 24, -Math.cos(hourAngle) * 24);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = "#10111f";
    ctx.fillRect(0, 510, W, 30);
  }

  drawPlatforms() {
    ctx.fillStyle = "#5a4438";
    ctx.strokeStyle = "#9b7652";
    for (const p of this.platforms) {
      ctx.fillRect(p.x, p.y, p.w, p.h);
      ctx.strokeRect(p.x, p.y, p.w, p.h);
      ctx.fillStyle = "#332735";
      ctx.fillRect(p.x + 8, p.y + 8, p.w - 16, Math.max(3, p.h - 12));
      ctx.fillStyle = "#5a4438";
    }
    ctx.strokeStyle = "#c09b67";
    ctx.lineWidth = 4;
    for (const s of this.stairs) {
      ctx.beginPath();
      ctx.moveTo(s.x + 8, s.y); ctx.lineTo(s.x + 8, s.y + s.h);
      ctx.moveTo(s.x + s.w - 8, s.y); ctx.lineTo(s.x + s.w - 8, s.y + s.h);
      ctx.stroke();
      for (let y = s.y + 10; y < s.y + s.h; y += 16) {
        ctx.beginPath();
        ctx.moveTo(s.x + 8, y); ctx.lineTo(s.x + s.w - 8, y);
        ctx.stroke();
      }
    }
  }

  drawTargets() {
    for (const t of this.targets) {
      t.flash = Math.max(0, t.flash - 0.016);
      ctx.save();
      ctx.translate(t.x, t.y);
      ctx.fillStyle = t.repaired ? "rgba(101,168,138,0.35)" : "rgba(211,154,90,0.10)";
      ctx.beginPath();
      ctx.arc(27, 33, 24 + (t.active ? Math.sin(performance.now() * 0.008) * 3 : 0), 0, Math.PI * 2);
      ctx.fill();
      if (t.active && !t.repaired) {
        ctx.strokeStyle = "#f4c96b";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 5]);
        ctx.strokeRect(-7, 5, t.w + 14, t.h + 2);
        ctx.setLineDash([]);
      }
      ctx.fillStyle = t.repaired ? "#65a88a" : "#6f4a38";
      ctx.fillRect(0, 12, t.w, t.h - 12);
      ctx.strokeStyle = t.repaired ? "#a9efcc" : "#d39a5a";
      ctx.lineWidth = 3;
      ctx.strokeRect(0, 12, t.w, t.h - 12);

      ctx.fillStyle = t.repaired ? "#d4f8df" : "#c98946";
      ctx.beginPath();
      ctx.arc(27, 33, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#4a342c";
      ctx.save();
      ctx.translate(27, 33);
      ctx.rotate(performance.now() * (t.repaired ? 0.004 : 0.001));
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        ctx.moveTo(Math.cos(a) * 8, Math.sin(a) * 8);
        ctx.lineTo(Math.cos(a) * 14, Math.sin(a) * 14);
      }
      ctx.stroke();
      ctx.restore();
      if (!t.repaired) {
        ctx.fillStyle = "#ffb650";
        ctx.font = "bold 12px Georgia";
        ctx.fillText(`${Math.floor(t.progress)}%`, 13, 58);
          ctx.fillStyle = t.repaired ? "#65a88a" : "#f4c96b";
          ctx.font = "bold 9px Georgia";
          ctx.fillText(t.repaired ? "ONLINE" : "STATION", 8, 7);
        ctx.fillStyle = "#1b1d30";
        ctx.fillRect(-4, 64, 62, 8);
        ctx.fillStyle = "#65a88a";
        ctx.fillRect(32, 64, 12, 8);
        ctx.fillStyle = "#e9d88f";
        ctx.fillRect(-4 + t.precision * 62 - 3, 60, 6, 16);
        if (t.feedback) {
          ctx.fillStyle = t.feedback === "PERFECT" ? "#7ee2a8" : "#ff7567";
          ctx.font = "bold 11px Georgia";
          ctx.fillText(t.feedback, -2, -5);
        }
      }
      ctx.restore();
    }
  }

  drawHazards() {
    for (const h of this.hazards) {
      ctx.save();
      ctx.translate(h.x, h.y);
      ctx.strokeStyle = "rgba(223,107,81,0.35)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 34 + Math.sin(h.time * 6) * 8, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = "#df6b51";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(-12, 0);
      ctx.lineTo(12, 0);
      ctx.moveTo(0, -12);
      ctx.lineTo(0, 12);
      ctx.stroke();
      ctx.fillStyle = "rgba(225,96,73,0.18)";
      ctx.beginPath();
      ctx.arc(0, 0, 24 + Math.sin(h.time * 8) * 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  isComplete() {
    return this.targets.every(t => t.repaired);
  }
}

const LEVELS = [
  new Level({
    name: "The Lower Workshop",
    platforms: [
      [18, 510, 924, 30], [90, 424, 230, 22], [380, 350, 170, 22],
      [620, 278, 200, 22], [510, 430, 280, 22], [220, 236, 190, 22]
    ],
    targets: [
      { x: 260, y: 366, name: "Main Gear" },
      { x: 760, y: 220, name: "Chime Relay" }
    ],
    stairs: [[560, 280, 28, 130]],
    hazards: []
  }),
  new Level({
    name: "The Pendulum Chamber",
    platforms: [
      [18, 510, 924, 30], [50, 420, 190, 22], [280, 350, 180, 22],
      [520, 430, 200, 22], [730, 330, 170, 22], [160, 240, 200, 22],
      [500, 220, 170, 22], [730, 160, 170, 22]
    ],
    targets: [
      { x: 320, y: 292, name: "Pendulum Drive" },
      { x: 790, y: 102, name: "Tower Clockwork" }
    ],
    stairs: [[650, 220, 28, 210], [470, 220, 28, 130]],
    hazards: [
      { x: 430, y: 490, w: 24, h: 24, axis: "x", range: 110, speed: 2.0 },
      { x: 680, y: 390, w: 24, h: 24, axis: "y", range: 70, speed: 2.6 }
    ]
  })
];

class Game {
  constructor() {
    this.state = "menu";
    this.levelIndex = 0;
    this.player = new Player();
    this.hud = new Hud();
    this.settings = { sound: true };
    this.last = performance.now();
    this.completedFlash = 0;
    this.instructionsScroll = 0;
    this.completionAwarded = false;
    this.timeRemaining = 150;
    this.audio = new AudioSystem();
    this.particles = [];
    this.transitionTime = 0.6;
    this.hazardFlash = 0;
    this.feedbacks = [];
    this.loadSettings();
    requestAnimationFrame(t => this.loop(t));
  }

  get level() { return LEVELS[this.levelIndex]; }

  loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem("clockTowerSettings"));
      if (saved) this.settings = { ...this.settings, ...saved };
    } catch (_) {}
  }

  saveSettings() {
    localStorage.setItem("clockTowerSettings", JSON.stringify(this.settings));
  }

  startLevel(index = 0) {
    this.levelIndex = index;
    this.level.reset();
    this.player.reset();
    this.player.spawn = { x: 64, y: 398 };
    if (index === 0) this.hud.reset();
    this.completedFlash = 0;
    this.completionAwarded = false;
    this.timeRemaining = index === 0 ? 150 : 120;
    this.transitionTime = 0.6;
    this.particles = [];
    this.feedbacks = [];
    this.state = "playing";
  }

  loop(now) {
    const dt = Math.min((now - this.last) / 1000, 1 / 30);
    this.last = now;
    this.update(dt);
    this.draw();
    requestAnimationFrame(t => this.loop(t));
  }

  update(dt) {
    if (this.state === "playing" && Input.consume("Escape")) {
      this.state = "paused";
      return;
    }
    if (this.state === "paused" && Input.consume("Escape")) {
      this.state = "playing";
      return;
    }
    if (this.state === "playing") {
      this.transitionTime = Math.max(0, this.transitionTime - dt);
      this.hazardFlash = Math.max(0, this.hazardFlash - dt);
      this.particles.forEach(p => {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 120 * dt;
        p.life -= dt;
      });
      this.particles = this.particles.filter(p => p.life > 0);
      if (this.particles.length > 80) this.particles.length = 80;
      this.feedbacks.forEach(f => {
        f.y -= 26 * dt;
        f.life -= dt;
      });
      this.feedbacks = this.feedbacks.filter(f => f.life > 0);
      if (!this.level.isComplete()) {
        this.timeRemaining = Math.max(0, this.timeRemaining - dt);
        if (this.timeRemaining <= 0) {
          this.timeRemaining = 0;
          if (this.state !== "defeat") this.audio.failure();
          this.state = "defeat";
        }
      }
      this.player.update(dt, this.level.platforms, this.level.stairs);
      this.level.update(dt);
      this.player.isRepairing = false;

      for (const h of this.level.hazards) {
        if (overlap(CollisionSystem.getBounds(this.player),
          Rect(h.x - h.w / 2, h.y - h.h / 2, h.w, h.h))) {
          this.player.x = this.player.spawn.x;
          this.player.y = this.player.spawn.y;
          this.player.vx = 0;
          this.player.vy = 0;
          this.hazardFlash = 0.35;
        }
      }

      for (const target of this.level.targets) {
        if (target.repaired) continue;
        const near = overlap(
          Rect(this.player.x - 22, this.player.y - 18, this.player.w + 44, this.player.h + 36),
          Rect(target.x, target.y, target.w, target.h)
        );
        target.active = near;
        if (near && Input.down("KeyE")) this.player.isRepairing = true;
        if (near && Input.consume("KeyE")) {
          const perfect = target.precision >= 0.52 && target.precision <= 0.72;
          const valid = target.precision >= 0.46 && target.precision <= 0.78;
          if (perfect) {
            target.progress += 40;
            target.feedback = "PERFECT";
          } else if (valid) {
            target.progress += 24;
            target.feedback = "GOOD";
          } else {
            target.progress = Math.max(0, target.progress - 8);
            target.feedback = "MISS";
            this.audio.miss();
          }
          this.feedbacks.push({
            x: target.x + 27,
            y: target.y - 8,
            text: target.feedback,
            life: 0.9,
            color: target.feedback === "PERFECT" ? "#7ee2a8" :
              target.feedback === "GOOD" ? "#f4c96b" : "#ff7567"
          });
          if (target.progress >= 100) {
            target.progress = 100;
            target.repaired = true;
            target.flash = 1;
            this.hud.addRepair(target.feedback);
            this.audio.repair(target.feedback === "PERFECT");
            for (let i = 0; i < 12; i++) {
              this.particles.push({
                x: target.x + 27,
                y: target.y + 32,
                vx: (Math.random() - 0.5) * 100,
                vy: -40 - Math.random() * 90,
                life: 0.5 + Math.random() * 0.5
              });
            }
          }
        }
      }

      if (this.level.isComplete()) {
        this.completedFlash += dt;
        if (!this.completionAwarded) {
          this.completionAwarded = true;
          this.hud.score += 1000 + Math.max(0, Math.ceil(this.timeRemaining));
        }
        if (Input.consume("Enter")) {
          if (this.levelIndex === 0) this.startLevel(1);
            else {
              this.state = "victory";
              this.audio.victory();
            }
        }
      }
    }

    if (this.state === "menu") {
      if (Input.consume("Enter")) this.startLevel(0);
    }
  }

  inMenuButton(x, y, w, h) {
    return (px, py) => px >= x && px <= x + w && py >= y && py <= y + h;
  }

  draw() {
    if (this.state === "menu") this.drawMenu();
    else if (this.state === "instructions") this.drawInstructions();
    else if (this.state === "settings") this.drawSettings();
    else if (this.state === "playing") this.drawGame();
    else if (this.state === "victory") this.drawVictory();
    else if (this.state === "defeat") this.drawDefeat();
    else if (this.state === "paused") this.drawPause();
  }

  drawMenu() {
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, "#17172d");
    bg.addColorStop(1, "#090a16");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.translate(480, 175);
    ctx.strokeStyle = "#806c48";
    ctx.lineWidth = 14;
    ctx.beginPath(); ctx.arc(0, 0, 92, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = "#c0a66a";
    ctx.lineWidth = 4;
    const menuAngle = performance.now() * 0.00025;
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(Math.sin(menuAngle) * 48, -Math.cos(menuAngle) * 48);
    ctx.moveTo(0, 0); ctx.lineTo(-28, 52); ctx.stroke();
    ctx.restore();

    ctx.textAlign = "center";
    ctx.fillStyle = "#f4c96b";
    ctx.font = "bold 54px Georgia";
    ctx.fillText("CLOCK TOWER", 480, 310);
    ctx.fillStyle = "#e98d48";
    ctx.font = "bold 42px Georgia";
    ctx.fillText("QUEST", 480, 355);
    ctx.fillStyle = "rgba(232,223,193,0.78)";
    ctx.font = "14px Georgia";
    ctx.fillText("RESTORE THE CLOCK • DEFEAT THE HAZARDS", 480, 378);

    this.drawButton(390, 390, 180, 44, "PLAY");
    this.drawButton(390, 442, 180, 44, "INSTRUCTIONS");
    this.drawButton(390, 494, 180, 44, "SETTINGS");
    ctx.textAlign = "left";
  }

  drawButton(x, y, w, h, text) {
    ctx.fillStyle = "rgba(27,29,48,0.94)";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = "#a58a55";
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = "#f4e3bd";
    ctx.font = "bold 17px Georgia";
    ctx.textAlign = "center";
    ctx.fillText(text, x + w / 2, y + 28);
    ctx.textAlign = "left";
  }

  drawInstructions() {
    ctx.fillStyle = "#111329";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#f4c96b";
    ctx.font = "bold 36px Georgia";
    ctx.textAlign = "center";
    ctx.fillText("INSTRUCTIONS", 480, 90);
    ctx.textAlign = "left";
    ctx.font = "18px Georgia";
    ctx.fillStyle = "#dedcc8";
    const lines = [
      "Move: A / D or Left / Right Arrow",
      "Jump: W, Up Arrow or Space",
      "Repair: Press E near a damaged mechanism",
      "Precision: Press E when the marker reaches the gold zone",
      "Pause / Resume: Escape",
      "Restart current level: R",
      "Avoid moving hazards in the Pendulum Chamber",
      "Repair both mechanisms to unlock the next level",
      "Press Enter to continue after a level is complete"
    ];
    lines.forEach((line, i) => ctx.fillText(line, 210, 160 + i * 42));
    this.drawButton(390, 465, 180, 44, "BACK");
  }

  drawSettings() {
    ctx.fillStyle = "#111329";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#f4c96b";
    ctx.font = "bold 36px Georgia";
    ctx.textAlign = "center";
    ctx.fillText("SETTINGS", 480, 100);
    ctx.font = "22px Georgia";
    ctx.fillText(`Sound: ${this.settings.sound ? "ON" : "OFF"}`, 480, 220);
    ctx.textAlign = "left";
    this.drawButton(390, 260, 180, 44, "TOGGLE SOUND");
    this.drawButton(390, 320, 180, 44, "BACK");
  }

  drawGame() {
    this.level.drawBackground(this.levelIndex + 1);
    this.level.drawPlatforms();
    this.level.drawHazards();
    this.level.drawTargets();
    this.particles.forEach(p => {
      ctx.fillStyle = `rgba(244,201,107,${Math.min(1, p.life * 2)})`;
      ctx.fillRect(p.x, p.y, 4, 4);
    });
    this.feedbacks.forEach(f => {
      ctx.globalAlpha = Math.min(1, f.life * 2);
      ctx.fillStyle = f.color;
      ctx.font = "bold 16px Georgia";
      ctx.textAlign = "center";
      ctx.fillText(f.text, f.x, f.y);
      ctx.textAlign = "left";
      ctx.globalAlpha = 1;
    });
    this.player.draw();

    if (this.transitionTime > 0) {
      ctx.fillStyle = `rgba(244,201,107,${this.transitionTime * 0.12})`;
      ctx.fillRect(0, 0, W, H);
    }
    if (this.hazardFlash > 0) {
      ctx.fillStyle = `rgba(223,107,81,${this.hazardFlash * 0.8})`;
      ctx.fillRect(0, 0, W, H);
    }

    let showPrompt = false;
    for (const target of this.level.targets) {
      if (target.repaired) continue;
      const near = overlap(
        Rect(this.player.x - 22, this.player.y - 18, this.player.w + 44, this.player.h + 36),
        Rect(target.x, target.y, target.w, target.h)
      );
      if (near) showPrompt = true;
    }
    const playerStatus = this.player.onGround ? "Grounded" : "Airborne";
    this.hud.draw(this.level.config.name, this.level.targets, showPrompt,
      this.timeRemaining, this.levelIndex + 1, playerStatus);

    if (this.level.isComplete()) {
      const pulse = 0.5 + Math.sin(this.completedFlash * 4) * 0.08;
      ctx.fillStyle = `rgba(10,12,26,${pulse})`;
      ctx.fillRect(250, 170, 460, 180);
      ctx.strokeStyle = "#f4c96b";
      ctx.strokeRect(250, 170, 460, 180);
      ctx.fillStyle = "#f4c96b";
      ctx.textAlign = "center";
      ctx.font = "bold 34px Georgia";
      ctx.fillText(this.levelIndex === 0 ? "LEVEL 1 COMPLETE" : "CLOCK RESTORED", 480, 230);
      ctx.fillStyle = "#e8dfc1";
      ctx.font = "18px Georgia";
      ctx.fillText(`Score: ${this.hud.score}`, 480, 270);
      ctx.font = "bold 16px Georgia";
      ctx.fillText(this.levelIndex === 0 ? "Press Enter to Continue" : "Press Enter for the finale", 480, 320);
      ctx.textAlign = "left";
    }
  }

  drawPause() {
    ctx.fillStyle = "rgba(10,12,26,0.94)";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#f4c96b";
    ctx.textAlign = "center";
    ctx.font = "bold 48px Georgia";
    ctx.fillText("PAUSED", 480, 170);
    ctx.fillStyle = "#e8dfc1";
    ctx.font = "18px Georgia";
    ctx.fillText("Press Escape to resume", 480, 210);
    ctx.fillStyle = "#aab7ce";
    ctx.font = "14px Georgia";
    ctx.fillText("Timer and hazards are paused", 480, 230);
    this.drawButton(390, 260, 180, 44, "RESUME");
    this.drawButton(390, 312, 180, 44, "INSTRUCTIONS");
    this.drawButton(390, 364, 180, 44, "RESTART");
    this.drawButton(390, 416, 180, 44, "MAIN MENU");
    ctx.textAlign = "left";
  }

  drawDefeat() {
    ctx.fillStyle = "#17101d";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = `rgba(223,107,81,${0.12 + Math.sin(performance.now()*0.006)*0.04})`;
    ctx.beginPath();
    ctx.arc(480, 120, 46, 0, Math.PI*2);
    ctx.fill();
    ctx.fillStyle = "#d95d55";
    ctx.textAlign = "center";
    ctx.font = "bold 52px Georgia";
    ctx.fillText("TIME EXPIRED", 480, 210);
    ctx.fillStyle = "#e8dfc1";
    ctx.font = "22px Georgia";
    ctx.fillText(`Score: ${this.hud.score}`, 480, 270);
    ctx.fillStyle = "#d7a0a0";
    ctx.font = "16px Georgia";
    ctx.fillText("The mechanisms were not repaired before the clock stopped", 480, 294);
    this.drawButton(390, 320, 180, 44, "RESTART");
    this.drawButton(390, 372, 180, 44, "MAIN MENU");
    ctx.textAlign = "left";
  }

  drawVictory() {
    ctx.fillStyle = "#101329";
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(480, 120);
    ctx.strokeStyle = "#f4c96b";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(0, 0, 58 + Math.sin(performance.now() * 0.004) * 4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = "#f4c96b";
    ctx.textAlign = "center";
    ctx.font = "bold 52px Georgia";
    ctx.fillText("THE CLOCK TOWER IS SAVED", 480, 210);
    ctx.fillStyle = "#e8dfc1";
    ctx.font = "22px Georgia";
    ctx.fillText(`Final Score: ${this.hud.score}`, 480, 270);
    const rank = this.hud.score >= 5000 ? "MASTER REPAIRER" :
      this.hud.score >= 3000 ? "CLOCKKEEPER" : "APPRENTICE";
    ctx.fillStyle = "#7ee2a8";
    ctx.font = "bold 18px Georgia";
    ctx.fillText(`Rank: ${rank}`, 480, 300);
    this.drawButton(390, 330, 180, 44, "REPLAY");
    this.drawButton(390, 382, 180, 44, "MAIN MENU");
    ctx.textAlign = "left";
  }
}

const game = new Game();

canvas.addEventListener("mousemove", event => {
  // Reserved for future cursor feedback.
});

canvas.addEventListener("click", event => {
  const r = canvas.getBoundingClientRect();
  const p = {
    x: (event.clientX - r.left) * W / r.width,
    y: (event.clientY - r.top) * H / r.height
  };

  if (game.state === "menu") {
    if (p.x >= 390 && p.x <= 570 && p.y >= 390 && p.y <= 434) {
      game.audio.interface();
      game.startLevel(0);
    }
    else if (p.x >= 390 && p.x <= 570 && p.y >= 442 && p.y <= 486) game.state = "instructions";
    else if (p.x >= 390 && p.x <= 570 && p.y >= 494 && p.y <= 538) game.state = "settings";
  } else if (game.state === "instructions") {
    if (p.x >= 390 && p.x <= 570 && p.y >= 465 && p.y <= 509) game.state = "menu";
  } else if (game.state === "settings") {
    if (p.x >= 390 && p.x <= 570 && p.y >= 260 && p.y <= 304) {
      game.settings.sound = !game.settings.sound;
      game.saveSettings();
    } else if (p.x >= 390 && p.x <= 570 && p.y >= 320 && p.y <= 364) game.state = "menu";
  } else if (game.state === "victory") {
    if (p.x >= 390 && p.x <= 570 && p.y >= 330 && p.y <= 374) game.startLevel(0);
    else if (p.x >= 390 && p.x <= 570 && p.y >= 382 && p.y <= 426) game.state = "menu";
  } else if (game.state === "defeat") {
    if (p.x >= 390 && p.x <= 570 && p.y >= 320 && p.y <= 364) game.startLevel(game.levelIndex);
    else if (p.x >= 390 && p.x <= 570 && p.y >= 372 && p.y <= 416) game.state = "menu";
  } else if (game.state === "paused") {
    if (p.x >= 390 && p.x <= 570 && p.y >= 260 && p.y <= 304) game.state = "playing";
    else if (p.x >= 390 && p.x <= 570 && p.y >= 312 && p.y <= 356) game.state = "instructions";
    else if (p.x >= 390 && p.x <= 570 && p.y >= 364 && p.y <= 408) game.startLevel(game.levelIndex);
    else if (p.x >= 390 && p.x <= 570 && p.y >= 416 && p.y <= 460) game.state = "menu";
  }
});
