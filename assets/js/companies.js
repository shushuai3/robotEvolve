/* RobotEvolve — the company network.
   A canvas force layout of companies and labs, linked by typed relations. The layout
   is computed once from every node and edge, so positions stay put while the year
   slider and the type legend only change what is drawn. */

(function () {
  'use strict';

  function hash(s, k) {
    var x = 2166136261 ^ (k || 0);
    for (var i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); }
    return ((x >>> 0) % 100000) / 100000;
  }

  function CompanyGraph(canvas, opts) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.opts = opts || {};
    this.nodes = []; this.edges = []; this.byId = {};
    this.view = { x: 0, y: 0, k: 1 };
    this.year = 9999;
    this.types = {};          // type id -> on/off
    this.hover = null; this.sel = null;
    this.w = 0; this.h = 0; this.dpr = 1;
    this._wire();
  }

  /* nodes: {id, name, kind, color, r, first}   edges: {id, a, b, type, year, color, dash} */
  CompanyGraph.prototype.setData = function (nodes, edges) {
    var self = this;
    this.nodes = nodes; this.edges = edges; this.byId = {};
    nodes.forEach(function (n, i) { n.i = i; n.nb = []; self.byId[n.id] = n; });
    edges.forEach(function (e) {
      e.na = self.byId[e.a]; e.nb_ = self.byId[e.b];
      e.na.nb.push(e); e.nb_.nb.push(e);
    });
    this._layout();
  };

  /* Plain force-directed layout, seeded by id so it comes out the same every visit. */
  CompanyGraph.prototype._layout = function () {
    var N = this.nodes, E = this.edges, n = N.length;
    N.forEach(function (d) {
      var a = hash(d.id, 1) * Math.PI * 2, rr = 120 + hash(d.id, 2) * 260;
      d.x = Math.cos(a) * rr; d.y = Math.sin(a) * rr; d.vx = 0; d.vy = 0;
    });
    var springLen = function (e) { return e.type === 'research' ? 150 : e.type === 'parent' ? 60 : 105; };
    var springK = function (e) { return e.type === 'research' ? 0.008 * Math.min(3, e.weight || 1) : 0.03; };
    for (var it = 0; it < 520; it++) {
      var alpha = 1 - it / 520;
      for (var i = 0; i < n; i++) {
        var p = N[i];
        for (var j = i + 1; j < n; j++) {
          var q = N[j], dx = q.x - p.x, dy = q.y - p.y, d2 = dx * dx + dy * dy + 0.01;
          var minD = p.r + q.r + 26;
          var f = 8000 / d2;
          if (d2 < minD * minD) f += (minD - Math.sqrt(d2)) * 0.6;
          var d = Math.sqrt(d2), fx = dx / d * f, fy = dy / d * f;
          p.vx -= fx; p.vy -= fy; q.vx += fx; q.vy += fy;
        }
      }
      E.forEach(function (e) {
        var a = e.na, b = e.nb_, dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) + 0.01;
        var f = (d - springLen(e)) * springK(e);
        var fx = dx / d * f, fy = dy / d * f;
        a.vx += fx; a.vy += fy; b.vx -= fx; b.vy -= fy;
      });
      N.forEach(function (d) {
        var g = d.nb && d.nb.length < 2 ? 0.02 : 0.006; d.vx -= d.x * g; d.vy -= d.y * g;
        d.x += Math.max(-30, Math.min(30, d.vx)) * alpha;
        d.y += Math.max(-30, Math.min(30, d.vy)) * alpha;
        d.vx *= 0.55; d.vy *= 0.55;
      });
    }
    N.forEach(function (d) { d.x *= 1.45; });
  };

  CompanyGraph.prototype.resize = function () {
    var r = this.cv.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = r.width; this.h = r.height;
    this.cv.width = Math.round(this.w * this.dpr); this.cv.height = Math.round(this.h * this.dpr);
    this.draw();
  };

  CompanyGraph.prototype.fit = function () {
    if (!this.nodes.length || !this.w) return;
    var xs = this.nodes.map(function (d) { return d.x; }).sort(function (a, b) { return a - b; });
    var ys = this.nodes.map(function (d) { return d.y; }).sort(function (a, b) { return a - b; });
    var q = Math.floor(xs.length * 0.03), m = xs.length - 1 - q;
    var x0 = xs[q] - 20, x1 = xs[m] + 20, y0 = ys[q] - 20, y1 = ys[m] + 40;
    var pad = 36, k = Math.min((this.w - pad * 2) / (x1 - x0), (this.h - pad * 2) / (y1 - y0));
    k = Math.max(0.25, Math.min(1.6, k));
    this.view = { k: k, x: this.w / 2 - (x0 + x1) / 2 * k, y: this.h / 2 - (y0 + y1) / 2 * k };
    this.draw();
  };

  CompanyGraph.prototype.setYear = function (y) { this.year = y; this.draw(); };
  CompanyGraph.prototype.setTypes = function (t) { this.types = t; this.draw(); };
  CompanyGraph.prototype.select = function (id) { this.sel = id ? this.byId[id] || null : null; this.draw(); };
  CompanyGraph.prototype.focusOn = function (id) {
    var n = this.byId[id]; if (!n || !this.w) return;
    this.view.k = Math.max(this.view.k, 1.15);
    this.view.x = this.w / 2 - n.x * this.view.k; this.view.y = this.h / 2 - n.y * this.view.k;
    this.draw();
  };

  CompanyGraph.prototype._edgeOn = function (e) {
    return this.types[e.type] !== false && (e.year == null || e.year <= this.year);
  };
  CompanyGraph.prototype._nodeOn = function (n) { return n.first <= this.year; };

  CompanyGraph.prototype.draw = function () {
    var ctx = this.ctx, v = this.view, self = this;
    if (!this.w) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.save();
    ctx.translate(v.x, v.y); ctx.scale(v.k, v.k);

    var focus = this.hover || this.sel;
    var near = {};
    if (focus) {
      near[focus.id] = 1;
      focus.nb.forEach(function (e) { if (self._edgeOn(e)) { near[e.a] = 1; near[e.b] = 1; } });
    }

    // edges: research first (quiet), then the typed relations on top
    var order = this.edges.slice().sort(function (a, b) { return (a.type === 'research' ? 0 : 1) - (b.type === 'research' ? 0 : 1); });
    order.forEach(function (e) {
      if (!self._edgeOn(e) || !self._nodeOn(e.na) || !self._nodeOn(e.nb_)) return;
      var lit = focus && (e.a === focus.id || e.b === focus.id);
      var a = e.na, b = e.nb_;
      var alpha = e.type === 'research' ? 0.22 : 0.7;
      if (focus) alpha = lit ? 0.95 : 0.06;
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = e.color;
      ctx.lineWidth = (e.type === 'research' ? Math.min(4, 0.8 + (e.weight || 1) * 0.6) : lit ? 2.6 : 1.7) / Math.sqrt(v.k);
      ctx.setLineDash((e.dash || []).map(function (d) { return d / Math.sqrt(v.k); }));
      // a gentle bend separates parallel relations between the same pair
      var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y;
      var bend = ((e.k || 0) - ((e.kn || 1) - 1) / 2) * 0.18;
      var cx = mx - dy * bend, cy = my + dx * bend;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(cx, cy, b.x, b.y); ctx.stroke();
      // arrowhead for directed relations, at the target's rim
      if (e.directed) {
        var tx = b.x - cx, ty = b.y - cy, tl = Math.sqrt(tx * tx + ty * ty) || 1;
        var ux = tx / tl, uy = ty / tl, px = b.x - ux * (b.r + 3), py = b.y - uy * (b.r + 3), s = 7 / Math.sqrt(v.k);
        ctx.setLineDash([]);
        ctx.fillStyle = e.color;
        ctx.beginPath(); ctx.moveTo(px, py);
        ctx.lineTo(px - ux * s - uy * s * 0.55, py - uy * s + ux * s * 0.55);
        ctx.lineTo(px - ux * s + uy * s * 0.55, py - uy * s - ux * s * 0.55);
        ctx.closePath(); ctx.fill();
      }
    });
    ctx.setLineDash([]);

    // nodes
    this.nodes.forEach(function (n) {
      if (!self._nodeOn(n)) return;
      var dim = focus && !near[n.id];
      ctx.globalAlpha = dim ? 0.18 : 1;
      if (self.sel === n) {
        ctx.fillStyle = n.color; ctx.globalAlpha = 0.18;
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 9, 0, 6.283); ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = n.color;
      ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, 6.283); ctx.fill();
      ctx.lineWidth = 2 / v.k; ctx.strokeStyle = '#ffffff'; ctx.stroke();
    });

    // labels: big nodes always, small ones when zoomed in or in focus
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    var cand = this.nodes.filter(function (n) {
      if (!self._nodeOn(n)) return false;
      var show = n.r >= 11 || v.k > 1.25 || near[n.id] || self.sel === n;
      return show && !(focus && !near[n.id]);
    }).sort(function (a, b) {
      var pa = (a === focus ? 1e4 : 0) + (near[a.id] ? 1e3 : 0) + a.r;
      var pb = (b === focus ? 1e4 : 0) + (near[b.id] ? 1e3 : 0) + b.r;
      return pb - pa;
    });
    var placed = [], gap = 3 / v.k;
    // every node's disc is an obstacle too, so labels do not cover other companies
    var discs = this.nodes.filter(function (n) { return self._nodeOn(n) && !(focus && !near[n.id]); });
    var hits = function (r, own, soft) {
      for (var i = 0; i < placed.length; i++) {
        var o = placed[i];
        if (r.x0 < o.x1 && r.x1 > o.x0 && r.y0 < o.y1 && r.y1 > o.y0) return true;
      }
      for (var j = 0; !soft && j < discs.length; j++) {
        var d = discs[j]; if (d === own) continue;
        var cx = Math.max(r.x0, Math.min(d.x, r.x1)), cy = Math.max(r.y0, Math.min(d.y, r.y1));
        if ((cx - d.x) * (cx - d.x) + (cy - d.y) * (cy - d.y) < d.r * d.r) return true;
      }
      return false;
    };
    cand.forEach(function (n) {
      var fs = (n.r >= 14 ? 13 : 11.5) / v.k;
      ctx.font = (n.r >= 14 || near[n.id] ? '700 ' : '600 ') + fs + 'px Inter, system-ui, sans-serif';
      var w = ctx.measureText(n.label).width, h = fs * 1.2, off = n.r + 4 / v.k;
      var spots = [
        { x: n.x, y: n.y + off, al: 'center' },
        { x: n.x, y: n.y - off - h, al: 'center' },
        { x: n.x + off, y: n.y - h / 2, al: 'left' },
        { x: n.x - off, y: n.y - h / 2, al: 'right' }
      ];
      var pick = null;
      for (var i = 0; i < spots.length && !pick; i++) {
        var sp = spots[i], lx = sp.al === 'center' ? sp.x - w / 2 : sp.al === 'left' ? sp.x : sp.x - w;
        var r = { x0: lx - gap, x1: lx + w + gap, y0: sp.y - gap, y1: sp.y + h + gap };
        if (!hits(r, n)) { pick = sp; placed.push(r); }
      }
      // big companies may cover small dots rather than lose their name
      for (i = 0; i < spots.length && !pick && n.r >= 14; i++) {
        sp = spots[i]; lx = sp.al === 'center' ? sp.x - w / 2 : sp.al === 'left' ? sp.x : sp.x - w;
        r = { x0: lx - gap, x1: lx + w + gap, y0: sp.y - gap, y1: sp.y + h + gap };
        if (!hits(r, n, true)) { pick = sp; placed.push(r); }
      }
      if (!pick) {
        if (n !== self.sel && n !== focus) return;
        pick = spots[0];
        placed.push({ x0: n.x - w / 2, x1: n.x + w / 2, y0: pick.y, y1: pick.y + h });
      }
      ctx.textAlign = pick.al;
      ctx.globalAlpha = 1;
      ctx.lineWidth = 4 / v.k; ctx.strokeStyle = 'rgba(246,247,245,.92)'; ctx.lineJoin = 'round';
      ctx.strokeText(n.label, pick.x, pick.y);
      ctx.fillStyle = '#101814';
      ctx.fillText(n.label, pick.x, pick.y);
    });
    ctx.restore();
    ctx.globalAlpha = 1;
  };

  CompanyGraph.prototype._at = function (px, py) {
    var v = this.view, x = (px - v.x) / v.k, y = (py - v.y) / v.k, best = null, bd = Infinity, self = this;
    this.nodes.forEach(function (n) {
      if (!self._nodeOn(n)) return;
      var d = Math.hypot(n.x - x, n.y - y);
      if (d < n.r + 6 / v.k && d < bd) { bd = d; best = n; }
    });
    return best;
  };

  CompanyGraph.prototype._wire = function () {
    var self = this, cv = this.cv, ptrs = {}, drag = null, moved = 0, pinch = null;
    var pos = function (e) { var r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

    cv.addEventListener('pointerdown', function (e) {
      cv.setPointerCapture(e.pointerId);
      ptrs[e.pointerId] = pos(e);
      var ids = Object.keys(ptrs);
      if (ids.length === 2) {
        var a = ptrs[ids[0]], b = ptrs[ids[1]];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: self.view.k, x: self.view.x, y: self.view.y, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
        drag = null;
      } else {
        var p = ptrs[e.pointerId];
        drag = { x: p.x, y: p.y, vx: self.view.x, vy: self.view.y }; moved = 0;
      }
    });
    cv.addEventListener('pointermove', function (e) {
      var p = pos(e);
      if (ptrs[e.pointerId]) ptrs[e.pointerId] = p;
      var ids = Object.keys(ptrs);
      if (pinch && ids.length === 2) {
        var a = ptrs[ids[0]], b = ptrs[ids[1]];
        var k = Math.max(0.2, Math.min(4, pinch.k * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d));
        self.view.k = k;
        self.view.x = pinch.cx - (pinch.cx - pinch.x) * k / pinch.k;
        self.view.y = pinch.cy - (pinch.cy - pinch.y) * k / pinch.k;
        self.draw(); return;
      }
      if (drag) {
        moved += Math.abs(p.x - drag.x) + Math.abs(p.y - drag.y);
        if (moved > 4) {
          cv.classList.add('dragging');
          self.view.x = drag.vx + (p.x - drag.x); self.view.y = drag.vy + (p.y - drag.y);
          self.draw();
        }
        return;
      }
      if (e.pointerType === 'mouse') {
        var n = self._at(p.x, p.y);
        if (n !== self.hover) { self.hover = n; cv.style.cursor = n ? 'pointer' : ''; self.draw(); }
      }
    });
    var end = function (e) {
      var p = pos(e);
      delete ptrs[e.pointerId];
      if (pinch) { if (Object.keys(ptrs).length < 2) pinch = null; return; }
      if (drag && moved <= 4) {
        var n = self._at(p.x, p.y);
        if (n) { if (self.opts.onSelect) self.opts.onSelect(n.id); }
        else if (self.opts.onBlank) self.opts.onBlank();
      }
      drag = null; cv.classList.remove('dragging');
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', function (e) { delete ptrs[e.pointerId]; drag = null; pinch = null; });
    cv.addEventListener('pointerleave', function () { if (self.hover) { self.hover = null; self.draw(); } });
    cv.addEventListener('wheel', function (e) {
      e.preventDefault();
      var p = pos(e), k0 = self.view.k, k = Math.max(0.2, Math.min(4, k0 * Math.exp(-e.deltaY * 0.0015)));
      self.view.x = p.x - (p.x - self.view.x) * k / k0;
      self.view.y = p.y - (p.y - self.view.y) * k / k0;
      self.view.k = k; self.draw();
    }, { passive: false });
  };

  window.CompanyGraph = CompanyGraph;
})();
