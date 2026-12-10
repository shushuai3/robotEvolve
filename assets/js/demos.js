/* RobotEvolve — small interactive explainers for the Learn view.
   Each demo builds its own canvas and controls inside a container and cleans up after
   itself. They are illustrations, not simulations: the numbers are chosen to make the
   idea visible, and the captions say so. */

(function () {
  'use strict';

  var STILL = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var C = {
    bg: '#07100c', grid: 'rgba(255,255,255,.05)', ink: '#eaf3ee', ink2: '#a9bbb1',
    mint: '#6ee7b7', cyan: '#67e8f9', violet: '#a78bfa', amber: '#fbbf24', red: '#f87171', dim: 'rgba(255,255,255,.18)'
  };

  /* seeded random, so "new sample" is the only thing that changes a scene */
  function rng(seed) {
    var s = seed >>> 0 || 1;
    return function () { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return ((s >>> 0) % 100000) / 100000; };
  }
  function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(6.283 * r()); }

  function el(tag, cls, html) { var n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }

  /* A demo shell: dark stage with a canvas, a control row, a caption. */
  function shell(root, W, H, caption) {
    var box = el('div', 'demo');
    var stage = el('div', 'demo-stage');
    var cv = document.createElement('canvas');
    stage.appendChild(cv);
    var ctl = el('div', 'demo-ctl');
    box.appendChild(stage); box.appendChild(ctl);
    if (caption) box.appendChild(el('div', 'demo-cap', caption));
    root.appendChild(box);
    var ctx = cv.getContext('2d');
    var api = { box: box, ctl: ctl, cv: cv, ctx: ctx, W: W, H: H, s: 1 };
    api.fit = function () {
      var w = stage.clientWidth || W, dpr = Math.min(2, window.devicePixelRatio || 1);
      api.s = w / W;
      cv.width = Math.round(w * dpr); cv.height = Math.round(H * api.s * dpr);
      cv.style.height = (H * api.s) + 'px';
      ctx.setTransform(dpr * api.s, 0, 0, dpr * api.s, 0, 0);
    };
    api.clear = function () {
      ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = C.grid; ctx.lineWidth = 1;
      for (var x = 0; x < W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
      for (var y = 0; y < H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    };
    api.text = function (s, x, y, col, size, weight, align) {
      ctx.font = (weight || 600) + ' ' + (size || 12) + 'px Inter, system-ui, sans-serif';
      ctx.fillStyle = col || C.ink2; ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(s, x, y);
    };
    return api;
  }

  function range(ctl, label, min, max, step, val, onInput) {
    var lab = el('label', null, '<span>' + label + '</span>');
    var inp = document.createElement('input');
    inp.type = 'range'; inp.min = min; inp.max = max; inp.step = step; inp.value = val;
    var out = el('span', 'val');
    lab.appendChild(inp); lab.appendChild(out);
    ctl.appendChild(lab);
    inp.addEventListener('input', function () { onInput(+inp.value, out); });
    return { inp: inp, out: out, set: function (v) { inp.value = v; onInput(+v, out); } };
  }
  function seg(ctl, options, val, onPick) {
    var g = el('div', 'seg');
    options.forEach(function (o) {
      var b = el('button', null, o[1]);
      b.type = 'button'; b.dataset.v = o[0];
      b.setAttribute('aria-pressed', String(o[0] === val));
      b.addEventListener('click', function () {
        g.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        onPick(o[0]);
      });
      g.appendChild(b);
    });
    ctl.appendChild(g);
    return g;
  }
  function button(ctl, label, onClick) {
    var b = el('button', 'btn', label); b.type = 'button';
    b.addEventListener('click', onClick); ctl.appendChild(b); return b;
  }
  function animate(dur, step, done) {
    if (STILL) { step(1); if (done) done(); return function () {}; }
    var t0 = performance.now(), id = 0, live = true;
    (function tick(t) {
      if (!live) return;
      var k = Math.min(1, (t - t0) / dur);
      step(k);
      if (k < 1) id = requestAnimationFrame(tick); else if (done) done();
    })(t0);
    return function () { live = false; cancelAnimationFrame(id); };
  }

  /* ------------------------------------------------------------ diffusion */
  function diffusion(root) {
    var D = shell(root, 760, 360,
      'Illustration. The gripper (left) must reach the cup (right) around a bowl. Real demonstrations go over or under, and both are correct. ' +
      'A model that predicts the average (dashed) goes straight through the bowl. Denoising commits to one of the good paths.');
    var ctx = D.ctx, N = 40, seed = 7, mode = 'diffusion', t = 0, stop = null;
    var A = { x: 70, y: 180 }, B = { x: 690, y: 180 }, bowl = { x: 380, y: 180, r: 62 };
    var clean = [], noise = [], jit = [];
    function sample() {
      var r = rng(seed), up = r() < 0.5 ? -1 : 1, lift = 120 + r() * 40;
      clean = []; noise = []; jit = [];
      for (var i = 0; i < N; i++) {
        var u = i / (N - 1);
        var y = A.y + up * lift * Math.pow(Math.sin(Math.PI * u), 1.3);
        clean.push({ x: A.x + (B.x - A.x) * u, y: y });
        noise.push({ x: 40 + r() * 680, y: 30 + r() * 300 });
        jit.push({ x: gauss(r), y: gauss(r) });
      }
    }
    function at(i) {
      var c = clean[i], n = noise[i];
      if (mode === 'flow') {
        // flow matching: a straight line from noise to data
        return { x: n.x + (c.x - n.x) * t, y: n.y + (c.y - n.y) * t };
      }
      // diffusion: signal fades in along a curved schedule, with fresh noise each step
      var a = Math.sin(t * Math.PI / 2), s = Math.sqrt(1 - a * a);
      var wob = s * 26;
      return { x: c.x * a + n.x * s * (1 - a) + c.x * (1 - a) * a + jit[i].x * wob, y: c.y * a + n.y * s * (1 - a) + c.y * (1 - a) * a + jit[i].y * wob };
    }
    function draw() {
      D.clear();
      // the average-of-modes trap
      ctx.setLineDash([6, 6]); ctx.strokeStyle = 'rgba(248,113,113,.65)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke(); ctx.setLineDash([]);
      D.text('average of both demos → hits the bowl', bowl.x, bowl.y + bowl.r + 22, C.red, 11.5, 600, 'center');
      // bowl
      ctx.fillStyle = 'rgba(251,191,36,.16)'; ctx.strokeStyle = C.amber; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(bowl.x, bowl.y, bowl.r, 0, 6.283); ctx.fill(); ctx.stroke();
      D.text('bowl', bowl.x, bowl.y, C.amber, 13, 700, 'center');
      // path
      var P = []; for (var i = 0; i < N; i++) P.push(at(i));
      ctx.strokeStyle = t > 0.97 ? C.mint : C.cyan; ctx.lineWidth = 2.5; ctx.globalAlpha = 0.35 + 0.65 * t;
      ctx.beginPath(); P.forEach(function (p, k) { k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }); ctx.stroke();
      ctx.globalAlpha = 1;
      P.forEach(function (p) { ctx.fillStyle = t > 0.97 ? C.mint : C.cyan; ctx.beginPath(); ctx.arc(p.x, p.y, 3, 0, 6.283); ctx.fill(); });
      // endpoints
      ctx.fillStyle = C.violet; ctx.beginPath(); ctx.arc(A.x, A.y, 10, 0, 6.283); ctx.fill();
      D.text('gripper', A.x, A.y - 22, C.ink, 12, 700, 'center');
      ctx.fillStyle = C.mint; ctx.fillRect(B.x - 12, B.y - 14, 24, 28);
      D.text('cup', B.x, B.y - 28, C.ink, 12, 700, 'center');
      var steps = mode === 'flow' ? 10 : 50;
      D.text((mode === 'flow' ? 'Flow matching' : 'Diffusion') + ' · step ' + Math.round(t * steps) + ' of ' + steps,
        20, 24, C.ink, 13, 700);
      D.text(t < 0.05 ? 'pure noise' : t > 0.97 ? 'clean trajectory ✓' : 'removing noise…', 20, 44, C.ink2, 12, 500);
    }
    var slider = range(D.ctl, 'Denoise', 0, 1, 0.01, 0, function (v, out) {
      t = v; out.textContent = Math.round(v * 100) + '%'; draw();
    });
    seg(D.ctl, [['diffusion', 'Diffusion'], ['flow', 'Flow matching']], mode, function (m) { mode = m; draw(); });
    button(D.ctl, '▶ Play', function () {
      if (stop) stop();
      stop = animate(mode === 'flow' ? 1100 : 2600, function (k) { slider.set(k); });
    });
    button(D.ctl, 'New sample', function () { seed++; sample(); slider.set(0); });
    sample(); D.fit(); slider.set(0);
    window.addEventListener('resize', function () { D.fit(); draw(); });
  }

  /* ------------------------------------------------------------- chunking */
  function chunking(root) {
    var D = shell(root, 760, 330,
      'Illustration. The robot should trace the dashed curve. One step at a time, small errors and hesitations pile up and the hand wobbles. ' +
      'Planning chunks of many steps commits to smooth motions, and errors are corrected only at chunk boundaries.');
    var ctx = D.ctx, L = 1, seed = 3, trace = [], k = 0, stop = null, M = 220;
    function target(i) { var u = i / (M - 1); return { x: 60 + u * 640, y: 165 + Math.sin(u * 6.283 * 1.5) * 85 }; }
    function run() {
      var r = rng(seed * 101 + L), h = target(0), out = [h], bias = { x: 0, y: 0 }, start = 0, off = { x: 0, y: 0 };
      for (var i = 1; i < M; i++) {
        var p0 = target(i - 1), p1 = target(i);
        if ((i - 1) % L === 0) {
          // a new decision: observe where we are, plan the next chunk from here
          start = i - 1; off = { x: h.x - p0.x, y: h.y - p0.y };
          bias = { x: gauss(r) * 2.2, y: gauss(r) * 2.2 };
          if (L === 1 && r() < 0.06) bias = { x: -(p1.x - p0.x), y: -(p1.y - p0.y) };   // a demonstrator's hesitation
        }
        var j = i - start, decay = Math.max(0, 1 - j / Math.max(L, 1));
        if (L === 1) {
          h = { x: h.x + (p1.x - p0.x) + bias.x - off.x * 0.12, y: h.y + (p1.y - p0.y) + bias.y - off.y * 0.12 };
        } else {
          // within a chunk the motion is smooth: an offset that fades, plus one gentle bias
          h = { x: p1.x + off.x * decay + bias.x * j * 0.25, y: p1.y + off.y * decay + bias.y * j * 0.25 };
        }
        out.push(h);
      }
      return out;
    }
    function wobble(P) {
      var s = 0; for (var i = 2; i < P.length; i++) s += Math.hypot(P[i].x - 2 * P[i - 1].x + P[i - 2].x, P[i].y - 2 * P[i - 1].y + P[i - 2].y);
      return s / P.length;
    }
    function draw() {
      D.clear();
      ctx.setLineDash([5, 6]); ctx.strokeStyle = C.dim; ctx.lineWidth = 2;
      ctx.beginPath(); for (var i = 0; i < M; i++) { var p = target(i); i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); } ctx.stroke();
      ctx.setLineDash([]);
      var n = Math.max(1, Math.round(k * (M - 1)));
      ctx.lineWidth = 3; ctx.lineJoin = 'round';
      for (var c = 0; c < n; c += L) {
        ctx.strokeStyle = (Math.floor(c / L) % 2) ? C.cyan : C.mint;
        ctx.beginPath();
        for (var j = c; j <= Math.min(n, c + L); j++) { var q = trace[j]; j === c ? ctx.moveTo(q.x, q.y) : ctx.lineTo(q.x, q.y); }
        ctx.stroke();
        if (L > 1) { var s = trace[c]; ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(s.x, s.y, 2.5, 0, 6.283); ctx.fill(); }
      }
      var h = trace[n]; ctx.fillStyle = C.violet; ctx.beginPath(); ctx.arc(h.x, h.y, 8, 0, 6.283); ctx.fill();
      var decisions = Math.ceil((M - 1) / L), w = wobble(trace.slice(0, n + 1));
      D.text(L === 1 ? 'One step at a time' : 'Chunks of ' + L + ' steps', 20, 24, C.ink, 13, 700);
      D.text(decisions + ' decisions · wobble ' + w.toFixed(2), 20, 44, C.ink2, 12, 500);
      if (L > 1) D.text('alternating colours = separate chunks · dots = re-planning points', 20, 310, C.ink2, 11, 500);
    }
    function play() {
      trace = run();
      if (stop) stop();
      stop = animate(2200, function (x) { k = x; draw(); });
    }
    range(D.ctl, 'Chunk length', 1, 50, 1, 1, function (v, out) { L = v; out.textContent = v === 1 ? '1 step' : v + ' steps'; trace = run(); k = 1; draw(); });
    button(D.ctl, '▶ Replay', play);
    button(D.ctl, 'New demo', function () { seed++; play(); });
    D.ctl.querySelector('.val').textContent = '1 step';
    D.fit(); trace = run(); k = 1; draw();
    window.addEventListener('resize', function () { D.fit(); draw(); });
  }

  /* ---------------------------------------------------------- world model */
  function worldmodel(root) {
    var D = shell(root, 760, 380,
      'Illustration. The robot must slide the block into the green zone without pushing it off the table. ' +
      'Before acting, it imagines each push with a learned model of friction and picks the one whose imagined ending is best. Then it acts for real.');
    var ctx = D.ctx, seed = 2, goal, mu, x0 = 90, edge = 690, pushes = [['gentle', 3.2], ['medium', 4.6], ['hard', 6.2]];
    var phase = 'idle', chosen = -1, realK = 0, imagK = 0, stop = null, slip = 0;
    function scene() {
      var r = rng(seed * 17);
      goal = 360 + r() * 240; mu = 0.022 + r() * 0.03; slip = gauss(r) * 0.04;
    }
    function endOf(v, m) { return Math.min(edge + 60, x0 + v * v / (2 * m)); }
    function posAt(v, m, k) {   // position after fraction k of the slide
      var T = v / m, t = T * k; return Math.min(edge + 60, x0 + v * t - 0.5 * m * t * t);
    }
    function verdict(x) { return x > edge ? 'falls off ✗' : Math.abs(x - goal) < 34 ? 'in the zone ✓' : x < goal ? 'stops short' : 'overshoots'; }
    function table(y, scale, alpha) {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#1b2a22'; ctx.fillRect(40, y, (edge - 40), 10 * scale);
      ctx.fillStyle = 'rgba(110,231,183,.22)'; ctx.fillRect(goal - 34, y - 26 * scale, 68, 26 * scale);
      ctx.strokeStyle = C.mint; ctx.lineWidth = 1.5; ctx.strokeRect(goal - 34, y - 26 * scale, 68, 26 * scale);
      ctx.globalAlpha = 1;
    }
    function block(x, y, s, col, a) {
      ctx.globalAlpha = a == null ? 1 : a; ctx.fillStyle = col; var w = 26 * s;
      var drop = x > edge ? (x - edge) * 1.6 : 0;
      ctx.fillRect(x - w / 2, y - w + drop, w, w); ctx.globalAlpha = 1;
    }
    function draw() {
      D.clear();
      D.text('The real world', 20, 24, C.ink, 13, 700);
      D.text('table friction ' + (mu < 0.032 ? 'low (slippery)' : mu < 0.042 ? 'medium' : 'high'), 20, 44, C.ink2, 12, 500);
      table(130, 1, 1);
      // robot pusher
      ctx.fillStyle = C.violet; ctx.fillRect(x0 - 40, 92, 14, 38);
      var bx = x0;
      if (chosen >= 0 && phase !== 'imagine') bx = posAt(pushes[chosen][1], mu * (1 + slip), realK);
      block(bx, 130, 1, C.amber);
      if (phase === 'done') D.text('Real result: ' + verdict(bx), 740, 24, Math.abs(bx - goal) < 34 && bx <= edge ? C.mint : C.red, 13, 700, 'right');

      D.text('Imagined futures (world model)', 20, 186, C.ink, 13, 700);
      pushes.forEach(function (p, i) {
        var y = 236 + i * 50, ex = endOf(p[1], mu), good = Math.abs(ex - goal) < 34 && ex <= edge;
        table(y, 0.55, 0.6);
        D.text(p[0], 20, y - 6, C.ink2, 12, 600);
        var shown = phase === 'idle' ? 0 : imagK;
        for (var f = 0; f <= 4; f++) {
          var kk = f / 4; if (kk > shown + 1e-6) break;
          block(posAt(p[1], mu, kk), y, 0.55, i === chosen ? C.cyan : '#cbd5d1', 0.25 + 0.75 * kk);
        }
        if (shown >= 1) D.text(verdict(ex), 740, y - 6, good ? C.mint : C.red, 12, 700, 'right');
        if (i === chosen && shown >= 1) { ctx.strokeStyle = C.cyan; ctx.lineWidth = 1.5; ctx.strokeRect(14, y - 24, 732, 36); }
      });
    }
    function best() {
      var b = 0, bd = Infinity;
      pushes.forEach(function (p, i) { var e = endOf(p[1], mu), d = e > edge ? 1e6 : Math.abs(e - goal); if (d < bd) { bd = d; b = i; } });
      return b;
    }
    function imagine(then) {
      phase = 'imagine'; chosen = -1; realK = 0;
      if (stop) stop();
      stop = animate(1400, function (k) { imagK = k; draw(); }, function () { chosen = best(); draw(); if (then) then(); });
    }
    function act() {
      if (chosen < 0) { imagine(act); return; }
      phase = 'act';
      if (stop) stop();
      stop = animate(1300, function (k) { realK = k; draw(); }, function () { phase = 'done'; draw(); });
    }
    button(D.ctl, '1 · Imagine', function () { imagine(); });
    button(D.ctl, '2 · Act', act);
    button(D.ctl, 'New table', function () { seed++; scene(); phase = 'idle'; chosen = -1; imagK = 0; realK = 0; draw(); });
    D.ctl.appendChild(el('span', null, 'The real table is a little different from the model, which is why real results sometimes miss.'));
    scene(); D.fit(); draw();
    window.addEventListener('resize', function () { D.fit(); draw(); });
  }

  /* ------------------------------------------------------------------ VLA */
  function vla(root) {
    var D = shell(root, 760, 340,
      'Illustration. Pick an instruction. The image is split into patches and the words into tokens. The model attends to the patches that matter for the instruction and outputs a short chunk of arm motions.');
    var ctx = D.ctx, k = 0, stop = null, pick = 0;
    var objs = [
      { name: 'red cup', x: 150, y: 210, col: '#f87171', shape: 'cup' },
      { name: 'apple', x: 230, y: 150, col: '#a3e635', shape: 'ball' },
      { name: 'sponge', x: 95, y: 130, col: '#fbbf24', shape: 'box' }
    ];
    var asks = [['put the red cup in the sink', 0], ['pick up the apple', 1], ['grab the sponge', 2]];
    var sink = { x: 250, y: 255 };
    function scene(x, y, focus) {
      ctx.fillStyle = '#132019'; ctx.fillRect(x, y, 280, 230);
      ctx.strokeStyle = 'rgba(255,255,255,.12)'; ctx.strokeRect(x, y, 280, 230);
      // patch grid with attention
      for (var i = 0; i < 7; i++) for (var j = 0; j < 6; j++) {
        var px = x + i * 40, py = y + j * 38.3, o = objs[focus];
        var d = Math.hypot(px + 20 - (x + o.x - 20), py + 19 - (y + o.y - 40));
        var a = Math.max(0, 1 - d / 90) * Math.min(1, k * 2);
        if (a > 0.05) { ctx.fillStyle = 'rgba(103,232,249,' + (a * 0.35) + ')'; ctx.fillRect(px, py, 40, 38.3); }
        ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.strokeRect(px, py, 40, 38.3);
      }
      ctx.fillStyle = 'rgba(148,163,184,.25)'; ctx.fillRect(x + sink.x - 60, y + sink.y - 60, 80, 34);
      D.text('sink', x + sink.x - 20, y + sink.y - 43, C.ink2, 11, 600, 'center');
      objs.forEach(function (o) {
        ctx.fillStyle = o.col;
        var ox = x + o.x - 20, oy = y + o.y - 40;
        if (o.shape === 'ball') { ctx.beginPath(); ctx.arc(ox, oy, 12, 0, 6.283); ctx.fill(); }
        else if (o.shape === 'cup') ctx.fillRect(ox - 10, oy - 14, 20, 26);
        else ctx.fillRect(ox - 16, oy - 8, 32, 16);
      });
      D.text('camera image → patches', x, y - 12, C.ink2, 11.5, 600);
    }
    function draw() {
      D.clear();
      var o = objs[asks[pick][1]];
      scene(24, 48, asks[pick][1]);
      // tokens into the model
      var mx = 360, my = 60;
      ctx.fillStyle = 'rgba(167,139,250,.16)'; ctx.strokeStyle = C.violet; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(mx, my + 40, 170, 150, 14) : ctx.rect(mx, my + 40, 170, 150); ctx.fill(); ctx.stroke();
      D.text('Vision-language', mx + 85, my + 100, C.ink, 14, 800, 'center');
      D.text('model', mx + 85, my + 120, C.ink, 14, 800, 'center');
      D.text('knows cups, apples, sinks', mx + 85, my + 148, C.ink2, 11, 500, 'center');
      // word tokens
      var words = asks[pick][0].split(' ');
      var wx = mx;
      ctx.font = '600 11px Inter, system-ui, sans-serif';
      words.forEach(function (w, i) {
        var ww = ctx.measureText(w).width + 12, on = k > i / words.length * 0.5;
        ctx.fillStyle = on ? 'rgba(110,231,183,.22)' : 'rgba(255,255,255,.06)';
        ctx.fillRect(wx, my, ww, 22);
        D.text(w, wx + ww / 2, my + 11, on ? C.mint : C.ink2, 11, 600, 'center');
        wx += ww + 4;
      });
      D.text('instruction → tokens', mx, my - 14, C.ink2, 11.5, 600);
      // flows
      ctx.strokeStyle = 'rgba(103,232,249,.5)'; ctx.setLineDash([4, 5]);
      ctx.beginPath(); ctx.moveTo(304, 160); ctx.lineTo(mx, 160); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(mx + 60, my + 22); ctx.lineTo(mx + 60, my + 40); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(mx + 170, 160); ctx.lineTo(580, 160); ctx.stroke(); ctx.setLineDash([]);
      // action chunk
      D.text('action chunk', 588, 96, C.ink2, 11.5, 600);
      var ax = 588;
      for (var i = 0; i < 8; i++) {
        var on = k > 0.5 + i * 0.05;
        ctx.fillStyle = on ? 'rgba(251,191,36,.28)' : 'rgba(255,255,255,.05)';
        ctx.fillRect(ax + (i % 4) * 40, 112 + Math.floor(i / 4) * 34, 36, 28);
        if (on) D.text('Δ' + (i + 1), ax + (i % 4) * 40 + 18, 126 + Math.floor(i / 4) * 34, C.amber, 11, 700, 'center');
      }
      // arm moving in the scene
      var tx = 24 + o.x - 20, ty = 48 + o.y - 40, bx = 24 + 20, by = 48 + 220;
      var g = Math.max(0, (k - 0.6) / 0.4), hx = bx + (tx - bx) * g, hy = (by - 60) + (ty - (by - 60)) * g;
      ctx.strokeStyle = C.violet; ctx.lineWidth = 6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + 10, by - 60); ctx.lineTo(hx, hy); ctx.stroke();
      ctx.fillStyle = C.ink; ctx.beginPath(); ctx.arc(hx, hy, 5, 0, 6.283); ctx.fill();
      D.text(k >= 1 ? 'moving to the ' + o.name + ' ✓' : '', 588, 202, C.mint, 12.5, 700);
      D.text('8 small motions, sent to the arm', 588, 222, C.ink2, 11, 500);
    }
    function play() { if (stop) stop(); stop = animate(2400, function (x) { k = x; draw(); }); }
    seg(D.ctl, asks.map(function (a, i) { return [i, '“' + a[0] + '”']; }), 0, function (i) { pick = i; play(); });
    button(D.ctl, '▶ Replay', play);
    D.fit(); k = 1; draw();
    window.addEventListener('resize', function () { D.fit(); draw(); });
  }

  /* ------------------------------------------------------ static diagrams */
  var SVG = {
    ilrl:
      '<svg viewBox="0 0 760 260" role="img" aria-label="Imitation learning copies a demonstration and can drift; reinforcement learning tries many times and improves">' +
      '<rect width="760" height="260" rx="12" fill="#f6f7f5"/>' +
      '<text x="30" y="36" font-size="15" font-weight="800" fill="#101814">Imitation: copy the teacher</text>' +
      '<path d="M40 200 C 120 80, 220 80, 320 120" stroke="#0e8a5f" stroke-width="3" fill="none"/>' +
      '<path d="M40 200 C 120 90, 200 100, 260 150 S 330 200 340 210" stroke="#b03d5c" stroke-width="3" fill="none" stroke-dasharray="6 5"/>' +
      '<circle cx="320" cy="120" r="9" fill="#0e8a5f"/><text x="250" y="92" font-size="12" fill="#0e8a5f" font-weight="700">teacher\'s path</text>' +
      '<text x="200" y="232" font-size="12" fill="#b03d5c" font-weight="700">robot drifts off it…</text>' +
      '<line x1="380" y1="24" x2="380" y2="236" stroke="#e3e7e2" stroke-width="2"/>' +
      '<text x="410" y="36" font-size="15" font-weight="800" fill="#101814">Reinforcement: try, score, improve</text>' +
      '<g fill="none" stroke-width="2">' +
      '<path d="M420 200 C 480 220, 560 210, 600 230" stroke="#cbd3cb"/>' +
      '<path d="M420 200 C 470 120, 560 190, 640 200" stroke="#cbd3cb"/>' +
      '<path d="M420 200 C 480 110, 600 140, 680 140" stroke="#9aa59e"/>' +
      '<path d="M420 200 C 490 80, 620 90, 700 110" stroke="#6d5bd0" stroke-width="3"/></g>' +
      '<circle cx="700" cy="110" r="9" fill="#6d5bd0"/>' +
      '<text x="560" y="250" font-size="12" fill="#6d5bd0" font-weight="700">attempt 1 → attempt 4: reward ↑</text>' +
      '</svg>',
    sim2real:
      '<svg viewBox="0 0 760 240" role="img" aria-label="Many randomised simulated worlds train one policy that transfers to the real robot">' +
      '<rect width="760" height="240" rx="12" fill="#f6f7f5"/>' +
      (function () {
        var s = '', cols = ['#dbeafe', '#fde68a', '#fecaca', '#ddd6fe', '#bbf7d0', '#fbcfe8', '#e5e7eb', '#cffafe', '#fed7aa'];
        for (var i = 0; i < 9; i++) {
          var x = 30 + (i % 3) * 92, y = 34 + Math.floor(i / 3) * 64;
          s += '<rect x="' + x + '" y="' + y + '" width="84" height="56" rx="8" fill="' + cols[i] + '"/>' +
            '<rect x="' + (x + 30 + (i * 7) % 20) + '" y="' + (y + 22 + (i * 5) % 14) + '" width="16" height="16" rx="3" fill="#101814" opacity=".75"/>';
        }
        return s;
      })() +
      '<text x="30" y="24" font-size="13" font-weight="800" fill="#101814">Thousands of randomised simulations</text>' +
      '<path d="M320 120 H 420" stroke="#0e8a5f" stroke-width="3" marker-end="url(#ar)"/>' +
      '<defs><marker id="ar" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="#0e8a5f"/></marker></defs>' +
      '<rect x="430" y="80" width="110" height="80" rx="14" fill="#101814"/><text x="485" y="125" text-anchor="middle" font-size="14" font-weight="800" fill="#fff">one policy</text>' +
      '<path d="M545 120 H 610" stroke="#0e8a5f" stroke-width="3" marker-end="url(#ar)"/>' +
      '<rect x="620" y="60" width="116" height="120" rx="12" fill="#e5ece6" stroke="#0e8a5f" stroke-width="2"/>' +
      '<text x="678" y="128" text-anchor="middle" font-size="13" font-weight="800" fill="#0e8a5f">real world</text>' +
      '<text x="678" y="146" text-anchor="middle" font-size="11" fill="#48554e">"just another variation"</text>' +
      '</svg>',
    humanvideo:
      '<svg viewBox="0 0 760 230" role="img" aria-label="Human video becomes hand tracks or latent actions, which are mapped onto a robot">' +
      '<rect width="760" height="230" rx="12" fill="#f6f7f5"/>' +
      '<g>' +
      '<rect x="30" y="50" width="70" height="52" rx="6" fill="#ddd6fe"/><rect x="60" y="66" width="70" height="52" rx="6" fill="#c4b5fd"/><rect x="90" y="82" width="70" height="52" rx="6" fill="#a78bfa"/>' +
      '<text x="30" y="36" font-size="13" font-weight="800" fill="#101814">Billions of hours of people</text>' +
      '<text x="30" y="160" font-size="11.5" fill="#48554e">video: what happened,</text><text x="30" y="176" font-size="11.5" fill="#48554e">but no motor commands</text></g>' +
      '<path d="M180 108 H 250" stroke="#6d5bd0" stroke-width="3" marker-end="url(#ar2)"/>' +
      '<defs><marker id="ar2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="#6d5bd0"/></marker></defs>' +
      '<rect x="260" y="40" width="200" height="56" rx="10" fill="#fff" stroke="#e3e7e2"/><text x="360" y="64" text-anchor="middle" font-size="13" font-weight="700" fill="#101814">track hands in 3D</text><text x="360" y="82" text-anchor="middle" font-size="11" fill="#48554e">retarget to the gripper</text>' +
      '<rect x="260" y="120" width="200" height="56" rx="10" fill="#fff" stroke="#e3e7e2"/><text x="360" y="144" text-anchor="middle" font-size="13" font-weight="700" fill="#101814">invent latent actions</text><text x="360" y="162" text-anchor="middle" font-size="11" fill="#48554e">what changed between frames</text>' +
      '<path d="M470 108 H 540" stroke="#6d5bd0" stroke-width="3" marker-end="url(#ar2)"/>' +
      '<rect x="550" y="60" width="180" height="96" rx="14" fill="#101814"/><text x="640" y="104" text-anchor="middle" font-size="14" font-weight="800" fill="#fff">robot policy</text><text x="640" y="124" text-anchor="middle" font-size="11" fill="#a9bbb1">+ a little robot data</text>' +
      '</svg>'
  };

  var DEMOS = { diffusion: diffusion, chunking: chunking, worldmodel: worldmodel, vla: vla };

  window.RobotDemos = {
    mount: function (root, key) {
      if (DEMOS[key]) { DEMOS[key](root); return true; }
      if (SVG[key]) { var d = el('figure', 'diagram', SVG[key]); d.style.margin = '18px 0 24px'; root.appendChild(d); return true; }
      return false;
    }
  };
})();
