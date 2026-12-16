// ================================================================
//  UMBRELLA CAT — PewPlay original, revised.
//  One-tap flight over rainy rooftops: tap to lift the umbrella,
//  slip between brick chimneys (below) and neon signs (above),
//  catch fish for bonus points.
//  Classic keeps the original numbers (gravity 1500, lift -470,
//  speed 170 + 3 per point, gap 190 narrowing to 138, spacing 250,
//  gap = 1 point, fish = 2); Gentle is slower with wider gaps,
//  Turbo is faster and tighter but scores x1.5.
//  All graphics and sounds are generated in code. No network.
//  Zero-bar HUD: mode+best top-left, big score top-centre (gap +1,
//  fish +2), red fullscreen + pause/sound top-right, also in menu.
//  Tap anywhere lifts: no touch buttons, desktop included.
// ================================================================
(function () {
  'use strict';

  var WH = 640;                 // logical world height (original)
  var GRAV = 1500, FLAP = -470; // original physics
  var STEP = 1 / 120;           // fixed simulation step
  var MODES = [
    { name: 'Gentle',  speed0: 145, gap0: 215, gapMin: 165, spacing: 270, mult: 1,   bestKey: 'best-gentle' },
    { name: 'Classic', speed0: 170, gap0: 190, gapMin: 138, spacing: 250, mult: 1,   bestKey: 'best' },
    { name: 'Turbo',   speed0: 200, gap0: 175, gapMin: 128, spacing: 240, mult: 1.5, bestKey: 'best-turbo' }
  ];
  var SIGNS = ['#ff6b8b', '#4fd1ff', '#ffd25a', '#9b7bff'];

  // ── storage: old keys keep their names and JSON formats ──────
  function storeGet(key, fallback) {
    try {
      var v = localStorage.getItem('umbrella-cat:' + key);
      return v === null ? fallback : JSON.parse(v);
    } catch (e) { return fallback; }
  }
  function storeSet(key, value) {
    try { localStorage.setItem('umbrella-cat:' + key, JSON.stringify(value)); } catch (e) { /* full/blocked */ }
  }
  function storeDel(key) {
    try { localStorage.removeItem('umbrella-cat:' + key); } catch (e) { /* ignore */ }
  }

  // ── seeded RNG so a flight can be saved and resumed exactly ──
  var rngState = 1;
  function rng() {
    rngState |= 0; rngState = (rngState + 0x6D2B79F5) | 0;
    var t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function rand(a, b) { return a + rng() * (b - a); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  // ── sound: tiny WebAudio synth, generated in code ────────────
  var ac = null, master = null;
  var muted = !!storeGet('muted', false);
  function audio() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return ac; }
    try {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      master = ac.createGain(); master.gain.value = muted ? 0 : 0.5;
      master.connect(ac.destination);
    } catch (e) { ac = null; }
    return ac;
  }
  function tone(freq, dur, type, vol, slideTo, delay) {
    if (!audio() || muted) return;
    var t = ac.currentTime + (delay || 0), o = ac.createOscillator(), g = ac.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    g.gain.setValueAtTime(vol || 0.07, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol, freq) {
    if (!audio() || muted) return;
    var t = ac.currentTime, n = Math.floor(ac.sampleRate * dur);
    var buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var src = ac.createBufferSource(); src.buffer = buf;
    var f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 1500;
    var g = ac.createGain(); g.gain.value = vol || 0.08;
    src.connect(f); f.connect(g); g.connect(master); src.start(t);
  }
  var sfx = {
    flap: function () { tone(520, 0.09, 'triangle', 0.12, 780); },
    gap: function () { tone(880, 0.07, 'square', 0.08); tone(1320, 0.08, 'square', 0.06, null, 0.06); },
    fish: function () { tone(990, 0.1, 'triangle', 0.1); tone(1320, 0.12, 'triangle', 0.09, null, 0.05); },
    mile: function () { tone(660, 0.09, 'triangle', 0.06); tone(880, 0.12, 'triangle', 0.06, null, 0.09); },
    crash: function () { noise(0.25, 0.3, 700); tone(300, 0.4, 'sawtooth', 0.12, 80); },
    click: function () { tone(520, 0.05, 'triangle', 0.05); }
  };

  // ── DOM ───────────────────────────────────────────────────────
  function $(id) { return document.getElementById(id); }
  var canvas = $('game'), ctx = canvas.getContext('2d');
  var hudMode = $('hud-mode'), hudModeName = $('hud-mode-name'), hudModeSub = $('hud-mode-sub');
  var scoreEl = $('scoreboard'), sbScore = $('sb-score');
  var msgEl = $('msg'), btnPause = $('btn-pause');
  var startEl = $('start'), overlay = $('overlay');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var W = 0, H = 0, DPR = 1, s = 1, ww = 400;
  function layout() { s = H / WH; ww = W / s; }
  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    layout();
    if (cat) cat.x = Math.min(ww * 0.3, 160);
  }
  window.addEventListener('resize', resize);

  // ── state ─────────────────────────────────────────────────────
  var mode = clamp(storeGet('mode', 1) | 0, 0, 2);
  var state = 'menu';           // menu | play | pause | over
  var cat = null, pipes = [], fish = [], rain = [], cityFar = [], cityNear = [];
  var raw = 0, gaps = 0, fishGot = 0, dist = 0, speed = 170;
  var started = false, dead = false, deadT = 0, crashWhy = '', nextPipe = 0;
  var time = 0, shake = 0, floats = [], bursts = [], lastMile = 0;
  var msgTimer = 0, overAt = 0;

  function M() { return MODES[mode]; }
  function points() { return Math.round(raw * M().mult); }
  function best() { return storeGet(M().bestKey, 0) || 0; }
  function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }

  function announce(text) { $('sr-status').textContent = text; }
  function showMsg(text, ms) {
    msgEl.textContent = text; msgEl.classList.remove('hidden');
    clearTimeout(msgTimer);
    msgTimer = setTimeout(function () { msgEl.classList.add('hidden'); }, ms || 1600);
    announce(text);
  }

  // ── world ─────────────────────────────────────────────────────
  function makeCity(hMin, hMax, w0, w1) {
    var arr = [], x = 0;
    while (x < 3000) {
      var w = rand(w0, w1);
      arr.push({ x: x, w: w, h: rand(hMin, hMax), win: rng() });
      x += w + rand(4, 20);
    }
    return arr;
  }
  function prep(seed) {
    rngState = (seed == null ? (Date.now() % 2147483647) : seed) | 0;
    if (!rngState) rngState = 1;
    rain = [];
    var n = reduced ? 30 : 90;
    for (var i = 0; i < n; i++) rain.push({ x: rng() * 1.2, y: rng(), l: rand(10, 22), v: rand(500, 800) });
    cityFar = makeCity(120, 260, 50, 120);
    cityNear = makeCity(60, 160, 40, 90);
  }
  function resetWorld() {
    layout();
    cat = { x: Math.min(ww * 0.3, 160), y: WH * 0.45, vy: 0, rot: 0, open: 0 };
    pipes = []; fish = []; floats = []; bursts = [];
    raw = 0; gaps = 0; fishGot = 0; dist = 0; speed = M().speed0;
    started = false; dead = false; deadT = 0; crashWhy = ''; lastMile = 0; shake = 0;
    nextPipe = ww + 60;
  }
  function gapFor(n) { return Math.max(M().gapMin, M().gap0 - n * 2.2); }
  function addPipe() {
    var gap = gapFor(raw), margin = 90;
    var cy = rand(margin + gap / 2, WH - 70 - margin - gap / 2 + 40);
    pipes.push({
      x: nextPipe, w: 70, top: cy - gap / 2, bot: cy + gap / 2,
      passed: false, sign: SIGNS[Math.floor(rng() * SIGNS.length)]
    });
    if (rng() < 0.55) fish.push({ x: nextPipe + 35 + M().spacing / 2, y: rand(140, WH - 160), got: false });
    nextPipe += M().spacing - Math.min(raw, 30);
  }

  function flap() {
    if (state !== 'play' || dead) return;
    if (!started) { started = true; announce('Flying. Tap to lift, slip through the gaps.'); }
    cat.vy = FLAP;
    cat.open = 1;
    sfx.flap();
  }

  function burst(x, y, colors, n, spd, size, life, grav) {
    if (reduced) n = Math.ceil(n / 3);
    for (var i = 0; i < n; i++) {
      var a = rng() * Math.PI * 2, v = spd * (0.3 + rng() * 0.7);
      bursts.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: life, t: 0,
        size: size * (0.6 + rng() * 0.8), color: colors[i % colors.length], grav: grav || 0 });
    }
  }

  function crash(why) {
    if (dead) return;
    dead = true; deadT = 0; crashWhy = why;
    shake = reduced ? 0 : 12;
    burst(cat.x, cat.y, ['#ffb347', '#ffffff', '#ff6b8b'], 26, 260, 4, 0.8, 600);
    sfx.crash();
    storeDel('save');
    var pts = points(), b = best(), rec = pts > b;
    if (rec) storeSet(M().bestKey, pts);
    storeSet('played', (storeGet('played', 0) || 0) + 1);
    setTimeout(function () { if (state === 'play' && dead) showOver(rec); }, reduced ? 150 : 700);
  }

  function update(dt) {
    time += dt;
    var i, r;
    for (i = 0; i < rain.length; i++) {
      r = rain[i];
      r.y += r.v * dt / WH; r.x -= dt * 0.15;
      if (r.y > 1) { r.y = 0; r.x = rng() * 1.2; }
    }
    for (i = floats.length - 1; i >= 0; i--) {
      floats[i].t += dt; floats[i].y -= 40 * dt;
      if (floats[i].t > 0.9) floats.splice(i, 1);
    }
    for (i = bursts.length - 1; i >= 0; i--) {
      var p = bursts[i]; p.t += dt;
      p.vy += p.grav * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.t > p.life) bursts.splice(i, 1);
    }
    if (shake > 0) shake = Math.max(0, shake - dt * 30);
    if (!cat) return;
    cat.open = Math.max(0, cat.open - dt * 3);
    if (state === 'menu') { cat.y = WH * 0.45 + Math.sin(time * 3) * 10; return; }
    if (state !== 'play') return;
    if (!started) { cat.y = WH * 0.45 + Math.sin(time * 3) * 10; return; }
    if (dead) {
      deadT += dt;
      cat.vy += GRAV * dt;
      cat.y = Math.min(WH - 60, cat.y + cat.vy * dt);
      cat.rot = Math.min(cat.rot + dt * 6, 2.5);
      return;
    }
    speed = M().speed0 + Math.min(raw, 40) * 3;
    dist += speed * dt;
    cat.vy = Math.min(cat.vy + GRAV * dt, 700);
    cat.y += cat.vy * dt;
    cat.rot = clamp(cat.vy / 900, -0.45, 0.9);

    nextPipe -= speed * dt;
    while (nextPipe < ww + 100) addPipe();
    for (i = 0; i < pipes.length; i++) pipes[i].x -= speed * dt;
    for (i = 0; i < fish.length; i++) fish[i].x -= speed * dt;
    pipes = pipes.filter(function (p) { return p.x + p.w > -20; });
    fish = fish.filter(function (f) { return f.x > -30 && !f.got; });

    var rr = 19;
    if (cat.y + rr > WH - 58) return crash('roofs');
    if (cat.y - rr < 0) return crash('sky');
    for (i = 0; i < pipes.length; i++) {
      var pp = pipes[i];
      if (cat.x + rr > pp.x + 6 && cat.x - rr < pp.x + pp.w - 6) {
        if (cat.y - rr + 4 < pp.top) return crash('sign');
        if (cat.y + rr - 4 > pp.bot) return crash('chimney');
      }
      if (!pp.passed && pp.x + pp.w < cat.x) {
        pp.passed = true; gaps++; raw++;
        sfx.gap(); updateHud();
        var mile = Math.floor(raw / 10);
        if (mile > lastMile) {
          lastMile = mile; sfx.mile();
          showMsg(raw + '! The city speeds up — gaps narrow', 1500);
        }
      }
    }
    for (i = 0; i < fish.length; i++) {
      var f = fish[i];
      if (!f.got && Math.hypot(f.x - cat.x, f.y - cat.y) < 32) {
        f.got = true; fishGot++; raw += 2;
        floats.push({ text: '+' + Math.round(2 * M().mult), x: f.x, y: f.y, t: 0 });
        burst(f.x, f.y, ['#7ee8ff', '#ffffff'], 12, 150, 3, 0.5, 0);
        sfx.fish(); updateHud();
        announce('Fish caught, plus ' + Math.round(2 * M().mult) + '. Score ' + points() + '.');
      }
    }
  }

  // ── drawing (original art, light = rainy dawn, dark = night) ─
  function palette() {
    return isDark() ? {
      sky0: '#232a5c', sky1: '#0e1230', moon: '#fff3d1', moonCut: '#262d61',
      far: '#1b2148', near: '#141836', winFar: 'rgba(255,214,120,.25)', winNear: 'rgba(255,214,120,.45)',
      roof: '#0b0d22', roofTop: '#2a2f5a', rain: 'rgba(170,190,255,.35)', score: '#ffffff'
    } : {
      sky0: '#c3d2ee', sky1: '#8fa8d4', moon: '#fff8e2', moonCut: '#b9c9e8',
      far: '#7d92bd', near: '#5d74a3', winFar: 'rgba(255,240,200,.5)', winNear: 'rgba(255,240,200,.75)',
      roof: '#33406e', roofTop: '#4a5a94', rain: 'rgba(70,95,150,.4)', score: '#1c2440'
    };
  }
  function circle(x, y, r, col) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill();
  }
  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function drawSky(pal) {
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, pal.sky0); g.addColorStop(1, pal.sky1);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    if (isDark()) { // stelle fisse, deterministiche
      ctx.fillStyle = 'rgba(255,248,226,.75)';
      for (var si = 0; si < 70; si++) {
        var sx = ((si * 173.3) % 997) / 997 * W, sy = ((si * 91.7) % 613) / 613 * H * 0.62;
        ctx.globalAlpha = 0.35 + ((si * 37) % 10) / 16;
        ctx.fillRect(sx, sy, si % 5 === 0 ? 2.4 : 1.4, si % 5 === 0 ? 2.4 : 1.4);
      }
      ctx.globalAlpha = 1;
    }
    // nuvole basse che scorrono piano, dietro la luna
    ctx.fillStyle = isDark() ? 'rgba(38,45,97,.34)' : 'rgba(255,255,255,.2)';
    for (var ci = 0; ci < 5; ci++) {
      var cx = (((ci * 431 - dist * 0.06) % (W + 420)) + W + 420) % (W + 420) - 210;
      var cy = H * (0.08 + ci * 0.08), cw2 = (74 + ci * 20) * Math.max(0.55, s);
      ctx.beginPath();
      ctx.ellipse(cx, cy, cw2, cw2 * 0.2, 0, 0, 7);
      ctx.ellipse(cx + cw2 * 0.45, cy + cw2 * 0.06, cw2 * 0.62, cw2 * 0.16, 0, 0, 7);
      ctx.fill();
    }
    var mx = W * 0.8, my = H * 0.17;
    ctx.save(); ctx.shadowColor = 'rgba(255,240,200,.6)'; ctx.shadowBlur = 40 * s;
    circle(mx, my, 34 * s, pal.moon); ctx.restore();
    circle(mx + 12 * s, my - 6 * s, 30 * s, pal.moonCut);
  }
  function drawCity(list, par, base, color, winColor) {
    var off = (dist * par) % 3000;
    ctx.fillStyle = color;
    for (var pass = 0; pass < 2; pass++) {
      for (var i = 0; i < list.length; i++) {
        var b = list[i];
        var x = (b.x - off + pass * 3000) * s;
        if (x > W || x + b.w * s < 0) continue;
        ctx.fillRect(x, (base - b.h) * s, b.w * s, b.h * s + 2);
        ctx.fillStyle = winColor;
        for (var wy = base - b.h + 12; wy < base - 10; wy += 22) {
          for (var wx = 8; wx < b.w - 10; wx += 18) {
            if (((wx * 13 + wy * 7 + b.win * 100) | 0) % 3 === 0) ctx.fillRect(x + wx * s, wy * s, 7 * s, 9 * s);
          }
        }
        ctx.fillStyle = color;
        // comignoli e antenne sui tetti, a seconda dell'edificio
        var topY = (base - b.h) * s;
        if (b.win > 0.62) ctx.fillRect(x + b.w * s * 0.68, topY - 16 * s, 10 * s, 16 * s);
        else if (b.win < 0.3) {
          ctx.fillRect(x + b.w * s * 0.5, topY - 30 * s, 2.4 * s, 30 * s);
          ctx.fillRect(x + b.w * s * 0.5 - 7 * s, topY - 24 * s, 16 * s, 2 * s);
        }
      }
    }
  }
  function drawPipe(p) {
    var x = p.x * s, w = p.w * s;
    var by = p.bot * s, bh = (WH - 58) * s - by;
    ctx.fillStyle = '#7a3b2e'; ctx.fillRect(x, by, w, bh);
    ctx.fillStyle = 'rgba(0,0,0,.18)';
    var rowI = 0;
    for (var yy = by + 14 * s; yy < by + bh; yy += 14 * s, rowI++) {
      ctx.fillRect(x, yy, w, 2 * s);
      for (var jx = x + (rowI % 2 ? 12 : 26) * s; jx < x + w - 4 * s; jx += 28 * s)
        ctx.fillRect(jx, yy - 12 * s, 2 * s, 12 * s);
    }
    ctx.fillStyle = 'rgba(0,0,0,.16)'; ctx.fillRect(x + w - 10 * s, by, 10 * s, bh);
    ctx.fillStyle = 'rgba(255,220,180,.14)'; ctx.fillRect(x, by, 7 * s, bh);
    ctx.fillStyle = '#8f4a3a'; ctx.fillRect(x - 6 * s, by, w + 12 * s, 16 * s);
    ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(x - 6 * s, by, w + 12 * s, 4 * s);
    var th = p.top * s;
    ctx.fillStyle = '#2b2f4a';
    ctx.fillRect(x + w * 0.2, 0, 5 * s, Math.max(0, th - 30 * s));
    ctx.fillRect(x + w * 0.8 - 5 * s, 0, 5 * s, Math.max(0, th - 30 * s));
    ctx.save(); ctx.shadowColor = p.sign; ctx.shadowBlur = 18 * s;
    rr(x - 4 * s, th - 34 * s, w + 8 * s, 34 * s, 8 * s);
    ctx.fillStyle = '#1a1d33'; ctx.fill();
    ctx.lineWidth = 3 * s; ctx.strokeStyle = p.sign; ctx.stroke(); ctx.restore();
    ctx.globalAlpha = 0.85;
    for (var i = 0; i < 3; i++) circle(x + w * (0.25 + i * 0.25), th - 17 * s, 4 * s, p.sign);
    ctx.globalAlpha = 1;
  }
  function drawFish(f) {
    var x = f.x * s, y = (f.y + Math.sin(time * 4 + f.x) * 6) * s;
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    ctx.shadowColor = '#7ee8ff'; ctx.shadowBlur = 14;
    ctx.fillStyle = '#7ee8ff';
    ctx.beginPath(); ctx.ellipse(0, 0, 14, 8, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-10, 0); ctx.lineTo(-22, -8); ctx.lineTo(-22, 8); ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(20,80,110,.55)'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(1, -6); ctx.quadraticCurveTo(4, 0, 1, 6);
    ctx.moveTo(-6, -5); ctx.quadraticCurveTo(-3, 0, -6, 5); ctx.stroke();
    circle(7, -2, 2, '#14203a');
    ctx.restore();
  }
  function drawCat(x, y, rot, open, scale) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(rot * 0.6); ctx.scale(scale, scale);
    var ow = 34 + open * 8;
    ctx.strokeStyle = '#3a2a1a'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(4, -34); ctx.lineTo(4, 2); ctx.stroke();
    ctx.fillStyle = '#ffb347';
    ctx.beginPath(); ctx.moveTo(4 - ow, -30); ctx.quadraticCurveTo(4, -64 - open * 6, 4 + ow, -30);
    for (var i = 3; i >= 0; i--) ctx.quadraticCurveTo(4 - ow + (i + 0.5) * ow / 2, -24, 4 - ow + i * ow / 2, -30);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.25)';
    ctx.beginPath(); ctx.moveTo(4 - ow * 0.6, -36); ctx.quadraticCurveTo(4, -58, 4 + ow * 0.1, -50); ctx.lineTo(4 - ow * 0.4, -34); ctx.fill();
    ctx.strokeStyle = 'rgba(160,80,10,.5)'; ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (var pi = -1; pi <= 1; pi++) { ctx.moveTo(4, -58 - open * 6); ctx.quadraticCurveTo(4 + pi * ow * 0.55, -46, 4 + pi * ow * 0.82, -28); }
    ctx.stroke();
    // sciarpa rosa che svolazza dietro il corpo
    ctx.strokeStyle = '#ff6b8b'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(0, 8);
    ctx.quadraticCurveTo(-14, 14 + (reduced ? 0 : Math.sin(time * 9) * 3), -24, 10 + (reduced ? 0 : Math.cos(time * 7) * 4));
    ctx.stroke();
    ctx.strokeStyle = '#3d3d52'; ctx.lineWidth = 6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-14, 10);
    ctx.quadraticCurveTo(-30, 4 + (reduced ? 0 : Math.sin(time * 8) * 6), -26, -10); ctx.stroke();
    ctx.fillStyle = '#3d3d52';
    ctx.beginPath(); ctx.ellipse(-2, 10, 16, 12, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(10, -2, 13, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.moveTo(1, -10); ctx.lineTo(3, -22); ctx.lineTo(10, -13); ctx.fill();
    ctx.beginPath(); ctx.moveTo(12, -13); ctx.lineTo(20, -21); ctx.lineTo(21, -8); ctx.fill();
    ctx.beginPath(); ctx.ellipse(5, 0, 4, 6, 0, 0, 7); ctx.fill();
    circle(9, -3, 3.4, '#d8ff6b'); circle(17, -3, 3.4, '#d8ff6b');
    ctx.fillStyle = '#111'; ctx.fillRect(8.4, -6, 1.4, 6); ctx.fillRect(16.4, -6, 1.4, 6);
    circle(14, 3, 1.6, '#ff9fb0');
    ctx.restore();
  }
  function draw() {
    layout();
    var pal = palette();
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (shake > 0) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    drawSky(pal);
    drawCity(cityFar, 0.2, WH - 40, pal.far, pal.winFar);
    drawCity(cityNear, 0.5, WH - 40, pal.near, pal.winNear);
    var i;
    if (state !== 'menu') {
      for (i = 0; i < pipes.length; i++) drawPipe(pipes[i]);
      for (i = 0; i < fish.length; i++) if (!fish[i].got) drawFish(fish[i]);
      // next-gap markers: dashed brackets on the gap edges ahead
      var next = null;
      for (i = 0; i < pipes.length; i++) if (!pipes[i].passed && pipes[i].x + pipes[i].w > cat.x) { next = pipes[i]; break; }
      if (next && started && !dead) {
        ctx.save();
        ctx.strokeStyle = isDark() ? 'rgba(255,255,255,.75)' : 'rgba(28,36,64,.75)';
        ctx.lineWidth = Math.max(2, 3 * s); ctx.setLineDash([8 * s, 7 * s]);
        ctx.beginPath();
        ctx.moveTo((next.x - 64) * s, next.top * s); ctx.lineTo((next.x + next.w + 14) * s, next.top * s);
        ctx.moveTo((next.x - 64) * s, next.bot * s); ctx.lineTo((next.x + next.w + 14) * s, next.bot * s);
        ctx.stroke(); ctx.restore();
      }
    }
    var roofOff = (dist % 80) * s;
    ctx.fillStyle = pal.roof; ctx.fillRect(-20, (WH - 58) * s, W + 40, 58 * s + 2);
    ctx.fillStyle = pal.roofTop;
    for (var x = -roofOff; x < W; x += 80 * s) {
      ctx.beginPath();
      ctx.moveTo(x, (WH - 58) * s); ctx.lineTo(x + 40 * s, (WH - 70) * s); ctx.lineTo(x + 80 * s, (WH - 58) * s);
      ctx.fill();
    }
    // tegole e pozzanghere che riflettono le luci sui tetti
    ctx.strokeStyle = isDark() ? 'rgba(120,140,220,.18)' : 'rgba(255,255,255,.22)';
    ctx.lineWidth = Math.max(1, 1.6 * s);
    ctx.beginPath();
    for (var tx = -roofOff; tx < W; tx += 40 * s) { ctx.moveTo(tx, (WH - 40) * s); ctx.lineTo(tx + 20 * s, (WH - 52) * s); }
    ctx.stroke();
    ctx.fillStyle = isDark() ? 'rgba(255,214,120,.13)' : 'rgba(255,255,255,.28)';
    for (var px2 = -roofOff; px2 < W; px2 += 160 * s) {
      ctx.beginPath(); ctx.ellipse(px2 + 52 * s, (WH - 22) * s, 30 * s, 5 * s, 0, 0, 7); ctx.fill();
    }
    ctx.strokeStyle = pal.rain; ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (i = 0; i < rain.length; i++) {
      var r = rain[i], rx = r.x * W, ry = r.y * H;
      ctx.moveTo(rx, ry); ctx.lineTo(rx - r.l * 0.3, ry + r.l);
    }
    ctx.stroke();

    if (state === 'menu') {
      drawCat(W * 0.5, H * 0.3 + Math.sin(time * 3) * 8, 0, 0.5, s * 1.4);
      return;
    }
    drawCat(cat.x * s, cat.y * s, cat.rot, cat.open, s);
    for (i = 0; i < bursts.length; i++) {
      var p = bursts[i];
      ctx.globalAlpha = Math.max(0, 1 - p.t / p.life);
      circle(p.x * s, p.y * s, p.size * s, p.color);
    }
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (i = 0; i < floats.length; i++) {
      ctx.globalAlpha = Math.max(0, 1 - floats[i].t / 0.9);
      ctx.font = '900 ' + Math.max(16, 22 * s) + 'px system-ui, sans-serif';
      ctx.fillStyle = '#2aa8c9';
      ctx.fillText(floats[i].text, floats[i].x * s, floats[i].y * s);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
    if (!started && !dead && state === 'play') {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = '700 ' + Math.max(15, 18 * s) + 'px system-ui, sans-serif';
      ctx.fillStyle = isDark() ? 'rgba(255,255,255,.9)' : 'rgba(28,36,64,.9)';
      ctx.fillText('Tap, click or press Space to fly', W / 2, H * 0.68);
      ctx.restore();
    }
  }

  // ── flow ──────────────────────────────────────────────────────
  function updateHud() {
    sbScore.textContent = points();
    hudModeName.textContent = M().name + (mode === 2 ? ' ×1.5' : '');
    hudModeSub.textContent = 'Best ' + Math.max(best(), points()) +
      ' · ' + gaps + (gaps === 1 ? ' gap' : ' gaps') + ' · ' + fishGot + ' fish';
  }
  function showPlayUI(on) {
    hudMode.classList.toggle('hidden', !on);
    scoreEl.classList.toggle('hidden', !on);
    btnPause.classList.toggle('hidden', !on);
  }
  function enterPlay() {
    state = 'play';
    startEl.classList.add('hidden');
    overlay.classList.add('hidden');
    showPlayUI(true);
    updateHud();
  }
  function startGame(m, seed) {
    mode = clamp(m | 0, 0, 2);
    storeSet('mode', mode);
    storeDel('save');
    prep(seed);
    resetWorld();
    enterPlay();
    announce(M().name + '. Tap, click or press Space to lift the umbrella.');
  }
  function toMenu() {
    state = 'menu';
    overlay.classList.add('hidden');
    showPlayUI(false);
    startEl.classList.remove('hidden');
    prep(7);
    resetWorld();
    refreshStart();
  }
  function statsHtml() {
    return '<div class="ov-stat"><b>' + points() + '</b><span>Score</span></div>' +
      '<div class="ov-stat"><b>' + gaps + '</b><span>Gaps</span></div>' +
      '<div class="ov-stat"><b>' + fishGot + '</b><span>Fish</span></div>' +
      '<div class="ov-stat"><b>' + best() + '</b><span>Best</span></div>';
  }
  function pause() {
    if (state !== 'play' || dead) return;
    state = 'pause';
    save();
    $('ov-title').textContent = 'Paused';
    $('ov-name').textContent = 'Umbrella Cat';
    $('ov-text').textContent = 'The rain waits for no cat — except now. Score ' + points() +
      ' in ' + M().name + ', ' + gaps + (gaps === 1 ? ' gap' : ' gaps') + ' and ' +
      fishGot + (fishGot === 1 ? ' fish' : ' fish') + ' so far.';
    $('ov-stats').innerHTML = statsHtml();
    $('ov-primary').textContent = 'Resume';
    $('ov-restart').classList.remove('hidden');
    overlay.classList.remove('hidden');
    $('ov-primary').focus();
  }
  function resume() {
    btnPause.classList.remove('hidden');
    if (state !== 'pause') return;
    state = 'play';
    overlay.classList.add('hidden');
    announce('Resumed. Score ' + points() + '.');
  }
  var CRASH_TEXT = {
    chimney: 'You clipped a brick chimney. Aim for the middle of the dashed gap and tap in a steady rhythm.',
    sign: 'You bumped a neon sign. Let gravity pull you down a little before the next lift.',
    roofs: 'You landed on the rooftops. Tap sooner — one lift raises the cat about a gap-height.',
    sky: 'You floated into the sky. Ease off the taps near the top; the signs hang low up there.'
  };
  function showOver(rec) {
    state = 'over'; overAt = Date.now();
    showPlayUI(false);
    $('ov-title').textContent = rec && points() > 0 ? 'New record!' : 'Splash!';
    $('ov-name').textContent = 'Umbrella Cat';
    $('ov-text').textContent = (CRASH_TEXT[crashWhy] || 'The flight ends in the rain.') +
      ' Score ' + points() + ' in ' + M().name + '.';
    $('ov-stats').innerHTML = statsHtml();
    $('ov-primary').textContent = 'Fly again';
    $('ov-restart').classList.add('hidden');
    overlay.classList.remove('hidden');
    announce('Flight over. ' + (CRASH_TEXT[crashWhy] || '') + ' Score ' + points() + ', best ' + best() + '.');
    $('ov-primary').focus();
  }

  // ── save / continue ───────────────────────────────────────────
  function save() {
    if (state !== 'play' && state !== 'pause') return;
    if (!started || dead) return;
    storeSet('save', {
      v: 1, mode: mode, raw: raw, gaps: gaps, fishGot: fishGot, dist: dist,
      catY: cat.y, catVy: cat.vy, pipes: pipes, fish: fish,
      nextPipe: nextPipe, rngState: rngState, lastMile: lastMile
    });
  }
  function loadSave() {
    var sv = storeGet('save', null);
    if (!sv || sv.v !== 1 || !sv.pipes) return false;
    mode = clamp(sv.mode | 0, 0, 2);
    prep(99);
    resetWorld();
    raw = sv.raw | 0; gaps = sv.gaps | 0; fishGot = sv.fishGot | 0;
    dist = sv.dist || 0; lastMile = sv.lastMile | 0;
    cat.y = clamp(sv.catY, 40, WH - 100); cat.vy = sv.catVy || 0;
    cat.rot = clamp(cat.vy / 900, -0.45, 0.9);
    pipes = sv.pipes; fish = sv.fish || [];
    nextPipe = sv.nextPipe; rngState = sv.rngState | 0;
    started = true;
    return true;
  }
  function refreshContinue() {
    var sv = storeGet('save', null);
    var btn = $('btn-continue');
    if (sv && sv.v === 1 && sv.raw >= 0) {
      var m = MODES[clamp(sv.mode | 0, 0, 2)];
      btn.textContent = 'Continue ' + m.name + ' — score ' + Math.round(sv.raw * m.mult);
      btn.classList.remove('hidden');
    } else btn.classList.add('hidden');
  }

  // ── main loop: fixed-step simulation, render each frame ──────
  var lastT = 0, acc = 0, saveTick = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (t - lastT) / 1000 || 0);
    lastT = t;
    if (state === 'play' || state === 'menu') {
      acc += dt;
      var n = 0;
      while (acc >= STEP && n < 24) { update(STEP); acc -= STEP; n++; }
      if (n === 24) acc = 0;
      if (state === 'play') {
        saveTick += dt;
        if (saveTick > 2) { saveTick = 0; save(); }
      }
    } else acc = 0;
    draw();
  }

  // ── input ─────────────────────────────────────────────────────
  window.addEventListener('keydown', function (e) {
    if (e.code === 'Space' || e.code === 'ArrowUp') e.preventDefault();
    if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
      if (e.code === 'Escape' && fsElement()) return; // Esc esce dal fullscreen, niente pausa
      if (state === 'play') pause();
      else if (state === 'pause') resume();
      return;
    }
    if (e.code === 'KeyM' && !e.repeat) { toggleSound(); return; }
    if (state === 'play' && !e.repeat &&
        (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW')) {
      audio(); flap();
    } else if (state === 'menu' && (e.code === 'Enter' || e.code === 'Space') &&
        document.activeElement && document.activeElement.tagName !== 'BUTTON') {
      e.preventDefault(); audio(); startGame(mode);
    }
  });
  window.addEventListener('blur', function () { if (state === 'play') pause(); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state === 'play') pause();
  });
  canvas.addEventListener('pointerdown', function (e) {
    if (state !== 'play') return;
    e.preventDefault();
    audio();
    flap();
  });

  // ── start screen ──────────────────────────────────────────────
  function refreshStart() {
    for (var i = 0; i < 3; i++) $('mode-' + i).setAttribute('aria-pressed', i === mode ? 'true' : 'false');
    $('btn-play').textContent = 'Fly — ' + M().name;
    var g = storeGet('best-gentle', 0) || 0, c = storeGet('best', 0) || 0, t = storeGet('best-turbo', 0) || 0;
    var played = storeGet('played', 0) || 0;
    $('record').textContent =
      'Best — Gentle ' + g + ' · Classic ' + c + ' · Turbo ' + t + ' pts' +
      (played ? ' · ' + played + (played === 1 ? ' flight' : ' flights') : '');
    refreshContinue();
  }
  for (var mi = 0; mi < 3; mi++) {
    (function (i) {
      $('mode-' + i).addEventListener('click', function () {
        mode = i; storeSet('mode', mode); sfx.click(); refreshStart();
      });
    })(mi);
  }
  $('btn-play').addEventListener('click', function () { audio(); sfx.click(); this.blur(); startGame(mode); });
  $('btn-continue').addEventListener('click', function () {
    audio(); sfx.click();
    if (loadSave()) { enterPlay(); announce('Flight resumed at score ' + points() + '. Tap to lift.'); }
    else { storeDel('save'); refreshContinue(); }
  });
  btnPause.addEventListener('click', function () {
    btnPause.blur();
    if (state === 'play') pause(); else if (state === 'pause') resume();
  });
  var soundBtn = $('btn-sound');
  function refreshSound() {
    soundBtn.setAttribute('aria-pressed', muted ? 'false' : 'true');
    soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }
  function toggleSound() {
    muted = !muted; storeSet('muted', muted);
    if (master) master.gain.value = muted ? 0 : 0.5;
    refreshSound();
    if (!muted) sfx.click();
  }
  soundBtn.addEventListener('click', function () { soundBtn.blur(); toggleSound(); });
  $('ov-primary').addEventListener('click', function () {
    audio(); sfx.click();
    if (state === 'pause') resume();
    else if (state === 'over') startGame(mode);
  });
  $('ov-restart').addEventListener('click', function () {
    audio(); sfx.click();
    if (state === 'pause') startGame(mode);
  });
  $('ov-secondary').addEventListener('click', function () { sfx.click(); toMenu(); });


  // ── fullscreen: pulsante rosso dentro il gioco, anche in menu ──
  // Safari iPhone non ha il fullscreen degli elementi: pulsante nascosto.
  // Se la richiesta viene rifiutata (iframe senza allowfullscreen) si nasconde.
  var btnFs = $('btn-fullscreen');
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function () {
    audio(); sfx.click(); btnFs.blur();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });

  // ── deterministic scenes for screenshots / tests ─────────────
  function arrange(n) {
    startGame(n === 2 ? 2 : 1, 1234 + n * 777);
    started = true;
    raw = [7, 23, 14][n] || 7;
    gaps = raw - 2; fishGot = 1;
    dist = raw * 260;
    lastMile = Math.floor(raw / 10);
    var gapY = [300, 260, 340][n] || 300;
    pipes = [];
    var xs = [cat.x - 280, cat.x + 190, cat.x + 440, cat.x + 690];
    xs.forEach(function (x, i) {
      var g = gapFor(raw);
      var cy = gapY + (i % 2 ? -50 : 40) * (n === 1 ? 1.3 : 1);
      pipes.push({ x: x, w: 70, top: cy - g / 2, bot: cy + g / 2, passed: i === 0, sign: SIGNS[i] });
    });
    fish = [{ x: cat.x + 320, y: gapY - 30, got: false }];
    nextPipe = cat.x + 940;
    cat.y = gapY + 30;
    cat.vy = -430;
    cat.rot = clamp(cat.vy / 900, -0.45, 0.9);
    cat.open = 0.9;
    if (n === 2) burst(cat.x + 60, cat.y, ['#7ee8ff', '#ffffff'], 14, 120, 3, 1, 0);
    updateHud();
  }

  // ── boot ──────────────────────────────────────────────────────
  prep(7);
  resize();
  resetWorld();
  refreshStart();
  refreshSound();
  showPlayUI(false);
  requestAnimationFrame(frame);

  // small test/debug surface (also used by the screenshot recipe)
  window.__umbrellaCat = {
    state: function () {
      return {
        state: state, mode: mode, raw: raw, points: points(),
        gaps: gaps, fishGot: fishGot, started: started, dead: dead,
        crashWhy: crashWhy, speed: speed, dist: dist,
        cat: cat && { x: cat.x, y: cat.y, vy: cat.vy },
        pipes: pipes.length, fish: fish.length,
        gap: gapFor(raw), best: best()
      };
    },
    start: function (m, seed) { startGame(m == null ? mode : m, seed); },
    arrange: arrange,
    flap: flap, pause: pause, resume: resume, toMenu: toMenu,
    setCat: function (y, vy) { cat.y = y; cat.vy = vy || 0; },
    pipesList: function () { return pipes; },
    fishList: function () { return fish; },
    step: function (n) { for (var i = 0; i < (n || 1); i++) update(STEP); }
  };
})();
