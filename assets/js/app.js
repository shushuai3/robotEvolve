/* RobotEvolve — data loading, views, filtering and the detail drawer. */

(function () {
  'use strict';

  var DB = { techs: [], cats: [], catById: {}, labs: [], labById: {},
             methods: [], methodById: {}, facets: [], facetById: {} };
  var detailCache = new Map();
  var state = { view: 'home', q: '', cats: new Set(), license: '', method: '', year: 0, sort: 'newest' };
  var graph = null;
  var WIDE = ['home', 'companies', 'stories', 'learn'];   // views without the filter sidebar

  var $ = function (s) { return document.querySelector(s); };
  var el = function (tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  };

  var LICENSE_LABEL = {
    open: 'open source', weights: 'open weights',
    code: 'code / data', closed: 'closed'
  };

  /* The colours in technologies.json were picked for a dark neon page. On the green
     paper theme they glare and some vanish, so the page swaps in muted inks by id.
     Ids not listed here keep their colour from the data. */
  var INK = {
    vla: '#2f6f8f', il: '#6a4f9c', rl: '#a2445f', 'world-model': '#8a5d0c',
    wam: '#b04a32', vlm: '#2d6e45', rep: '#a85a1c', data: '#3c5fa8',
    bench: '#8c4a8a', 'human-data': '#5b7419', sim: '#56636c',
    model: '#6f5a99', training: '#8a6a1f', eval: '#a24f6b'
  };
  var FACET_INK = { data: '#2f7a5d' };   // the "data" facet would otherwise share the dataset domain's blue
  function inkCat(c) { if (INK[c.id]) c.color = INK[c.id]; }
  function inkFacet(f) { if (FACET_INK[f.id] || INK[f.id]) f.color = FACET_INK[f.id] || INK[f.id]; }

  /* Domain names are long; the sidebar uses the part before " & " or " / ". */
  function shortName(c) { return c.name.split(/ & | \/ /)[0]; }

  /* ------------------------------------------------------------------ boot */
  function boot() {
    Promise.all([
      fetch('data/technologies.json').then(function (r) { return r.json(); }),
      fetch('data/labs.json').then(function (r) { return r.json(); })
    ].concat(['data/companies.json', 'data/relations.json', 'data/stories.json', 'data/learn.json'].map(function (u) {
      // the reading views are optional: a missing file hides its view instead of breaking the page
      return fetch(u).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
    }))).then(function (res) {
      var t = res[0], l = res[1];
      DB.extra = { companies: res[2], relations: res[3], stories: res[4], learn: res[5] };
      DB.techs = t.technologies;
      DB.meta = t;
      DB.cats = t.categories;
      // the data's own bright colours suit the dark hero; keep them before muting for the light pages
      DB.cats.forEach(function (c) { c.neon = c.color; inkCat(c); DB.catById[c.id] = c; });
      DB.labs = l.labs;
      DB.labs.forEach(function (x) { DB.labById[x.id] = x; });
      DB.methods = t.methods || [];
      DB.methods.forEach(function (m) { DB.methodById[m.id] = m; });
      DB.facets = t.method_facets || [];
      DB.facets.forEach(function (f) { inkFacet(f); DB.facetById[f.id] = f; });

      DB.techs.forEach(function (x) {
        x._search = [
          x.name, x.full_name || '', x.tagline || '',
          (x.tags || []).join(' '),
          (x.methods || []).map(function (m) { return DB.methodById[m] ? DB.methodById[m].name : m; }).join(' '),
          (x.orgs || []).map(function (o) { return DB.labById[o] ? DB.labById[o].name : o; }).join(' '),
          DB.catById[x.cat] ? DB.catById[x.cat].name : x.cat
        ].join(' ').toLowerCase();
        x._children = [];
      });
      var byId = {};
      DB.techs.forEach(function (x) { byId[x.id] = x; });
      DB.techs.forEach(function (x) {
        (x.parents || []).forEach(function (p) { if (byId[p]) byId[p]._children.push(x.id); });
      });
      DB.byId = byId;

      renderStats(t);
      renderCatFilters();
      renderLabs();
      initGraph();
      renderMethodFilter();
      buildCompanies();
      renderStories();
      renderLearn();
      renderHome();
      wire();
      show('home');
      applyFilters();
      openFromHash();
    }).catch(function (err) {
      $('#grid').innerHTML =
        '<div class="empty">Could not load data/*.json.<br><br>' +
        'This page reads JSON with fetch(), which browsers block on file:// URLs.<br>' +
        'Start a local server first:<br><br><code>python serve.py</code><br><br>' +
        '<span style="opacity:.6">' + esc(err.message) + '</span></div>';
      show('list');
    });
  }

  function renderStats(meta) {
    var years = DB.techs.map(function (t) { return t.year; });
    var openCount = DB.techs.filter(function (t) { return t.license === 'open' || t.license === 'weights'; }).length;
    $('#stats').innerHTML =
      '<span class="stat"><b>' + DB.techs.length + '</b> technologies · <b>' + DB.methods.length + '</b> methods</span>' +
      '<span class="stat"><b>' + DB.labs.length + '</b> labs · <b>' + openCount + '</b> open</span>' +
      '<span class="stat">' + Math.min.apply(null, years) + '–' + Math.max.apply(null, years) + '</span>' +
      // last_changed tracks real content edits; `generated` only says when the file
      // was last written, which changes even on a no-op regeneration.
      '<span class="stat" title="When any entry\'s content last actually changed">' +
        'updated <b>' + esc(meta.last_changed || meta.generated) + '</b></span>';
  }

  function renderCatFilters() {
    var wrap = $('#cat-filters');
    var count = {};
    DB.techs.forEach(function (t) { count[t.cat] = (count[t.cat] || 0) + 1; });
    // The swatch is the
    // domain's colour, which makes this list the legend for the graph too.
    DB.cats.forEach(function (c) {
      var b = el('button', 'chip',
        '<span class="sw"></span><span class="nm">' + esc(shortName(c)) +
        '</span><span class="n">' + (count[c.id] || 0) + '</span>');
      b.style.setProperty('--c', c.color);
      b.dataset.cat = c.id;
      b.title = c.name + ' — ' + c.blurb;
      b.addEventListener('click', function () { toggleCat(c.id); });
      wrap.appendChild(b);
    });
    refreshChips();
  }

  function toggleCat(id) {
    if (state.cats.has(id)) state.cats.delete(id); else state.cats.add(id);
    refreshChips();
    applyFilters();
  }

  /* A domain is "in view" while no domain is picked, or when it is one of the picked ones. */
  function refreshChips() {
    var any = state.cats.size > 0;
    document.querySelectorAll('#cat-filters .chip').forEach(function (b) {
      var picked = state.cats.has(b.dataset.cat);
      var inView = !any || picked;
      b.setAttribute('aria-pressed', picked ? 'true' : 'false');
      b.classList.toggle('inc', inView);
    });
  }

  /* --------------------------------------------------------------- filters */
  function visible() {
    var q = state.q.trim().toLowerCase();
    var out = DB.techs.filter(function (t) {
      if (state.cats.size && !state.cats.has(t.cat)) return false;
      if (state.license && t.license !== state.license) return false;
      if (state.method && (t.methods || []).indexOf(state.method) === -1) return false;
      if (state.year && t.year < state.year) return false;
      if (q && t._search.indexOf(q) === -1) return false;
      return true;
    });
    var s = state.sort;
    out.sort(function (a, b) {
      if (s === 'name') return a.name.localeCompare(b.name);
      if (s === 'impact') return (b.impact - a.impact) || (b.year - a.year);
      // "added"/"edited" order by when this site last touched the record, which is
      // a different question from when the research came out.
      if (s === 'added') return (b.added || '').localeCompare(a.added || '') || (b.year - a.year);
      if (s === 'edited') return (b.updated || '').localeCompare(a.updated || '') || (b.year - a.year);
      var av = a.year * 12 + (a.month || 0), bv = b.year * 12 + (b.month || 0);
      return s === 'oldest' ? av - bv : bv - av;
    });
    return out;
  }

  function applyFilters() {
    var list = visible();
    $('#result-count').textContent = list.length + ' / ' + DB.techs.length + ' shown';
    $('#filters-toggle').classList.toggle('active',
      !!(state.license || state.method || state.year || state.sort !== 'newest'));
    renderGrid(list);
    renderTimeline(list);
    renderThreads(list);
    if (graph) graph.setDimmed(list.map(function (t) { return t.id; }));
  }

  /* ------------------------------------------------------------- home view */
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function when(t) { return (t.month ? MONTHS[t.month - 1] + ' ' : '') + t.year; }
  function dateKey(t) { return t.year * 12 + (t.month || 0); }
  function byNewest(a, b) { return dateKey(b) - dateKey(a) || b.impact - a.impact; }
  function fmtDay(iso) {
    var p = String(iso || '').split('-');
    return p.length === 3 ? MONTHS[+p[1] - 1] + ' ' + (+p[2]) + ', ' + p[0] : iso;
  }
  function shortOrg(t) { return (orgNames(t)[0] || '').split(' — ')[0].split(' (')[0]; }
  var ICON = {
    methods: '<path d="M4 6h5c4 0 6 12 11 12M4 18h5c4 0 6-12 11-12"/>',
    graph: '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="8" r="2.5"/><circle cx="9" cy="18" r="2.5"/><path d="M8.2 7.2l7.6 .5M7 8.4l1.5 7.2M16.6 10l-5.8 6.4"/>',
    list: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
    timeline: '<path d="M4 12h16"/><circle cx="7" cy="12" r="2"/><circle cx="13" cy="12" r="2"/><circle cx="19" cy="12" r="2"/><path d="M7 6v4M13 14v4M19 6v4"/>',
    labs: '<path d="M9 3v6L4 19a1.5 1.5 0 0 0 1.3 2h13.4a1.5 1.5 0 0 0 1.3-2L15 9V3M8 3h8M7 15h10"/>',
    companies: '<circle cx="5" cy="12" r="2.5"/><circle cx="19" cy="5" r="2.5"/><circle cx="19" cy="19" r="2.5"/><circle cx="12" cy="12" r="3"/><path d="M7.5 12H9M14.5 10.5l2.7-3.8M14.5 13.5l2.7 3.8"/>',
    stories: '<path d="M4 5.5C6.5 4 9.5 4 12 5.5v14C9.5 18 6.5 18 4 19.5zM12 5.5c2.5-1.5 5.5-1.5 8 0v14c-2.5-1.5-5.5-1.5-8 0"/>',
    learn: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.2 1 2.1h5c0-.9.4-1.7 1-2.1A6 6 0 0 0 12 3z"/>'
  };
  function icon(k) {
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[k] + '</svg>';
  }

  /* The front page: built entirely from the index, so adding an entry updates it. */
  function renderHome() {
    var meta = DB.meta || {};
    var techs = DB.techs.slice().sort(byNewest);
    var latestKey = techs.length ? dateKey(techs[0]) : 0;
    var years = DB.techs.map(function (t) { return t.year; });
    var openCount = DB.techs.filter(function (t) { return t.license === 'open' || t.license === 'weights'; }).length;
    // "new here" is measured against the latest content change, not the visitor's clock
    var freshCut = (function () {
      var d = new Date((meta.last_changed || meta.generated || '1970-01-01') + 'T00:00:00Z');
      d.setUTCDate(d.getUTCDate() - 45);
      return d.toISOString().slice(0, 10);
    })();
    var isNew = function (t) { return (t.added || '') >= freshCut; };
    var newPill = function (t) { return isNew(t) ? '<span class="newpill">New</span>' : ''; };

    $('#hero-updated').textContent = 'Updated ' + fmtDay(meta.last_changed || meta.generated) +
      ' · tracking ' + DB.labs.length + ' labs';
    $('#hero-stats').innerHTML = [
      [DB.techs.length, 'technologies'],
      [DB.cats.length, 'research domains'],
      [DB.labs.length, 'labs & companies'],
      [openCount, 'open models & datasets'],
      [Math.min.apply(null, years) + '–' + String(Math.max.apply(null, years)).slice(2), 'years of progress']
    ].map(function (s) { return '<div><dt>' + s[0] + '</dt><dd>' + s[1] + '</dd></div>'; }).join('');

    /* breakthroughs: the newest high-influence work, one lead story and a grid */
    var big = techs.filter(function (t) { return t.impact >= 4; });
    var lead = big[0], rest = big.slice(1, 7);
    var shown = {};
    big.slice(0, 7).forEach(function (t) { shown[t.id] = 1; });

    var cardHtml = function (t) {
      var c = DB.catById[t.cat];
      return '<article class="bcard" data-goto="' + esc(t.id) + '" tabindex="0" style="--c:' + esc(c ? c.color : '') + '">' +
        '<div class="bc-top"><span class="dom">' + esc(c ? shortName(c) : t.cat) + '</span>' + newPill(t) +
        '<span class="when">' + when(t) + '</span></div>' +
        '<h3>' + esc(t.name) + '</h3>' +
        '<p>' + esc(t.tagline || '') + '</p>' +
        '<div class="bc-foot"><span class="org">' + esc(shortOrg(t)) + '</span>' +
        '<span class="acc ' + esc(t.license) + '">' + esc(LICENSE_LABEL[t.license] || t.license) + '</span></div></article>';
    };

    var h = '';
    if (lead) {
      var lc = DB.catById[lead.cat];
      h += '<section class="hsec" id="latest"><div class="hsec-head"><div><div class="kick">Latest breakthroughs</div>' +
        '<h2>What just moved the field</h2></div>' +
        '<button class="morelink" data-goview="list" data-sort="newest">Browse all ' + DB.techs.length + ' →</button></div>' +
        '<div class="spot">' +
        '<article class="lead" data-goto="' + esc(lead.id) + '" tabindex="0" style="--c:' + esc(lc ? lc.color : '') + ';--n:' + esc(lc ? lc.neon : '') + '">' +
        '<div class="lead-glow" aria-hidden="true"></div>' +
        '<div class="bc-top"><span class="dom">' + esc(lc ? lc.name : lead.cat) + '</span>' + newPill(lead) +
        '<span class="when">' + when(lead) + '</span></div>' +
        '<h3>' + esc(lead.name) + '</h3>' +
        (lead.full_name ? '<div class="lead-full">' + esc(lead.full_name) + '</div>' : '') +
        '<p class="lead-tag">' + esc(lead.tagline || '') + '</p>' +
        '<p class="lead-sum" id="lead-sum"></p>' +
        '<div class="bc-foot"><span class="org">' + esc(orgNames(lead).join(' · ')) + '</span>' +
        '<span class="readmore">Read the breakdown →</span></div></article>' +
        '<div class="bgrid">' + rest.map(cardHtml).join('') + '</div></div></section>';
    }

    /* stories */
    if (ST.list.length) {
      h += '<section class="hsec"><div class="hsec-head"><div><div class="kick">The story behind the tech</div>' +
        '<h2>How the companies connect</h2></div>' +
        '<button class="morelink" data-goview="stories">All ' + ST.list.length + ' chapters →</button></div>' +
        '<div class="storyrow">' + ST.list.slice(0, 3).map(storyCard).join('') + '</div></section>';
    }

    /* newest releases (any influence) beside the methods gaining ground */
    var newest = techs.filter(function (t) { return !shown[t.id]; }).slice(0, 8);
    var recent = DB.techs.filter(function (t) { return dateKey(t) > latestKey - 12; });
    var mcount = {};
    recent.forEach(function (t) { (t.methods || []).forEach(function (m) { mcount[m] = (mcount[m] || 0) + 1; }); });
    var rising = Object.keys(mcount).filter(function (m) { return DB.methodById[m]; })
      .sort(function (a, b) { return mcount[b] - mcount[a]; }).slice(0, 8);
    var top = rising.length ? mcount[rising[0]] : 1;

    h += '<section class="hsec two"><div class="panel"><div class="hsec-head"><div><div class="kick">Fresh on the frontier</div>' +
      '<h2>Newest releases</h2></div></div><ol class="newlist">' +
      newest.map(function (t) {
        var c = DB.catById[t.cat];
        return '<li><button data-goto="' + esc(t.id) + '" style="--c:' + esc(c ? c.color : '') + '">' +
          '<span class="nl-when">' + when(t) + '</span>' +
          '<span class="nl-main"><span class="nl-name"><i></i>' + esc(t.name) + newPill(t) +
          '<span class="nl-org">' + esc(shortOrg(t)) + '</span></span>' +
          '<span class="nl-tag">' + esc(t.tagline || '') + '</span></span></button></li>';
      }).join('') + '</ol></div>' +
      '<div class="panel"><div class="hsec-head"><div><div class="kick">Last 12 months · ' + recent.length + ' technologies</div>' +
      '<h2>Methods gaining ground</h2></div></div><ul class="rising">' +
      rising.map(function (id) {
        var m = DB.methodById[id], f = DB.facetById[m.facet];
        return '<li><button data-method-go="' + esc(id) + '" title="' + esc(m.blurb || '') + '" style="--c:' + esc(f ? f.color : '') + '">' +
          '<span class="r-row"><span class="r-name">' + esc(m.name) + '</span><span class="r-n">' + mcount[id] + '</span></span>' +
          '<span class="r-bar"><span style="width:' + (100 * mcount[id] / top).toFixed(1) + '%"></span></span>' +
          '<span class="r-facet">' + esc(f ? f.name : '') + '</span></button></li>';
      }).join('') + '</ul><p class="panel-note">Share of the newest work using each technique. Click one to see every model that uses it.</p></div></section>';

    /* domains */
    h += '<section class="hsec"><div class="hsec-head"><div><div class="kick">' + DB.cats.length + ' research domains</div>' +
      '<h2>Explore by domain</h2></div></div><div class="domgrid">' +
      DB.cats.map(function (c) {
        var mine = techs.filter(function (t) { return t.cat === c.id; });
        var nw = mine[0];
        return '<button class="domtile" data-cat-go="' + esc(c.id) + '" style="--c:' + esc(c.color) + '">' +
          '<span class="dt-top"><span class="dt-short">' + esc(c.short) + '</span><span class="dt-n">' + mine.length + '</span></span>' +
          '<span class="dt-name">' + esc(c.name) + '</span>' +
          '<span class="dt-blurb">' + esc(c.blurb || '') + '</span>' +
          (nw ? '<span class="dt-new">Newest: <b>' + esc(nw.name) + '</b> · ' + when(nw) + '</span>' : '') + '</button>';
      }).join('') + '</div></section>';

    /* learn */
    if (LE.list.length) {
      h += '<section class="hsec"><div class="hsec-head"><div><div class="kick">No maths needed</div>' +
        '<h2>Understand the ideas</h2></div>' +
        '<button class="morelink" data-goview="learn">All ' + LE.list.length + ' explainers →</button></div>' +
        '<div class="learn-index">' + LE.list.filter(function (L) { return L.demo; }).slice(0, 4).map(lessonCard).join('') + '</div></section>';
    }

    /* ways in */
    var ways = [
      ['companies', 'Company map', 'Who founded, funded, bought, partnered with or competes with whom, with every link sourced.'],
      ['stories', 'Stories', 'Short chapters on the people and money behind the breakthroughs.'],
      ['learn', 'Learn', 'The theory in plain language, with demos you can play with.'],
      ['graph', 'Lineage map', 'An interactive map of every technology and the work it builds on.'],
      ['methods', 'Methods', 'See which techniques, such as diffusion, flow matching and teleoperation, power each domain.'],
      ['timeline', 'Timeline', 'From ALVINN in 1989 to world action models today, year by year.']
    ].filter(function (w) { return !document.querySelector('.tab[data-view="' + w[0] + '"]').hidden; });
    h += '<section class="hsec"><div class="hsec-head"><div><div class="kick">Go deeper</div><h2>Ways to explore</h2></div></div>' +
      '<div class="ways">' + ways.map(function (w) {
        return '<button class="way" data-goview="' + w[0] + '"><span class="way-ic">' + icon(w[0]) + '</span>' +
          '<span class="way-t">' + w[1] + ' <span aria-hidden="true">→</span></span><span class="way-d">' + w[2] + '</span></button>';
      }).join('') + '</div></section>';

    /* labs */
    var labCount = {};
    DB.techs.forEach(function (t) { (t.orgs || []).forEach(function (o) { labCount[o] = (labCount[o] || 0) + 1; }); });
    var topLabs = DB.labs.filter(function (l) { return labCount[l.id]; })
      .sort(function (a, b) { return labCount[b.id] - labCount[a.id]; }).slice(0, 14);
    h += '<section class="hsec"><div class="hsec-head"><div><div class="kick">Who is building it</div><h2>Most active labs</h2></div>' +
      '<button class="morelink" data-goview="' + (CO.ready ? 'companies' : 'labs') + '">' + (CO.ready ? 'Open the company map' : 'All ' + DB.labs.length + ' labs') + ' →</button></div>' +
      '<div class="labstrip">' + topLabs.map(function (l) {
        return '<button class="labpill" data-lab-go="' + esc(l.id) + '">' + esc(l.name.split(' — ')[0]) +
          '<span>' + labCount[l.id] + '</span></button>';
      }).join('') + '</div></section>';

    h += '<section class="hsec cta-band"><div><h2>Never miss a breakthrough.</h2>' +
      '<p>RobotEvolve checks ' + DB.labs.filter(function (l) { return l.priority === 1; }).length +
      ' leading labs weekly and the rest monthly or quarterly. Add a page to your bookmarks, or share a link to any technology with a friend.</p></div>' +
      '<button class="cta primary" data-goview="' + (CO.ready ? 'companies' : 'graph') + '">' + (CO.ready ? 'Explore the company map' : 'Open the map') + ' <span aria-hidden="true">→</span></button></section>';

    $('#home').innerHTML = h;

    if (lead) loadDetail(lead).then(function (d) {
      var s = d.summary || '';
      if (s.length > 340) s = s.slice(0, s.lastIndexOf(' ', 330)) + '…';
      var p = $('#lead-sum');
      if (p) p.textContent = s;
    }).catch(function () {});

    heroNet.init($('#hero-net'));
  }

  function goView(v, sort) {
    if (sort) { state.sort = sort; $('#sort-filter').value = sort; applyFilters(); }
    show(v);
    var view = $('#view-' + v);
    if (view) view.scrollTop = 0;
  }

  function wireHome() {
    var root = $('#view-home');
    var act = function (e) {
      var b = e.target.closest('[data-goto]');
      if (b) { openTech(b.dataset.goto); return true; }
      b = e.target.closest('[data-scroll]');
      if (b) {
        e.preventDefault();
        var tgt = document.getElementById(b.dataset.scroll);
        if (tgt) root.scrollTo({ top: tgt.offsetTop - 12, behavior: 'smooth' });
        return true;
      }
      b = e.target.closest('[data-story]');
      if (b) { openStory(b.dataset.story); return true; }
      b = e.target.closest('[data-lesson]');
      if (b) { openLesson(b.dataset.lesson); return true; }
      b = e.target.closest('[data-goview]');
      if (b) {
        // a tab's index page, not whichever chapter was open last
        if (b.dataset.goview === 'stories' && ST.list.length) storyIndex();
        if (b.dataset.goview === 'learn' && LE.list.length) learnIndex();
        goView(b.dataset.goview, b.dataset.sort); return true;
      }
      b = e.target.closest('[data-method-go]');
      if (b) { show('methods'); setMethod(b.dataset.methodGo); return true; }
      b = e.target.closest('[data-cat-go]');
      if (b) {
        state.cats.clear(); state.cats.add(b.dataset.catGo);
        refreshChips(); applyFilters(); goView('list');
        return true;
      }
      b = e.target.closest('[data-lab-go]');
      if (b && CO.ready && CO.graph.byId[b.dataset.labGo]) { openCompany(b.dataset.labGo); return true; }
      if (b) {
        state.q = (DB.labById[b.dataset.labGo] || {}).name || b.dataset.labGo; $('#search').value = state.q;
        applyFilters(); goView('list');
        return true;
      }
      return false;
    };
    root.addEventListener('click', act);
    root.addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('article[data-goto]')) {
        e.preventDefault(); act(e);
      }
    });
  }

  /* The hero backdrop: every technology as a point, left (oldest) to right (newest), in one
     lane per domain, with its lineage drawn between them. It is the real data, drifting. */
  var heroNet = (function () {
    var cv, ctx, nodes = [], edges = [], raf = 0, running = false, w = 0, h = 0, dpr = 1;
    var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function hash(s, k) {
      var x = 2166136261 ^ k;
      for (var i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); }
      return ((x >>> 0) % 10000) / 10000;
    }
    function init(canvas) {
      cv = canvas; if (!cv) return;
      ctx = cv.getContext('2d');
      var list = DB.techs.slice().sort(function (a, b) { return dateKey(a) - dateKey(b); });
      var lane = {};
      DB.cats.forEach(function (c, i) { lane[c.id] = i; });
      var L = DB.cats.length, N = list.length, idx = {};
      nodes = list.map(function (t, i) {
        idx[t.id] = i;
        var c = DB.catById[t.cat];
        return {
          bx: (i + 0.5) / N,
          by: ((lane[t.cat] || 0) + 0.5 + (hash(t.id, 7) - 0.5) * 0.8) / L,
          r: 1.2 + t.impact * 0.75, col: (c && c.neon) || '#8ff0ff',
          ph: hash(t.id, 3) * 6.283, fresh: i >= N - 10
        };
      });
      edges = [];
      list.forEach(function (t) {
        (t.parents || []).concat(t.influences || []).forEach(function (p) {
          if (idx[p] != null) edges.push([idx[p], idx[t.id]]);
        });
      });
      resize();
      window.addEventListener('resize', resize);
      document.addEventListener('visibilitychange', function () { running ? loop() : 0; });
    }
    function resize() {
      if (!cv) return;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      w = cv.clientWidth; h = cv.clientHeight;
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      draw(performance.now());
    }
    function pos(n, t) {
      var padX = w * 0.04, padY = h * 0.1;
      return [padX + n.bx * (w - 2 * padX) + Math.sin(t * 0.00035 + n.ph) * 5,
              padY + n.by * (h - 2 * padY) + Math.cos(t * 0.0003 + n.ph * 1.3) * 5];
    }
    function draw(t) {
      if (!ctx || !w) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      var P = nodes.map(function (n) { return pos(n, t); });
      ctx.lineWidth = 1;
      edges.forEach(function (e) {
        var a = P[e[0]], b = P[e[1]], fresh = nodes[e[1]].fresh;
        ctx.strokeStyle = fresh ? 'rgba(160,255,220,.22)' : 'rgba(255,255,255,.07)';
        ctx.beginPath(); ctx.moveTo(a[0], a[1]);
        var mx = (a[0] + b[0]) / 2;
        ctx.bezierCurveTo(mx, a[1], mx, b[1], b[0], b[1]);
        ctx.stroke();
      });
      nodes.forEach(function (n, i) {
        var p = P[i];
        if (n.fresh) {
          var pulse = still ? 0.5 : 0.5 + 0.5 * Math.sin(t * 0.002 + n.ph);
          var g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], n.r * (4 + pulse * 3));
          g.addColorStop(0, n.col); g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.globalAlpha = 0.45; ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(p[0], p[1], n.r * (4 + pulse * 3), 0, 6.283); ctx.fill();
        }
        ctx.globalAlpha = n.fresh ? 1 : 0.75;
        ctx.fillStyle = n.col;
        ctx.beginPath(); ctx.arc(p[0], p[1], n.r, 0, 6.283); ctx.fill();
      });
      ctx.globalAlpha = 1;
    }
    function loop() {
      cancelAnimationFrame(raf);
      if (!running || still || document.hidden) return;
      raf = requestAnimationFrame(function (t) { draw(t); loop(); });
    }
    return {
      init: init,
      play: function (on) { running = on; if (on) { resize(); loop(); } else cancelAnimationFrame(raf); }
    };
  })();

  /* ============================================================ companies */
  /* Short labels for the network: lab names carry people and sub-teams in them. */
  var SHORT = {
    'berkeley-rail': 'Berkeley RAIL', 'berkeley-autolab': 'Berkeley AUTOLab', 'nvidia-gear': 'NVIDIA GEAR',
    'ut-austin-rpl': 'UT Austin RPL', 'mit-csail': 'MIT CSAIL', 'tri': 'Toyota Research (TRI)',
    'stanford-svl': 'Stanford SVL', 'stanford-iris': 'Stanford IRIS', 'stanford-realab': 'Stanford REALab',
    'nyu-grail': 'NYU GRAIL', 'nyu-cilvr': 'NYU CILVR', 'amazon-far': 'Amazon FAR', 'meta-fair': 'Meta FAIR',
    'tesla-optimus': 'Tesla Optimus', 'agibot': 'AgiBot', 'galbot': 'Galbot', 'x-square': 'X Square',
    'ai2': 'Ai2', 'huggingface': 'Hugging Face', 'physical-intelligence': 'Physical Intelligence',
    'google-deepmind': 'Google DeepMind', 'cmu-ri': 'CMU Robotics', 'uw': 'Univ. of Washington',
    'columbia-crl': 'Columbia', 'ucsd-su': 'UC San Diego', 'eth-rsl': 'ETH Zurich', 'tud-ias': 'TU Darmstadt',
    'imperial-robot-learning': 'Imperial College', 'hku-mmlab': 'HKU MMLab', 'ntu-pine': 'NTU PINE',
    'shanghai-ai-lab': 'Shanghai AI Lab', 'tsinghua-air': 'Tsinghua', 'microsoft-research': 'Microsoft Research',
    'rai-institute': 'RAI Institute', 'bytedance-seed': 'ByteDance Seed', 'robbyant': 'Robbyant (Ant)',
    'apple': 'Apple', 'opendrivelab': 'OpenDriveLab', 'soochow-u': 'Soochow Univ.', 'georgia-tech': 'Georgia Tech',
    'freiburg': 'Freiburg', 'kaist': 'KAIST', 'pku': 'Peking Univ.', 'ustc': 'USTC', 'openai': 'OpenAI'
  };
  var CO = { ready: false, byId: {}, nodes: [], edges: [], kinds: [], kindById: {}, types: [], typeById: {},
             years: [2010, 2026], graph: null, sel: null, typeOn: {}, year: 9999 };
  var DIRECTED = { people: 1, spinout: 1, investment: 1, acquisition: 1, supplier: 1, parent: 1 };

  function coLabel(id) {
    var c = CO.byId[id];
    return c ? c.label : id;
  }

  function buildCompanies() {
    var cj = DB.extra.companies, rj = DB.extra.relations;
    if (!cj || !rj || !window.CompanyGraph) {
      document.querySelectorAll('[data-view="companies"]').forEach(function (b) { b.hidden = true; });
      return;
    }
    CO.kinds = cj.kinds || [];
    CO.kinds.forEach(function (k) { CO.kindById[k.id] = k; });
    CO.types = rj.types || [];
    CO.types.forEach(function (t) { CO.typeById[t.id] = t; CO.typeOn[t.id] = true; });
    var prof = {};
    (cj.companies || []).forEach(function (c) { prof[c.id] = c; });

    // every lab, plus profile-only entries (investors, parents)
    var ents = {};
    DB.labs.forEach(function (l) {
      var p = prof[l.id] || {};
      ents[l.id] = {
        id: l.id, name: l.name, label: SHORT[l.id] || p.name || l.name.split(' — ')[0].split(' (')[0].split(' / ')[0],
        kind: p.kind || (cj.default_kind || {})[l.type] || 'startup', country: l.country, lab: l, p: p
      };
    });
    (cj.companies || []).forEach(function (c) {
      if (ents[c.id]) return;
      ents[c.id] = { id: c.id, name: c.name || c.id, label: c.name || c.id, kind: c.kind || 'startup', country: c.country, p: c };
    });
    Object.keys(ents).forEach(function (id) {
      var e = ents[id];
      e.techs = DB.techs.filter(function (t) { return (t.orgs || []).indexOf(id) !== -1; })
        .sort(function (a, b) { return dateKey(b) - dateKey(a); });
      e.rels = [];
    });

    // typed relations
    var edges = [];
    (rj.relations || []).forEach(function (r) {
      if (!ents[r.from] || !ents[r.to] || !CO.typeById[r.type]) return;
      var t = CO.typeById[r.type];
      var e = { id: r.id, a: r.from, b: r.to, type: r.type, year: r.year, color: t.color, dash: t.dash, directed: !!DIRECTED[r.type], rel: r };
      edges.push(e);
      ents[r.from].rels.push(e); ents[r.to].rels.push(e);
    });
    // co-authorship, derived from technologies that list more than one org
    var pair = {};
    DB.techs.forEach(function (t) {
      var o = (t.orgs || []).filter(function (x) { return ents[x]; });
      for (var i = 0; i < o.length; i++) for (var j = i + 1; j < o.length; j++) {
        var a = o[i] < o[j] ? o[i] : o[j], b = o[i] < o[j] ? o[j] : o[i], k = a + '|' + b;
        if (!pair[k]) pair[k] = { a: a, b: b, techs: [], year: t.year };
        pair[k].techs.push(t);
        pair[k].year = Math.min(pair[k].year, t.year);
      }
    });
    var rt = CO.typeById.research || { color: '#9aa59e', dash: [] };
    Object.keys(pair).forEach(function (k) {
      var p = pair[k];
      var e = { id: 'research:' + k, a: p.a, b: p.b, type: 'research', year: p.year, weight: p.techs.length,
                color: rt.color, dash: rt.dash, techs: p.techs };
      edges.push(e);
      ents[p.a].rels.push(e); ents[p.b].rels.push(e);
    });
    // parallel edges between one pair bend apart
    var group = {};
    edges.forEach(function (e) {
      var k = e.a < e.b ? e.a + '|' + e.b : e.b + '|' + e.a;
      (group[k] = group[k] || []).push(e);
    });
    Object.keys(group).forEach(function (k) { group[k].forEach(function (e, i) { e.k = i; e.kn = group[k].length; }); });

    var nodes = Object.keys(ents).map(function (id) { return ents[id]; }).filter(function (e) { return e.rels.length; });
    var minY = 9999, maxY = 0;
    nodes.forEach(function (e) {
      var ys = e.rels.map(function (r) { return r.year; }).filter(function (y) { return y; });
      if (e.p.founded) ys.push(e.p.founded);
      e.first = ys.length ? Math.min.apply(null, ys) : 0;
      e.color = (CO.kindById[e.kind] || {}).color || '#888';
      e.r = Math.min(24, e.techs.length ? 5 + Math.sqrt(e.techs.length) * 2.6 : (e.kind === 'investor' || e.kind === 'bigtech' ? 9 : 6));
      e.degree = e.rels.filter(function (r) { return r.type !== 'research'; }).length;
      ys.forEach(function (y) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); });
    });
    CO.byId = ents; CO.nodes = nodes; CO.edges = edges;
    CO.years = [Math.max(2000, minY), maxY];
    CO.year = CO.years[1];
    CO.ready = true;
    renderCompaniesView();
  }

  function renderCompaniesView() {
    var wrap = $('#companies');
    var counts = {};
    CO.edges.forEach(function (e) { counts[e.type] = (counts[e.type] || 0) + 1; });
    var dash = function (d) { return (d || []).join(' '); };
    wrap.innerHTML =
      '<div class="co-stage">' +
        '<div class="co-bar"><h2>Who builds robot intelligence</h2><div class="co-legend">' +
        CO.types.filter(function (t) { return counts[t.id]; }).map(function (t) {
          return '<button class="rtype" aria-pressed="true" data-rtype="' + esc(t.id) + '" title="' + esc(t.blurb || '') + '">' +
            '<svg width="22" height="8" aria-hidden="true"><line x1="1" y1="4" x2="21" y2="4" stroke="' + esc(t.color) +
            '" stroke-width="2.5" stroke-dasharray="' + esc(dash(t.dash)) + '"/></svg>' + esc(t.name) +
            '<span class="n">' + counts[t.id] + '</span></button>';
        }).join('') + '</div>' +
        '<div class="co-year"><button class="co-play" id="co-play" title="Watch the network grow" aria-label="Play the years">▶</button>' +
        '<span>Up to</span><input type="range" id="co-year" min="' + CO.years[0] + '" max="' + CO.years[1] + '" value="' + CO.years[1] + '" aria-label="Show relationships up to this year">' +
        '<b id="co-year-v">' + CO.years[1] + '</b></div></div>' +
        '<canvas id="co-canvas" aria-label="Network of robot and AI companies"></canvas>' +
        '<div class="co-kinds">' + CO.kinds.map(function (k) {
          return '<span><i style="background:' + esc(k.color) + '"></i>' + esc(k.name) + '</span>';
        }).join('') + '<span style="color:var(--ink-3)">· size = technologies on this site</span></div>' +
        '<div class="co-hint">scroll to zoom · drag to pan · click a company</div>' +
      '</div>' +
      '<aside class="co-side"><div class="panel-body" id="co-panel"></div></aside>';

    CO.graph = new CompanyGraph($('#co-canvas'), {
      onSelect: function (id) { openCompany(id); },
      onBlank: function () { openCompany(null); }
    });
    CO.graph.setData(CO.nodes, CO.edges);

    wrap.querySelectorAll('.rtype').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.dataset.rtype;
        // a click on an all-on legend isolates that type; after that, clicks toggle
        var allOn = CO.types.every(function (t) { return CO.typeOn[t.id]; });
        if (allOn) { CO.types.forEach(function (t) { CO.typeOn[t.id] = t.id === id; }); }
        else {
          CO.typeOn[id] = !CO.typeOn[id];
          if (!CO.types.some(function (t) { return CO.typeOn[t.id]; })) CO.types.forEach(function (t) { CO.typeOn[t.id] = true; });
        }
        wrap.querySelectorAll('.rtype').forEach(function (x) { x.setAttribute('aria-pressed', String(!!CO.typeOn[x.dataset.rtype])); });
        CO.graph.setTypes(CO.typeOn);
      });
    });
    var yr = $('#co-year');
    var setYear = function (y) { CO.year = y; yr.value = y; $('#co-year-v').textContent = y; CO.graph.setYear(y); };
    yr.addEventListener('input', function () { setYear(+yr.value); });
    var playing = null;
    $('#co-play').addEventListener('click', function () {
      var btn = this;
      if (playing) { clearInterval(playing); playing = null; btn.textContent = '▶'; return; }
      var y = CO.years[0];
      btn.textContent = '❚❚';
      setYear(y);
      playing = setInterval(function () {
        y++;
        if (y > CO.years[1]) { clearInterval(playing); playing = null; btn.textContent = '▶'; return; }
        setYear(y);
      }, 650);
    });
    $('#co-panel').addEventListener('click', function (e) {
      var b = e.target.closest('[data-co]');
      if (b) { openCompany(b.dataset.co); return; }
      b = e.target.closest('[data-goto]');
      if (b) { openTech(b.dataset.goto); return; }
      b = e.target.closest('[data-story]');
      if (b) { openStory(b.dataset.story); return; }
      b = e.target.closest('[data-co-reset]');
      if (b) openCompany(null);
    });
    companyPanel(null);
  }

  var REL_TEXT = {
    people:      ['People went on to found or lead', 'Founders or leaders came from'],
    spinout:     ['Spun out', 'Spun out of'],
    investment:  ['Invested in', 'Backed by'],
    acquisition: ['Acquired', 'Acquired by'],
    partnership: ['Partnered with', 'Partnered with'],
    supplier:    ['Supplies the platform for', 'Builds on the platform of'],
    rivalry:     ['Rivals', 'Rivals'],
    parent:      ['Parent of', 'Part of']
  };

  function companyPanel(id) {
    var P = $('#co-panel');
    if (!P) return;
    var e = id && CO.byId[id];
    if (!e) {
      var top = CO.nodes.slice().sort(function (a, b) { return b.degree - a.degree || b.techs.length - a.techs.length; }).slice(0, 12);
      var typed = CO.edges.filter(function (x) { return x.type !== 'research'; }).length;
      var research = CO.edges.length - typed;
      P.innerHTML = '<div class="co-empty"><div class="kick">The company map</div>' +
        '<h3>' + CO.nodes.length + ' companies and labs, ' + typed + ' sourced relationships</h3>' +
        '<p>Who founded whom, who paid for whom, who partnered and who fell out. Every line links to its source. ' +
        'Grey lines are the ' + research + ' research collaborations found in this site\'s technology entries.</p>' +
        '<ol><li>Click a line type above to show only that kind.</li><li>Press ▶ to watch the network grow year by year.</li>' +
        '<li>Click a company for its story, its deals and its technologies.</li></ol>' +
        '<div class="co-sect"><h4>Most connected</h4><ul class="co-top">' + top.map(function (n) {
          return '<li><button data-co="' + esc(n.id) + '"><i style="background:' + esc(n.color) + '"></i>' + esc(n.label) +
            '<span class="n">' + n.degree + ' ties</span></button></li>';
        }).join('') + '</ul></div>' +
        (ST.list.length ? '<div class="co-sect"><h4>Read the story</h4><ul class="co-top">' +
          ST.list.slice(0, 5).map(function (s) {
            return '<li><button data-story="' + esc(s.id) + '"><i style="background:' + esc(s.color) + '"></i>' + esc(s.title) + '</button></li>';
          }).join('') + '</ul></div>' : '') + '</div>';
      return;
    }
    var k = CO.kindById[e.kind] || {};
    var p = e.p || {};
    var h = '<button class="btn" data-co-reset style="margin-bottom:14px">← All companies</button>' +
      '<div class="co-type" style="color:' + esc(k.color) + '"><i style="background:' + esc(k.color) + '"></i>' + esc(k.name || e.kind) + '</div>' +
      '<h3>' + esc(p.name || (e.lab ? e.lab.name : e.name)) + '</h3>';
    h += '<dl class="co-facts">' +
      (p.founded ? '<dt>Founded</dt><dd>' + p.founded + '</dd>' : '') +
      (p.founders && p.founders.length ? '<dt>Founders</dt><dd>' + p.founders.map(esc).join(', ') + '</dd>' : '') +
      (p.hq ? '<dt>Based in</dt><dd>' + esc(p.hq) + '</dd>' : '') +
      (e.country ? '<dt>Country</dt><dd>' + esc(e.country) + '</dd>' : '') +
      '<dt>On this site</dt><dd>' + e.techs.length + ' technolog' + (e.techs.length === 1 ? 'y' : 'ies') + '</dd></dl>';
    var story = p.story || (e.lab && e.lab.notes);
    if (story) h += '<p>' + esc(story) + '</p>';
    if (p.sources && p.sources.length)
      h += '<p style="font-size:12px;margin-top:6px">Sources: ' + p.sources.map(function (u, i) {
        return '<a class="src" style="color:var(--accent)" href="' + esc(u) + '" target="_blank" rel="noopener">[' + (i + 1) + ']</a>';
      }).join(' ') + '</p>';

    var typed = e.rels.filter(function (r) { return r.type !== 'research'; })
      .sort(function (a, b) { return (b.year || 0) - (a.year || 0); });
    if (typed.length) {
      h += '<div class="co-sect"><h4>Relationships · ' + typed.length + '</h4><ul class="rel-list">' + typed.map(function (r) {
        var t = CO.typeById[r.type], mine = r.a === id, other = mine ? r.b : r.a;
        var verb = (REL_TEXT[r.type] || ['', ''])[mine ? 0 : 1];
        return '<li class="rel-item"><div class="rh"><span class="rt" style="--rc:' + esc(t.color) + '">' + esc(t.name) + '</span>' +
          (r.rel.confidence === 'medium' ? '<span class="verify-chip" title="Reported, not fully confirmed">verify</span>' : '') +
          '<span class="ry">' + (r.year || '') + (r.rel.month ? '.' + String(r.rel.month).padStart(2, '0') : '') + '</span></div>' +
          '<div>' + esc(verb) + ' <button class="rw" data-co="' + esc(other) + '">' + esc(coLabel(other)) + '</button></div>' +
          '<div style="color:var(--ink-2)">' + esc(r.rel.summary || '') + '</div>' +
          '<a class="src" href="' + esc(r.rel.source) + '" target="_blank" rel="noopener">Source ↗</a></li>';
      }).join('') + '</ul></div>';
    }
    var research = e.rels.filter(function (r) { return r.type === 'research'; })
      .sort(function (a, b) { return b.weight - a.weight; });
    if (research.length) {
      h += '<div class="co-sect"><h4>Research together</h4><ul class="rel-list">' + research.map(function (r) {
        var other = r.a === id ? r.b : r.a;
        return '<li class="rel-item"><div class="rh"><button class="rw" data-co="' + esc(other) + '">' + esc(coLabel(other)) + '</button>' +
          '<span class="ry">' + r.weight + ' shared</span></div><div class="rel" style="margin:4px 0 0">' +
          r.techs.map(function (t) { return '<button data-goto="' + esc(t.id) + '">' + esc(t.name) + '</button>'; }).join('') +
          '</div></li>';
      }).join('') + '</ul></div>';
    }
    if (e.techs.length) {
      h += '<div class="co-sect"><h4>Technologies, newest first</h4><ul class="mini-tl">' + e.techs.map(function (t) {
        var c = DB.catById[t.cat];
        return '<li style="--c:' + esc(c ? c.color : '') + '"><button data-goto="' + esc(t.id) + '">' + esc(t.name) +
          '</button><span>' + when(t) + '</span></li>';
      }).join('') + '</ul></div>';
    }
    var stories = ST.list.filter(function (s) { return s.cast.indexOf(id) !== -1; });
    if (stories.length) {
      h += '<div class="co-sect"><h4>Appears in</h4><ul class="co-top">' + stories.map(function (s) {
        return '<li><button data-story="' + esc(s.id) + '"><i style="background:' + esc(s.color) + '"></i>' + esc(s.title) + '</button></li>';
      }).join('') + '</ul></div>';
    }
    P.innerHTML = h;
    P.scrollTop = 0;
  }

  function openCompany(id) {
    if (!CO.ready) return;
    closeDrawer();
    if (state.view !== 'companies') show('companies');
    CO.sel = id && CO.graph.byId[id] ? id : null;
    // a company that only appears later than the slider's year is brought into view
    if (CO.sel && CO.graph.byId[id].first > CO.year) {
      $('#co-year').value = CO.years[1];
      $('#co-year').dispatchEvent(new Event('input'));
    }
    CO.graph.select(CO.sel);
    if (CO.sel) CO.graph.focusOn(CO.sel);
    companyPanel(CO.sel);
    if (CO.sel) setHash('company-' + id); else clearHash('company-');
  }

  /* ============================================================== stories */
  var ST = { list: [], byId: {}, about: '' };

  function storyText(s, story) {
    return esc(s)
      .replace(/\{c:([a-z0-9-]+)\|([^}]+)\}/g, function (m, id, txt) {
        return CO.byId[id] ? '<button class="ent" data-co="' + id + '" title="Open on the company map">' + txt + '</button>' : txt;
      })
      .replace(/\{t:([a-z0-9-]+)\|([^}]+)\}/g, function (m, id, txt) {
        return DB.byId[id] ? '<button class="ent tech" data-goto="' + id + '" title="Open the technology">' + txt + '</button>' : txt;
      })
      .replace(/\[(\d+)\]/g, function (m, n) {
        var u = story.sources[+n - 1];
        return u ? '<sup><a href="' + esc(u) + '" target="_blank" rel="noopener" title="' + esc(u) + '">' + n + '</a></sup>' : m;
      });
  }

  function storyCard(s) {
    return '<button class="scard" data-story="' + esc(s.id) + '" style="--sc:' + esc(s.color) + '">' +
      '<span class="num">Chapter ' + s.n + '</span><h3>' + esc(s.title) + '</h3><p>' + esc(s.dek) + '</p>' +
      '<span class="era">' + esc(s.era) + ' · ' + s.cast.length + ' companies →</span></button>';
  }

  function renderStories() {
    var sj = DB.extra.stories;
    if (!sj) { document.querySelectorAll('[data-view="stories"]').forEach(function (b) { b.hidden = true; }); return; }
    ST.list = sj.stories; ST.about = sj.about || '';
    ST.list.forEach(function (s, i) { s.n = i + 1; ST.byId[s.id] = s; });
    storyIndex();
    $('#view-stories').addEventListener('click', function (e) {
      var b = e.target.closest('[data-story]');
      if (b) { openStory(b.dataset.story); return; }
      b = e.target.closest('[data-story-index]');
      if (b) { storyIndex(); clearHash('story-'); $('#view-stories').scrollTop = 0; return; }
      b = e.target.closest('[data-co]');
      if (b) { openCompany(b.dataset.co); return; }
      b = e.target.closest('[data-goto]');
      if (b) openTech(b.dataset.goto);
    });
  }

  function storyIndex() {
    $('#stories').innerHTML = '<div class="page"><div class="page-head"><div class="kick">Stories</div>' +
      '<h2>How the robot-AI industry fits together</h2>' +
      '<p>' + ST.list.length + ' short chapters on the companies, people and money behind the technology. ' +
      'Click any company or model in the text to open it.</p></div>' +
      '<div class="story-index">' + ST.list.map(storyCard).join('') + '</div>' +
      (ST.about ? '<p class="about-line">' + esc(ST.about) + '</p>' : '') + '</div>';
  }

  /* the companies of a chapter and the sourced relations between them */
  function storyDiagram(s) {
    if (!CO.ready) return '';
    var cast = s.cast.filter(function (id) { return CO.byId[id]; });
    var inCast = {};
    cast.forEach(function (id) { inCast[id] = 1; });
    var rels = CO.edges.filter(function (e) { return e.type !== 'research' && inCast[e.a] && inCast[e.b]; });
    var W = 700, H = 330, cx = W / 2, cy = H / 2 + 4, R = Math.min(118, 40 + cast.length * 10);
    var pos = {};
    cast.forEach(function (id, i) {
      var a = -Math.PI / 2 + i / cast.length * Math.PI * 2;
      pos[id] = { x: cx + Math.cos(a) * R * 2.05, y: cy + Math.sin(a) * R };
    });
    var g = '<defs>' + CO.types.map(function (t) {
      return '<marker id="sm-' + t.id + '" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="' + t.color + '"/></marker>';
    }).join('') + '</defs>';
    rels.forEach(function (e) {
      var a = pos[e.a], b = pos[e.b], t = CO.typeById[e.type];
      var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y, bend = ((e.k || 0) - ((e.kn || 1) - 1) / 2) * 0.25 + 0.08;
      var qx = mx - dy * bend, qy = my + dx * bend;
      var len = Math.hypot(b.x - qx, b.y - qy) || 1, ex = b.x - (b.x - qx) / len * 15, ey = b.y - (b.y - qy) / len * 15;
      g += '<path d="M' + a.x.toFixed(1) + ' ' + a.y.toFixed(1) + ' Q' + qx.toFixed(1) + ' ' + qy.toFixed(1) + ' ' + ex.toFixed(1) + ' ' + ey.toFixed(1) +
        '" fill="none" stroke="' + t.color + '" stroke-width="2" stroke-dasharray="' + (t.dash || []).join(' ') + '"' +
        (e.directed ? ' marker-end="url(#sm-' + t.id + ')"' : '') + '><title>' + esc(coLabel(e.a) + ' → ' + coLabel(e.b) + ': ' + e.rel.summary) + '</title></path>';
    });
    cast.forEach(function (id) {
      var p = pos[id], n = CO.byId[id], col = (CO.kindById[n.kind] || {}).color || '#888';
      g += '<g style="cursor:pointer" data-co="' + esc(id) + '"><circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="11" fill="' + col + '" stroke="#fff" stroke-width="3"/>' +
        '<text x="' + p.x.toFixed(1) + '" y="' + (p.y + (p.y < cy ? -18 : 28)).toFixed(1) + '" text-anchor="middle" font-size="13" font-weight="700" fill="#101814" ' +
        'paint-order="stroke" stroke="#fff" stroke-width="4" font-family="Inter, system-ui, sans-serif">' + esc(n.label) + '</text></g>';
    });
    var used = {};
    rels.forEach(function (e) { used[e.type] = 1; });
    return '<figure class="story-diagram"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Relationships between the companies in this chapter">' + g + '</svg>' +
      '<figcaption>The companies in this chapter and the sourced relationships between them' +
      (rels.length ? ': ' + CO.types.filter(function (t) { return used[t.id]; }).map(function (t) {
        return '<span style="color:' + t.color + ';font-weight:700">' + esc(t.name) + '</span>';
      }).join(' · ') : '') + '. Click a company to open it on the map.</figcaption></figure>';
  }

  function openStory(id) {
    var s = ST.byId[id];
    if (!s) { show('stories'); return; }
    closeDrawer();
    if (state.view !== 'stories') show('stories');
    var i = ST.list.indexOf(s), prev = ST.list[i - 1], next = ST.list[i + 1];
    var h = '<div class="story-hero" style="--sc:' + esc(s.color) + '"><div class="story-hero-in">' +
      '<button class="story-back" data-story-index>← All stories</button>' +
      '<span class="num">Chapter ' + s.n + ' · ' + esc(s.era) + '</span><h2>' + esc(s.title) + '</h2><p class="dek">' + esc(s.dek) + '</p>' +
      '<div class="story-cast">' + s.cast.map(function (c) {
        return CO.byId[c] ? '<button data-co="' + esc(c) + '">' + esc(coLabel(c)) + '</button>' : '';
      }).join('') + '</div></div></div><article class="story">' + storyDiagram(s);
    s.sections.forEach(function (sec) {
      h += '<h3>' + esc(sec.h) + '</h3>' + sec.p.map(function (p) { return '<p>' + storyText(p, s) + '</p>'; }).join('');
    });
    h += '<div class="story-sources"><h4>Sources</h4><ol>' + s.sources.map(function (u) {
      return '<li><a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(u.replace(/^https?:\/\/(www\.)?/, '')) + '</a></li>';
    }).join('') + '</ol><p class="about-line" style="margin-top:14px">Numbered notes point to these sources. Technology details come from each technology\'s own entry and paper.</p></div>' +
      '<nav class="story-nav">' +
      (prev ? '<button data-story="' + esc(prev.id) + '"><small>← Previous</small>' + esc(prev.title) + '</button>' : '<span></span>') +
      (next ? '<button data-story="' + esc(next.id) + '"><small>Next →</small>' + esc(next.title) + '</button>' : '<button data-story-index><small>Done</small>All stories</button>') +
      '</nav></article>';
    $('#stories').innerHTML = h;
    $('#view-stories').scrollTop = 0;
    setHash('story-' + id);
  }

  /* ================================================================ learn */
  var LE = { list: [], byId: {} };

  function usesLesson(t, L) {
    return (t.methods || []).some(function (m) { return (L.methods || []).indexOf(m) !== -1; }) ||
      (L.cats || []).indexOf(t.cat) !== -1;
  }
  function lessonTechs(L) {
    return DB.techs.filter(function (t) { return usesLesson(t, L); })
      .sort(function (a, b) { return b.impact - a.impact || dateKey(b) - dateKey(a); });
  }
  function lessonsFor(t) { return LE.list.filter(function (L) { return usesLesson(t, L); }); }

  function renderLearn() {
    var lj = DB.extra.learn;
    if (!lj) { document.querySelectorAll('[data-view="learn"]').forEach(function (b) { b.hidden = true; }); return; }
    LE.list = lj.lessons;
    LE.list.forEach(function (L) { LE.byId[L.id] = L; });
    learnIndex();
    $('#view-learn').addEventListener('click', function (e) {
      var b = e.target.closest('[data-lesson]');
      if (b) { openLesson(b.dataset.lesson); return; }
      b = e.target.closest('[data-learn-index]');
      if (b) { learnIndex(); clearHash('learn-'); $('#view-learn').scrollTop = 0; return; }
      b = e.target.closest('[data-goto]');
      if (b) openTech(b.dataset.goto);
    });
  }

  function lessonCard(L) {
    return '<button class="lcard" data-lesson="' + esc(L.id) + '"><span class="lc-ic" aria-hidden="true">' + esc(L.icon || '') + '</span>' +
      '<h3>' + esc(L.title) + '</h3><p>' + esc(L.one) + '</p><span class="lc-tag">' +
      (L.demo ? 'Interactive · ' : '') + lessonTechs(L).length + ' technologies use it →</span></button>';
  }

  function learnIndex() {
    $('#learn').innerHTML = '<div class="page"><div class="page-head"><div class="kick">Learn</div>' +
      '<h2>The ideas behind robot intelligence, explained simply</h2>' +
      '<p>No maths needed. Each idea comes with an everyday analogy, a picture or a demo you can play with, and the real models that use it.</p></div>' +
      '<div class="learn-index">' + LE.list.map(lessonCard).join('') + '</div></div>';
  }

  function openLesson(id) {
    var L = LE.byId[id];
    if (!L) { show('learn'); return; }
    closeDrawer();
    if (state.view !== 'learn') show('learn');
    var i = LE.list.indexOf(L), next = LE.list[i + 1];
    var techs = lessonTechs(L).slice(0, 18);
    var h = '<div class="page"><div class="lesson"><button class="lesson-back" data-learn-index>← All ideas</button>' +
      '<div class="kick">' + esc(L.tag || 'Learn') + '</div><h2>' + esc(L.title) + '</h2><p class="one">' + esc(L.one) + '</p>' +
      '<div class="analogy"><span class="ai" aria-hidden="true">💡</span><div><b>Think of it like this</b><p>' + esc(L.analogy) + '</p></div></div>' +
      '<div id="lesson-demo"></div>';
    L.sections.forEach(function (s) {
      h += '<h3>' + esc(s.h) + '</h3>';
      if (s.steps) h += '<ol class="steps">' + s.steps.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol>';
      (s.p || []).forEach(function (p) { h += '<p>' + esc(p) + '</p>'; });
    });
    if (techs.length) {
      h += '<h3>Where it shows up</h3><div class="shows-up">' + techs.map(function (t) {
        var c = DB.catById[t.cat];
        return '<button data-goto="' + esc(t.id) + '"><i style="background:' + esc(c ? c.color : '') + '"></i>' + esc(t.name) +
          '<span class="y">' + t.year + '</span></button>';
      }).join('') + '</div>';
    }
    h += '<nav class="story-nav" style="margin-top:44px"><button data-learn-index><small>← Back</small>All ideas</button>' +
      (next ? '<button data-lesson="' + esc(next.id) + '"><small>Next idea →</small>' + esc(next.title) + '</button>' : '<span></span>') +
      '</nav></div></div>';
    $('#learn').innerHTML = h;
    if (window.RobotDemos && (L.demo || L.diagram)) RobotDemos.mount($('#lesson-demo'), L.demo || L.diagram);
    $('#view-learn').scrollTop = 0;
    setHash('learn-' + id);
  }

  /* ---------------------------------------------------------- hash links */
  function setHash(h) { if (location.hash !== '#' + h) history.replaceState(null, '', '#' + h); }
  function clearHash(prefix) {
    if (location.hash.indexOf('#' + prefix) === 0) history.replaceState(null, '', location.pathname + location.search);
  }

  /* ------------------------------------------------------------ list view */
  function badge(t) {
    var c = DB.catById[t.cat];
    var out = '<span class="badge cat">' + esc(c ? c.short : t.cat) + '</span>' +
      '<span class="badge ' + t.license + '">' + esc(LICENSE_LABEL[t.license] || t.license) + '</span>';
    if (t.confidence === 'medium') out += '<span class="badge verify" title="Lower-confidence entry: verify details before citing">verify</span>';
    return out;
  }

  function orgNames(t) {
    return (t.orgs || []).map(function (o) {
      return DB.labById[o] ? DB.labById[o].name : o;
    });
  }

  function renderGrid(list) {
    var g = $('#grid');
    g.innerHTML = '';
    if (!list.length) { g.appendChild(el('div', 'empty', 'Nothing matches those filters.')); return; }
    var frag = document.createDocumentFragment();
    list.forEach(function (t) {
      var c = DB.catById[t.cat];
      var card = el('div', 'card');
      card.style.setProperty('--c', c ? c.color : '#888');
      card.innerHTML =
        '<div class="card-top">' + badge(t) +
        '<span class="yr">' + t.year + (t.month ? '.' + String(t.month).padStart(2, '0') : '') + '</span></div>' +
        '<h3>' + esc(t.name) + '</h3>' +
        '<p class="tagline">' + esc(t.tagline || '') + '</p>' +
        '<div class="meta">' +
        orgNames(t).slice(0, 3).map(function (n) { return '<span class="orgpill">' + esc(n) + '</span>'; }).join('') +
        (t.tags || []).slice(0, 3).map(function (n) { return '<span class="tagpill">' + esc(n) + '</span>'; }).join('') +
        '</div>';
      card.addEventListener('click', function () { openTech(t.id); });
      frag.appendChild(card);
    });
    g.appendChild(frag);
  }

  /* -------------------------------------------------------- timeline view */
  function renderTimeline(list) {
    var wrap = $('#timeline');
    wrap.innerHTML = '';
    if (!list.length) { wrap.appendChild(el('div', 'empty', 'Nothing matches those filters.')); return; }
    var byYear = {};
    list.forEach(function (t) { (byYear[t.year] = byYear[t.year] || []).push(t); });
    var years = Object.keys(byYear).map(Number).sort(function (a, b) {
      return state.sort === 'oldest' ? a - b : b - a;
    });
    var frag = document.createDocumentFragment();
    years.forEach(function (y) {
      var row = el('div', 'tl-year');
      row.appendChild(el('div', 'tl-year-label', String(y)));
      var track = el('div', 'tl-track');
      var items = el('div', 'tl-items');
      byYear[y].sort(function (a, b) { return (b.month || 0) - (a.month || 0); }).forEach(function (t) {
        var c = DB.catById[t.cat];
        var it = el('div', 'tl-item',
          '<span class="n">' + esc(t.name) + '</span>' +
          '<span class="o">' + esc((orgNames(t)[0] || '').split(' — ')[0].split(' (')[0]) + '</span>');
        it.style.setProperty('--c', c ? c.color : '#888');
        it.addEventListener('click', function () { openTech(t.id); });
        items.appendChild(it);
      });
      track.appendChild(items);
      row.appendChild(track);
      frag.appendChild(row);
    });
    wrap.appendChild(frag);
  }

  /* ------------------------------------------------------------ labs view */
  function renderLabs() {
    var g = $('#labs-grid');
    var frag = document.createDocumentFragment();
    DB.labs.forEach(function (l) {
      var count = DB.techs.filter(function (t) { return (t.orgs || []).indexOf(l.id) !== -1; }).length;
      var card = el('div', 'lab-card');
      var links = Object.keys(l.sources || {}).map(function (k) {
        return '<a href="' + esc(l.sources[k]) + '" target="_blank" rel="noopener">' + esc(k) + '</a>';
      }).join('');
      card.innerHTML =
        '<div class="card-top">' +
        '<span class="prio p' + l.priority + '">P' + l.priority + '</span>' +
        '<span class="badge cat" style="--c:var(--accent)">' + esc(l.type) + '</span>' +
        '<span class="yr">' + count + ' entr' + (count === 1 ? 'y' : 'ies') + '</span></div>' +
        '<h3>' + esc(l.name) + '</h3>' +
        '<div class="loc">' + esc(l.country) + ' · focus: ' +
        (l.focus || []).map(function (f) { return esc(DB.catById[f] ? DB.catById[f].short : f); }).join(', ') + '</div>' +
        '<p>' + esc(l.notes || '') + '</p>' +
        '<div class="lab-links">' + links + '</div>';
      frag.appendChild(card);
    });
    g.appendChild(frag);
  }

  /* ---------------------------------------------------------------- graph */
  function initGraph() {
    var canvas = $('#graph-canvas');
    var tip = $('#graph-tip');
    graph = new TechGraph(canvas, {
      onSelect: function (id) { openTech(id); },
      onBlank: function () { graph.select(null); },
      onHover: function (n, p) {
        if (!n) { tip.style.opacity = 0; return; }
        var t = DB.byId[n.id];
        var c = DB.catById[t.cat];
        tip.innerHTML = '<strong>' + esc(t.name) + '</strong>' +
          '<em>' + esc(c ? c.name : t.cat) + ' · ' + t.year + ' · ' +
          esc(LICENSE_LABEL[t.license] || t.license) + '</em><br>' + esc(t.tagline || '');
        tip.style.left = p.x + 'px';
        tip.style.top = (p.y - 14) + 'px';
        tip.style.opacity = 1;
      }
    });
    // measure first: the layout shapes itself to the canvas, so it needs to know
    // the canvas before the nodes are placed
    graph.resize();
    graph.setData(DB.techs, DB.cats);
    graph.fit();
    requestAnimationFrame(function () { graph.resize(); graph.fit(); });

    var rt = null;
    window.addEventListener('resize', function () {
      graph.resize();
      graph.fit();
      // reshaping the cluster ring is only worth doing once the resize has settled
      clearTimeout(rt);
      rt = setTimeout(function () { graph.reflowIfNeeded(); }, 200);
    });
  }

  /* --------------------------------------------------------------- methods */
  function methodChip(id, asButton) {
    var m = DB.methodById[id];
    if (!m) return '';
    var f = DB.facetById[m.facet];
    var tag = asButton ? 'button' : 'span';
    return '<' + tag + ' class="mchip" style="--c:' + esc(f ? f.color : '') + '"' +
      (asButton ? ' data-method="' + esc(id) + '" title="' + esc(m.blurb) + '"' : '') + '>' +
      esc(m.name) + '</' + tag + '>';
  }

  /* Methods in facet order, the order they are listed in everywhere. */
  function methodColumns() {
    var cols = [];
    DB.facets.forEach(function (f) {
      DB.methods.forEach(function (m) { if (m.facet === f.id) cols.push(m); });
    });
    return cols;
  }

  function renderMethodFilter() {
    var sel = $('#method-filter');
    DB.facets.forEach(function (f) {
      var g = el('optgroup');
      g.label = f.name;
      DB.methods.forEach(function (m) {
        if (m.facet !== f.id) return;
        var o = el('option', null, esc(m.name));
        o.value = m.id;
        g.appendChild(o);
      });
      sel.appendChild(g);
    });
  }

  function setMethod(id) {
    state.method = id || '';
    $('#method-filter').value = state.method;
    applyFilters();
  }

  /* Method threads. Methods (grouped by facet) on the left, domains on the right, and a
     thread wherever technologies in that domain use the method, as thick as how many do.
     Hovering a method or a domain lights its threads and fills the side panel; clicking a
     domain toggles that domain's filter, and the panel can filter the site by a method. */
  var threads = { list: [], focus: null, users: {}, links: [] };   // focus: { kind: 'method' | 'cat', id }

  function renderThreads(list) {
    threads.list = list;
    if (state.view !== 'methods') return;   // a hidden view measures 0 wide; show() draws it
    var wrap = $('#threads');
    if (!list.length) { wrap.innerHTML = '<div class="empty">Nothing matches those filters.</div>'; return; }

    var cols = methodColumns();
    var users = {};
    cols.forEach(function (m) { users[m.id] = []; });
    list.forEach(function (t) { (t.methods || []).forEach(function (m) { if (users[m]) users[m].push(t); }); });
    var newest = function (a, b) { return (b.year * 12 + (b.month || 0)) - (a.year * 12 + (a.month || 0)); };
    cols.forEach(function (m) { users[m.id].sort(newest); });
    var cats = DB.cats.filter(function (c) { return list.some(function (t) { return t.cat === c.id; }); });

    var totalUses = 0;
    cols.forEach(function (m) { totalUses += users[m.id].length; });
    // a filtered list has few threads; scale them up so the picture still fills the space
    var K = Math.max(0.9, Math.min(6, 560 / Math.max(1, totalUses)));

    wrap.innerHTML = '<div class="th-chart"><svg role="img" aria-label="Methods linked to the domains that use them"></svg></div>' +
      '<aside class="th-side" id="th-side"></aside>';
    var box = wrap.querySelector('.th-chart');
    // label columns are fixed by the longest names; the threads take what is left,
    // and below that the chart scrolls sideways rather than squeezing its labels
    var W = Math.max(660, box.clientWidth);
    var x0 = 234, x1 = W - 200;

    // method rows: each as tall as its threads, with a floor so its label fits
    var y = 22, mNode = {}, lastF = null;
    cols.forEach(function (m) {
      if (lastF && lastF !== m.facet) y += 18;
      lastF = m.facet;
      var h = users[m.id].length * K;
      mNode[m.id] = { y: y, h: h, row: Math.max(h, 14), off: 0 };
      y += mNode[m.id].row + 3;
    });
    var H = y + 8;

    // domain blocks: sized by their share of all threads, spread over the same height
    var uses = {};
    cats.forEach(function (c) { uses[c.id] = 0; });
    list.forEach(function (t) { uses[t.cat] += (t.methods || []).filter(function (m) { return users[m]; }).length; });
    var sum = 0;
    cats.forEach(function (c) { sum += uses[c.id] * K; });
    var gap = cats.length > 1 ? Math.max(14, (H - 30 - sum) / (cats.length - 1)) : 0;
    H = Math.max(H, 30 + sum + gap * (cats.length - 1));
    var dy = 22, dNode = {};
    cats.forEach(function (c) { dNode[c.id] = { y: dy, h: Math.max(uses[c.id] * K, 3), off: 0 }; dy += uses[c.id] * K + gap; });

    var links = [];
    cols.forEach(function (m) {
      var by = {};
      users[m.id].forEach(function (t) { by[t.cat] = (by[t.cat] || 0) + 1; });
      cats.forEach(function (c) { if (by[c.id]) links.push({ m: m.id, c: c.id, n: by[c.id], w: by[c.id] * K }); });
    });
    // stack threads in method order at both ends so they never cross inside a block
    links.forEach(function (l) { var n = mNode[l.m]; l.ya = n.y + n.off + l.w / 2; n.off += l.w; });
    links.forEach(function (l) { var n = dNode[l.c]; l.yb = n.y + n.off + l.w / 2; n.off += l.w; });

    var mid = (x0 + x1) / 2;
    var s = '';
    links.forEach(function (l, i) {
      s += '<path class="th-rib" data-i="' + i + '" data-m="' + esc(l.m) + '" stroke="' +
        esc(DB.catById[l.c].color) + '" stroke-width="' + Math.max(l.w, 0.8).toFixed(2) + '" d="M' + x0 + ',' +
        l.ya.toFixed(1) + ' C' + mid + ',' + l.ya.toFixed(1) + ' ' + mid + ',' + l.yb.toFixed(1) + ' ' + x1 + ',' + l.yb.toFixed(1) + '"/>';
    });
    lastF = null;
    cols.forEach(function (m) {
      var n = mNode[m.id], f = DB.facetById[m.facet], cy = n.y + Math.min(n.row, 14) / 2 + 4;
      if (lastF !== m.facet) {
        s += '<text class="th-facet" x="0" y="' + (n.y - 6) + '" fill="' + esc(f.color) + '">' + esc(f.name.toUpperCase()) + '</text>';
        lastF = m.facet;
      }
      var cnt = users[m.id].length;
      s += '<g class="th-m' + (cnt ? '' : ' none') + '" data-m="' + esc(m.id) + '">' +
        '<title>' + esc(m.name + ' — ' + (m.blurb || '')) + '</title>' +
        '<rect class="hit" x="0" y="' + (n.y - 1.5) + '" width="' + x0 + '" height="' + (n.row + 3) + '"/>' +
        '<rect x="' + (x0 - 4) + '" y="' + n.y + '" width="4" height="' + Math.max(n.h, 1) + '" fill="' + esc(f.color) + '"/>' +
        '<text class="lab" x="' + (x0 - 34) + '" y="' + cy + '" text-anchor="end">' + esc(m.name) + '</text>' +
        '<text class="num" x="' + (x0 - 12) + '" y="' + cy + '" text-anchor="end">' + cnt + '</text></g>';
    });
    cats.forEach(function (c) {
      var n = dNode[c.id], cy = n.y + n.h / 2 + 4;
      var cnt = list.filter(function (t) { return t.cat === c.id; }).length;
      s += '<g class="th-c" data-c="' + esc(c.id) + '"><title>' + esc(c.name + ' — ' + (c.blurb || '')) + '</title>' +
        '<rect class="hit" x="' + x1 + '" y="' + (n.y - 3) + '" width="' + (W - x1) + '" height="' + (n.h + 6) + '"/>' +
        '<rect x="' + x1 + '" y="' + n.y + '" width="5" height="' + n.h + '" fill="' + esc(c.color) + '"/>' +
        '<text class="lab" x="' + (x1 + 14) + '" y="' + cy + '" fill="' + esc(c.color) + '">' + esc(shortName(c)) + '</text>' +
        '<text class="num" x="' + (W - 4) + '" y="' + cy + '" text-anchor="end">' + cnt + '</text></g>';
    });
    var svg = box.querySelector('svg');
    H = Math.ceil(H);
    svg.setAttribute('width', W);
    svg.setAttribute('height', H);
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.innerHTML = s;

    threads.users = users;
    threads.links = links;
    // keep whatever was being traced, if it is still on screen
    var f = threads.focus;
    if (state.method && users[state.method]) focusThreads({ kind: 'method', id: state.method });
    else if (f && (f.kind === 'method' ? users[f.id] && users[f.id].length : uses[f.id] != null)) focusThreads(f);
    else focusThreads(null);
  }

  function focusThreads(f) {
    threads.focus = f;
    var wrap = $('#threads');
    var on = function (l) { return f.kind === 'method' ? l.m === f.id : l.c === f.id; };
    wrap.querySelectorAll('.th-rib').forEach(function (p) {
      var l = threads.links[+p.dataset.i];
      p.classList.toggle('lit', !!f && on(l));
      p.classList.toggle('dim', !!f && !on(l));
    });
    wrap.querySelectorAll('.th-m').forEach(function (g) { g.classList.toggle('hot', !!f && f.kind === 'method' && g.dataset.m === f.id); });
    wrap.querySelectorAll('.th-c').forEach(function (g) {
      g.classList.toggle('hot', !!f && f.kind === 'cat' && g.dataset.c === f.id);
      g.classList.toggle('on', state.cats.has(g.dataset.c));
    });

    var list = threads.list, users = threads.users;
    var techLi = function (t) {
      var c = DB.catById[t.cat];
      return '<li><button data-goto="' + esc(t.id) + '"><i style="background:' + esc(c ? c.color : '') + '"></i>' +
        '<span class="n">' + esc(t.name) + '</span><span class="y">' + t.year + '</span></button></li>';
    };
    var methodLi = function (m, n) {
      var fc = DB.facetById[m.facet];
      return '<li><button data-focus-m="' + esc(m.id) + '"><i style="background:' + esc(fc ? fc.color : '') + '"></i>' +
        '<span class="n">' + esc(m.name) + '</span><span class="y">' + n + '</span></button></li>';
    };
    var ranked = function (inCat) {
      return methodColumns().map(function (m) {
        return [m, users[m.id].filter(function (t) { return !inCat || t.cat === inCat; }).length];
      }).filter(function (p) { return p[1]; }).sort(function (a, b) { return b[1] - a[1]; });
    };
    var h;
    if (f && f.kind === 'method') {
      var m = DB.methodById[f.id], fc = DB.facetById[m.facet], u = users[f.id];
      h = '<div class="kick" style="color:' + esc(fc.color) + '">' + esc(fc.name) + '</div><h3>' + esc(m.name) + '</h3>' +
        (m.blurb ? '<p>' + esc(m.blurb) + '</p>' : '') +
        '<div class="sub">' + u.length + ' technolog' + (u.length === 1 ? 'y' : 'ies') + ', newest first</div>' +
        '<ul>' + u.map(techLi).join('') + '</ul>' +
        '<button class="btn" data-filter-m="' + esc(m.id) + '">' +
        (state.method === m.id ? 'clear this method filter' : 'show only these technologies') + '</button>';
    } else if (f && f.kind === 'cat') {
      var c = DB.catById[f.id];
      var n = list.filter(function (t) { return t.cat === f.id; }).length;
      h = '<div class="kick" style="color:' + esc(c.color) + '">Domain · ' + n + ' technologies</div><h3>' + esc(c.name) + '</h3>' +
        (c.blurb ? '<p>' + esc(c.blurb) + '</p>' : '') + '<div class="sub">Methods it uses most</div>' +
        '<ul>' + ranked(f.id).map(function (p) { return methodLi(p[0], p[1]); }).join('') + '</ul>' +
        '<button class="btn" data-filter-c="' + esc(c.id) + '">' +
        (state.cats.has(c.id) ? 'remove this domain filter' : 'show only this domain') + '</button>';
    } else {
      var all = ranked(null);
      h = '<div class="kick">How to read this</div><h3>' + list.length + ' technologies, ' + all.length + ' methods</h3>' +
        '<p>Each thread joins a method to a domain. The thicker the thread, the more technologies in that domain use the method. ' +
        'Hover a method or a domain to trace it.</p><div class="sub">Most-used methods</div>' +
        '<ul>' + all.slice(0, 14).map(function (p) { return methodLi(p[0], p[1]); }).join('') + '</ul>';
    }
    $('#th-side').innerHTML = h;
  }

  /* threads of one method lit for a moment, without changing the side panel */
  function previewMethod(id) {
    $('#threads').querySelectorAll('.th-rib').forEach(function (p) {
      p.classList.toggle('peek', !!id && p.dataset.m === id);
    });
  }

  function wireThreads() {
    var wrap = $('#threads');
    wrap.addEventListener('mouseover', function (e) {
      // the side panel is where you go to click a name, so hovering a method listed
      // there only previews its threads instead of replacing the list under the pointer
      var p = e.target.closest('[data-focus-m]');
      if (p) { previewMethod(p.dataset.focusM); return; }
      var g = e.target.closest('.th-m:not(.none), .th-c');
      if (!g) return;
      var f = g.dataset.c ? { kind: 'cat', id: g.dataset.c } : { kind: 'method', id: g.dataset.m };
      var cur = threads.focus;
      if (!cur || cur.kind !== f.kind || cur.id !== f.id) focusThreads(f);
    });
    wrap.addEventListener('mouseout', function (e) {
      if (e.target.closest('[data-focus-m]')) previewMethod(null);
    });
    wrap.addEventListener('click', function (e) {
      var b = e.target.closest('[data-goto]');
      if (b) { openTech(b.dataset.goto); return; }
      b = e.target.closest('[data-filter-m]');
      if (b) { setMethod(state.method === b.dataset.filterM ? '' : b.dataset.filterM); return; }
      b = e.target.closest('[data-filter-c]');
      if (b) { toggleCat(b.dataset.filterC); return; }
      b = e.target.closest('[data-focus-m]');
      if (b) { focusThreads({ kind: 'method', id: b.dataset.focusM }); return; }
      // taps on a phone have no hover, so a tap on the chart traces too
      var g = e.target.closest('.th-m:not(.none)');
      if (g) { focusThreads({ kind: 'method', id: g.dataset.m }); return; }
      g = e.target.closest('.th-c');
      if (g) focusThreads({ kind: 'cat', id: g.dataset.c });
    });
    var rt = null;
    window.addEventListener('resize', function () {
      clearTimeout(rt);
      rt = setTimeout(function () { renderThreads(threads.list); }, 120);
    });
  }

  /* --------------------------------------------------------------- drawer */
  function openTech(id) {
    var t = DB.byId[id];
    if (!t) return;
    var c = DB.catById[t.cat];
    var head = $('#drawer-head'), body = $('#drawer-body');
    head.style.setProperty('--c', c ? c.color : '#888');
    $('#drawer').style.setProperty('--c', c ? c.color : '#888');
    head.innerHTML =
      '<div class="kicker">' + esc(c ? c.name : t.cat) + '</div>' +
      '<h2>' + esc(t.name) + '</h2>' +
      (t.full_name ? '<div class="fullname">' + esc(t.full_name) + '</div>' : '') +
      '<div class="card-top" style="margin-top:10px">' + badge(t) +
      '<span class="yr">' + t.year + (t.month ? '.' + String(t.month).padStart(2, '0') : '') + '</span></div>';
    body.innerHTML = '<div class="loading">loading ' + esc(t.detailPath) + ' …</div>';

    $('#drawer').classList.add('open');
    $('#drawer').setAttribute('aria-hidden', 'false');
    $('#scrim').classList.add('open');
    if (graph) graph.select(id);
    if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);

    loadDetail(t).then(function (d) {
      body.innerHTML = renderDetail(t, d);
      body.querySelectorAll('[data-goto]').forEach(function (b) {
        b.addEventListener('click', function () { openTech(b.getAttribute('data-goto')); });
      });
      body.querySelectorAll('[data-lesson]').forEach(function (b) {
        b.addEventListener('click', function () { openLesson(b.getAttribute('data-lesson')); });
      });
      body.querySelectorAll('[data-co]').forEach(function (b) {
        b.addEventListener('click', function () { openCompany(b.getAttribute('data-co')); });
      });
      // a method chip filters the site to everything else that uses that method
      body.querySelectorAll('[data-method]').forEach(function (b) {
        b.addEventListener('click', function () {
          closeDrawer();
          show('methods');
          setMethod(b.getAttribute('data-method'));
        });
      });
      body.scrollTop = 0;
    }).catch(function (e) {
      body.innerHTML = '<div class="notice">Detail file <code>' + esc(t.detailPath) +
        '</code> could not be loaded: ' + esc(e.message) + '</div>';
    });
  }

  function loadDetail(t) {
    if (detailCache.has(t.id)) return Promise.resolve(detailCache.get(t.id));
    return fetch(t.detailPath).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (d) { detailCache.set(t.id, d); return d; });
  }

  function ul(items, cls) {
    return '<ul class="' + (cls || '') + '">' + (items || []).map(function (i) {
      return '<li>' + esc(i) + '</li>';
    }).join('') + '</ul>';
  }

  function relBtn(id, arrow) {
    var t = DB.byId[id];
    if (!t) return '';
    return '<button data-goto="' + esc(id) + '"><span class="arrow">' + arrow + '</span>' + esc(t.name) + '</button>';
  }

  function renderDetail(t, d) {
    var parents = (t.parents || []).map(function (p) { return relBtn(p, '↖'); }).join('');
    var children = (t._children || []).map(function (p) { return relBtn(p, '↳'); }).join('');
    var infl = (t.influences || []).map(function (p) { return relBtn(p, '⇠'); }).join('');

    var h = '';
    if (t.confidence === 'medium') {
      h += '<div class="sect"><div class="notice">Lower-confidence entry. Organisation, date or link ' +
        'may need checking against a primary source before you cite it.</div></div>';
    }
    h += '<div class="sect"><h4>Summary</h4><p>' + esc(d.summary || '') + '</p></div>';
    if (d.innovation && d.innovation.length)
      h += '<div class="sect"><h4>Key innovation</h4>' + ul(d.innovation) + '</div>';
    if (d.matters && d.matters.length)
      h += '<div class="sect"><h4>Why it matters</h4>' + ul(d.matters) + '</div>';
    if (d.limits && d.limits.length)
      h += '<div class="sect limits"><h4>Limitations</h4>' + ul(d.limits) + '</div>';

    h += '<div class="sect"><h4>Facts</h4><dl class="kv">' +
      '<dt>Year</dt><dd>' + t.year + (t.month ? ', month ' + t.month : '') + '</dd>' +
      '<dt>Domain</dt><dd>' + esc(DB.catById[t.cat] ? DB.catById[t.cat].name : t.cat) + '</dd>' +
      '<dt>Origin</dt><dd>' + orgNames(t).map(esc).join('<br>') + '</dd>' +
      '<dt>Access</dt><dd>' + esc(LICENSE_LABEL[t.license] || t.license) + '</dd>' +
      (t.tags && t.tags.length ? '<dt>Tags</dt><dd>' + t.tags.map(esc).join(' · ') + '</dd>' : '') +
      '<dt>Influence</dt><dd class="impact" title="' + t.impact + ' of 5">' +
        '<i class="on"></i>'.repeat(t.impact) + '<i></i>'.repeat(5 - t.impact) + '</dd>' +
      '</dl></div>';

    if ((t.methods || []).length) {
      h += '<div class="sect"><h4>Methods</h4><dl class="mfacets">';
      DB.facets.forEach(function (f) {
        var mine = t.methods.filter(function (m) { return DB.methodById[m] && DB.methodById[m].facet === f.id; });
        if (!mine.length) return;
        h += '<dt>' + esc(f.name) + '</dt><dd>' + mine.map(function (m) { return methodChip(m, true); }).join('') + '</dd>';
      });
      h += '</dl></div>';
    }

    var lessons = lessonsFor(t);
    if (lessons.length)
      h += '<div class="sect"><h4>Learn the idea</h4><div class="learn-links">' + lessons.map(function (L) {
        return '<button data-lesson="' + esc(L.id) + '">' + esc((L.icon ? L.icon + ' ' : '') + L.title) + ' →</button>';
      }).join('') + '</div></div>';
    var orgBtns = (t.orgs || []).filter(function (o) { return CO.ready && CO.graph.byId[o]; });
    if (orgBtns.length)
      h += '<div class="sect"><h4>On the company map</h4><div class="rel">' + orgBtns.map(function (o) {
        return '<button data-co="' + esc(o) + '">' + esc(coLabel(o)) + ' →</button>';
      }).join('') + '</div></div>';

    if (d.lineage)
      h += '<div class="sect"><h4>Lineage</h4><p>' + esc(d.lineage) + '</p></div>';

    if (parents || infl || children) {
      h += '<div class="sect"><h4>Related</h4>';
      if (parents) h += '<div class="rel-label">Derives from</div><div class="rel">' + parents + '</div>';
      if (infl) h += '<div class="rel-label">Influenced by</div><div class="rel">' + infl + '</div>';
      if (children) h += '<div class="rel-label">Descendants</div><div class="rel">' + children + '</div>';
      h += '</div>';
    }

    if (d.links && d.links.length)
      h += '<div class="sect"><h4>Sources</h4><div class="links">' + d.links.map(function (l) {
        return '<a href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.label) + ' ↗</a>';
      }).join('') + '</div></div>';

    h += '<div class="sect"><h4>Record</h4><dl class="kv">' +
      '<dt>Detail file</dt><dd style="font-family:var(--mono);font-size:11.5px">' + esc(t.detailPath) + '</dd>' +
      '<dt>Added</dt><dd>' + esc(d.added || 'unknown') + '</dd>' +
      '<dt title="When this entry\'s content last changed — not when the site was rebuilt">Updated</dt>' +
      '<dd>' + esc(d.updated || 'unknown') +
      (d.added && d.updated === d.added
        ? ' <span style="color:var(--ink-3)">(unchanged since)</span>' : '') + '</dd>' +
      '</dl></div>';
    return h;
  }

  function closeDrawer() {
    $('#drawer').classList.remove('open');
    $('#drawer').setAttribute('aria-hidden', 'true');
    $('#scrim').classList.remove('open');
    if (graph) graph.select(null);
    var hid = decodeURIComponent(location.hash.replace(/^#/, ''));
    if (hid && DB.byId && DB.byId[hid]) history.replaceState(null, '', location.pathname + location.search);
  }

  function openFromHash() {
    var id = decodeURIComponent(location.hash.replace(/^#/, ''));
    var m = /^(company|story|learn)-(.+)$/.exec(id);
    if (m) {
      if (m[1] === 'company') { show('companies'); openCompany(m[2]); }
      else if (m[1] === 'story') openStory(m[2]);
      else openLesson(m[2]);
      return;
    }
    if (id && DB.byId[id]) {
      openTech(id);
      if (graph) graph.focusOn(id);
    }
  }

  /* ----------------------------------------------------------------- wire */
  function show(v) {
    state.view = v;
    document.querySelectorAll('.tab').forEach(function (b) {
      b.setAttribute('aria-selected', String(b.dataset.view === v));
    });
    document.querySelectorAll('.view').forEach(function (s) {
      s.classList.toggle('active', s.id === 'view-' + v);
    });
    // the reading views are magazines, not filtered views: they take the full width
    $('#app').classList.toggle('wide', WIDE.indexOf(v) !== -1);
    heroNet.play(v === 'home');
    $('#sort-group').style.display = (v === 'graph' || v === 'labs') ? 'none' : '';
    // a hidden canvas measures 0, so the graph only learns about a resize that
    // happened on another tab when it comes back into view
    if (v === 'graph' && graph) { graph.resize(); graph.reflowIfNeeded(); }
    if (v === 'methods') renderThreads(threads.list);
    if (v === 'companies' && CO.graph) {
      var first = !CO.graph.w;
      CO.graph.resize();
      if (first) CO.graph.fit();
    }
  }

  function wire() {
    document.querySelectorAll('.tab').forEach(function (b) {
      b.addEventListener('click', function () { show(b.dataset.view); });
    });
    var t = null;
    $('#search').addEventListener('input', function (e) {
      clearTimeout(t);
      var v = e.target.value;
      t = setTimeout(function () {
        state.q = v; applyFilters();
        // typing a search on the front page takes you to the results
        if (v.trim() && state.view === 'home') goView('list');
      }, 130);
    });
    $('#license-filter').addEventListener('change', function (e) { state.license = e.target.value; applyFilters(); });
    $('#method-filter').addEventListener('change', function (e) { setMethod(e.target.value); });
    wireThreads();
    wireHome();
    $('#year-filter').addEventListener('change', function (e) { state.year = +e.target.value; applyFilters(); });
    $('#sort-filter').addEventListener('change', function (e) { state.sort = e.target.value; applyFilters(); });
    $('#reset-filters').addEventListener('click', function () {
      state.q = ''; state.cats.clear(); state.license = ''; state.method = ''; state.year = 0; state.sort = 'newest';
      $('#search').value = ''; $('#license-filter').value = ''; $('#method-filter').value = ''; $('#year-filter').value = '0';
      $('#sort-filter').value = 'newest';
      refreshChips();
      applyFilters();
    });
    $('#filters-toggle').addEventListener('click', function () {
      var open = $('#sidebar').classList.toggle('open');
      this.setAttribute('aria-expanded', open);
      this.setAttribute('aria-label', open ? 'Hide filters' : 'Show filters');
    });
    $('#drawer-close').addEventListener('click', closeDrawer);
    $('#scrim').addEventListener('click', closeDrawer);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeDrawer();
      if (e.key === '/' && document.activeElement !== $('#search')) { e.preventDefault(); $('#search').focus(); }
    });
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
