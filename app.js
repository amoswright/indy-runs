/* Indy Runs - vanilla JS PWA. No build step. */
(function () {
  'use strict';

  var DEFAULT_ROUTER = 'https://router.project-osrm.org';
  var GEOCODER = 'https://nominatim.openstreetmap.org';
  var DEFAULT_RANGE = { unit: 'h', value: 5 };
  var R = (window.RESORTS || []).slice();
  var CA_PROV = { AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick', NL: 'Newfoundland and Labrador',
    NS: 'Nova Scotia', ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Quebec', SK: 'Saskatchewan', YT: 'Yukon', NT: 'Northwest Territories' };
  var US_ST = { AK: 'Alaska', CA: 'California', CO: 'Colorado', CT: 'Connecticut', IA: 'Iowa', ID: 'Idaho', IL: 'Illinois', MA: 'Massachusetts',
    MD: 'Maryland', ME: 'Maine', MI: 'Michigan', MN: 'Minnesota', MT: 'Montana', NC: 'North Carolina', ND: 'North Dakota', NH: 'New Hampshire',
    NJ: 'New Jersey', NY: 'New York', OR: 'Oregon', PA: 'Pennsylvania', SD: 'South Dakota', TN: 'Tennessee', UT: 'Utah', VA: 'Virginia',
    VT: 'Vermont', WA: 'Washington', WI: 'Wisconsin', WV: 'West Virginia', WY: 'Wyoming' };
  function stName(st) { return US_ST[st] || CA_PROV[st] || st; }
  var byId = {};
  R.forEach(function (r) { byId[r.id] = r; });

  /* ---------- storage ---------- */
  function load(key, dflt) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : dflt; } catch (e) { return dflt; }
  }
  function save(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* storage full/blocked */ }
  }
  var settings = load('settings', { router: DEFAULT_ROUTER });
  if (!settings.router) settings.router = DEFAULT_ROUTER;
  if (!settings.range) settings.range = { unit: DEFAULT_RANGE.unit, value: DEFAULT_RANGE.value };
  // settings.home = { name (short label), full (geocoder display name), lat, lon } - required before use
  var notes = load('notes', {});
  // routed times are only valid for the home they were fetched from
  function homeKey(h) { return h ? h.lat.toFixed(4) + ',' + h.lon.toFixed(4) : ''; }
  var liveStore = load('live', { key: '', times: {} });
  var live = settings.home && liveStore.key === homeKey(settings.home) ? liveStore.times : {}; // id -> {mins, miles}
  function saveLive() { save('live', { key: homeKey(settings.home), times: live }); }
  try { localStorage.removeItem('liveBath'); } catch (e) { }
  var filters = load('filters', { q: '', sts: [], all: false, sort: 'est', limit: 25 });
  if (!Array.isArray(filters.sts)) filters.sts = filters.st && filters.st !== 'ALL' ? [filters.st] : []; // migrate single-region filter
  delete filters.st;
  if (filters.limit == null) filters.limit = 25;
  var plan = load('plan', { start: 'home', stops: [], loop: false });
  if (plan.start === 'bath') plan.start = 'home';

  /* ---------- helpers ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var view = $('#view');
  function fmtMins(m) { m = Math.round(m); return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); }
  function fmtMiles(mi) { return Math.round(mi) + ' mi'; }
  function toMiles(m) { return m / 1609.344; }
  function haversine(a, b) {
    var rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 3958.8 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
  }
  function toast(msg) {
    var t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('show'); }, 3200);
  }
  function home() {
    var h = settings.home;
    return h ? { id: 'home', name: h.name, lat: h.lat, lon: h.lon } : null;
  }
  function homeName() { return settings.home ? settings.home.name : 'home'; }
  function node(id) { return id === 'home' ? home() : byId[id]; }
  function gname(r) {
    if (!r) return '';
    if (r.id === 'home') return r.lat.toFixed(5) + ',' + r.lon.toFixed(5);
    return r.name.replace(/\s*\(.*\)\s*$/, '') + ', ' + r.town + ', ' + r.st + (CA_PROV[r.st] ? ', Canada' : '');
  }
  function gmapsDir(points, mode) {
    var u = 'https://www.google.com/maps/dir/?api=1&travelmode=driving';
    u += '&origin=' + encodeURIComponent(points[0]);
    u += '&destination=' + encodeURIComponent(points[points.length - 1]);
    if (points.length > 2) u += '&waypoints=' + encodeURIComponent(points.slice(1, -1).join('|'));
    return u;
  }
  // Rough straight-line -> road conversion, calibrated on New England routes; routed times replace it.
  function estTrip(a, b) {
    var d = haversine(a, b);
    return { mins: 15 + d * 1.6, miles: d * 1.3 };
  }
  function homeTrip(r) {
    var l = live[r.id];
    var e = settings.home ? estTrip(settings.home, r) : { mins: 0, miles: 0 };
    return l ? { mins: l.mins, miles: l.miles != null ? l.miles : e.miles, live: true } : { mins: e.mins, miles: e.miles, live: false };
  }
  function timeLabel(r) {
    var b = homeTrip(r);
    return (b.live ? '' : '~') + fmtMins(b.mins);
  }
  function inRange(r) {
    var t = homeTrip(r), g = settings.range;
    return g.unit === 'mi' ? t.miles <= g.value : t.mins <= g.value * 60;
  }
  function rangeLabel() {
    var g = settings.range;
    return g.value + (g.unit === 'mi' ? ' mi' : (g.value === 1 ? ' hour' : ' hours'));
  }
  function inRangeList() { return R.filter(inRange); }

  /* ---------- routing (OSRM-compatible) ---------- */
  function fetchJSON(url, ms) {
    var ctl = new AbortController();
    var t = setTimeout(function () { ctl.abort(); }, ms || 15000);
    return fetch(url, { signal: ctl.signal }).then(function (res) {
      clearTimeout(t);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).catch(function (e) { clearTimeout(t); throw e; });
  }
  function coordStr(pts) { return pts.map(function (p) { return p.lon.toFixed(5) + ',' + p.lat.toFixed(5); }).join(';'); }
  function getRoute(pts) {
    var key = 'route:' + coordStr(pts);
    var cache = load('routeCache', {});
    var url = settings.router.replace(/\/$/, '') + '/route/v1/driving/' + coordStr(pts) +
      '?overview=full&geometries=geojson&steps=false';
    return fetchJSON(url, 20000).then(function (j) {
      if (j.code !== 'Ok' || !j.routes || !j.routes[0]) throw new Error(j.message || j.code || 'No route');
      var rt = j.routes[0];
      var out = { distance: rt.distance, duration: rt.duration, geometry: rt.geometry,
        legs: (rt.legs || []).map(function (l) { return { distance: l.distance, duration: l.duration }; }), ts: Date.now() };
      // keep cache small: store only recent 12
      cache[key] = out;
      var keys = Object.keys(cache);
      if (keys.length > 12) keys.sort(function (a, b) { return cache[a].ts - cache[b].ts; }).slice(0, keys.length - 12).forEach(function (k) { delete cache[k]; });
      save('routeCache', cache);
      out.fromCache = false;
      return out;
    }).catch(function (err) {
      if (cache[key]) { cache[key].fromCache = true; return cache[key]; }
      throw err;
    });
  }

  // Routed time and distance from home to every resort within ROUTE_MAX_MI (straight line). OSRM servers cap
  // table size (the public demo allows 100 coordinates), so destinations go in batches, nearest first.
  var ROUTE_MAX_MI = 900, TABLE_BATCH = 90;
  function fetchLiveTimes() {
    var h = home();
    if (!h) return Promise.reject(new Error('No home set'));
    var key = homeKey(settings.home), ok = 0;
    var near = R.filter(function (r) { return haversine(h, r) <= ROUTE_MAX_MI; })
      .sort(function (a, b) { return haversine(h, a) - haversine(h, b); });
    var batches = [];
    for (var i = 0; i < near.length; i += TABLE_BATCH) batches.push(near.slice(i, i + TABLE_BATCH));
    function one(batch) {
      var url = settings.router.replace(/\/$/, '') + '/table/v1/driving/' + coordStr([h].concat(batch)) + '?sources=0&annotations=duration,distance';
      return fetchJSON(url, 30000).then(function (j) {
        if (j.code !== 'Ok') throw new Error(j.message || j.code);
        if (key !== homeKey(settings.home)) return; // home changed while waiting
        var d = j.durations[0], ds = (j.distances || [[]])[0];
        batch.forEach(function (r, k) {
          var s = d[k + 1];
          if (s != null) { live[r.id] = { mins: s / 60, miles: ds && ds[k + 1] != null ? toMiles(ds[k + 1]) : null }; ok++; }
        });
        saveLive();
      });
    }
    return batches.reduce(function (p, b) { return p.then(function () { return one(b); }); }, Promise.resolve())
      .then(function () { return ok; }, function (e) { if (ok) return ok; throw e; });
  }

  /* ---------- snow (Open-Meteo weather model, free, no key; https://open-meteo.com, CC BY 4.0) ----------
     Model snowfall at each resort's summit elevation: totals for the last 24h/72h/120h, daily totals for the next 7 days,
     and the model's natural snow depth. These are model estimates, not the resort's own report (no man-made snow). */
  var SNOW_API = 'https://api.open-meteo.com/v1/forecast', SNOW_TTL = 3 * 3600e3, SNOW_BATCH = 50;
  var snowStore = load('snow', { ts: 0, d: {} }); // d: id -> { h24, h72, h120, depth, fc: [7 daily in], days: ['YYYY-MM-DD'] }
  var snowHook = null;   // the current view's "snow data arrived" updater; route() clears it
  var snowPending = null;
  function snowOf(r) { return snowStore.d[r.id] || null; }
  function fmtIn(x) { return x == null ? '&mdash;' : x < 0.05 ? '0' : x < 1 ? x.toFixed(1) : String(Math.round(x)); }
  function snowFc7(s) { return s ? s.fc.reduce(function (a, b) { return a + b; }, 0) : null; }
  function fetchSnow(force) {
    if (snowPending) return snowPending;
    if (!force && Date.now() - snowStore.ts < SNOW_TTL && Object.keys(snowStore.d).length) return Promise.resolve(false);
    var batches = [];
    for (var i = 0; i < R.length; i += SNOW_BATCH) batches.push(R.slice(i, i + SNOW_BATCH));
    var d = {}, ok = 0;
    function sum(a, n) { var s = 0; for (var k = Math.max(0, a.length - n); k < a.length; k++) s += a[k] || 0; return s; }
    function one(batch) {
      var url = SNOW_API + '?latitude=' + batch.map(function (r) { return r.lat; }).join(',') +
        '&longitude=' + batch.map(function (r) { return r.lon; }).join(',') +
        '&elevation=' + batch.map(function (r) { return r.summit ? Math.round(r.summit * 0.3048) : 'nan'; }).join(',') +
        '&hourly=snowfall,snow_depth&past_hours=120&forecast_hours=1&daily=snowfall_sum&past_days=0&forecast_days=7' +
        '&timezone=auto&precipitation_unit=inch&length_unit=imperial';
      return fetchJSON(url, 30000).then(function (j) {
        if (!Array.isArray(j)) j = [j];
        batch.forEach(function (r, k) {
          var x = j[k]; if (!x || !x.hourly) return;
          var sf = x.hourly.snowfall || [], sd = x.hourly.snow_depth || [];
          var hist = sf.slice(1);   // first value covers the hour before our 120h window
          var dep = sd[sd.length - 1];
          d[r.id] = {
            h24: sum(hist, 24), h72: sum(hist, 72), h120: sum(hist, 120),
            depth: dep == null ? null : dep * 12,
            fc: (x.daily.snowfall_sum || []).map(function (v) { return v || 0; }), days: x.daily.time || []
          };
          ok++;
        });
      });
    }
    snowPending = batches.reduce(function (p, b) { return p.then(function () { return one(b); }); }, Promise.resolve())
      .then(function () { return ok; }, function (e) { if (ok) return ok; throw e; })
      .then(function (n) {
        Object.keys(d).forEach(function (id) { snowStore.d[id] = d[id]; });
        snowStore.ts = Date.now(); save('snow', snowStore);
        if (snowHook) snowHook();
        return n;
      })
      .finally(function () { snowPending = null; });
    return snowPending;
  }
  function snowAge() {
    if (!snowStore.ts) return '';
    var m = Math.round((Date.now() - snowStore.ts) / 60000);
    return m < 2 ? 'just now' : m < 90 ? m + ' min ago' : Math.round(m / 60) + ' h ago';
  }
  // Snow ramp: one violet hue, light -> dark = more snow (kept apart from the blue drive-time ramp).
  var SNOW_RAMP = ['#d1c1f2', '#ad90e1', '#8b5dce', '#6938a7', '#44206f'];
  var SNOW_BINS = [{ max: 1, label: '&lt;1&Prime;' }, { max: 3, label: '1&ndash;3&Prime;' }, { max: 6, label: '3&ndash;6&Prime;' },
    { max: 12, label: '6&ndash;12&Prime;' }, { max: Infinity, label: '12&Prime;+' }];
  var SNOW_NONE = '#eef1f4', FRESH_BADGE_IN = 6;
  function snowColor(v) {
    if (v == null) return null;
    if (v < 0.05) return SNOW_NONE;
    for (var i = 0; i < SNOW_BINS.length; i++) if (v < SNOW_BINS[i].max) return SNOW_RAMP[i];
    return SNOW_RAMP[SNOW_RAMP.length - 1];
  }

  /* ---------- geocoding (OpenStreetMap Nominatim: search on submit only, no autocomplete) ---------- */
  function placeFrom(p) {
    var a = p.address || {};
    var town = a.city || a.town || a.village || a.hamlet || a.municipality || a.suburb || a.county || p.name;
    var iso = a['ISO3166-2-lvl4'] || '';
    var cc = (a.country_code || '').toUpperCase();
    var region = (cc === 'US' || cc === 'CA') && iso ? iso.split('-')[1] : (a.state || a.country || '');
    var short = [town, region].filter(Boolean).join(', ') || p.display_name.split(',').slice(0, 2).join(',');
    return { name: short, full: p.display_name, lat: +p.lat, lon: +p.lon };
  }
  function geocode(q) {
    return fetchJSON(GEOCODER + '/search?format=jsonv2&addressdetails=1&limit=6&q=' + encodeURIComponent(q), 12000)
      .then(function (arr) { return arr.map(placeFrom); });
  }
  function reverseGeocode(lat, lon) {
    return fetchJSON(GEOCODER + '/reverse?format=jsonv2&addressdetails=1&zoom=12&lat=' + lat + '&lon=' + lon, 12000)
      .then(function (p) { return p && p.lat ? placeFrom(p) : null; });
  }

  /* ---------- maps ---------- */
  var activeMap = null;
  function destroyMap() { if (activeMap) { try { activeMap.remove(); } catch (e) { } activeMap = null; } }
  function makeMap(container, center, zoom) {
    if (!window.maplibregl) { container.innerHTML = '<p class="muted small" style="padding:12px">Map library failed to load.</p>'; return null; }
    var m = new maplibregl.Map({
      container: container, center: center || (settings.home ? [settings.home.lon, settings.home.lat] : [-71.5, 44.2]), zoom: zoom || 5.2,
      attributionControl: { compact: true },
      style: { version: 8,
        sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19,
          attribution: '&copy; OpenStreetMap contributors' } },
        layers: [{ id: 'osm', type: 'raster', source: 'osm' }] }
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    activeMap = m;
    return m;
  }
  function pin(color, label) {
    var el = document.createElement('div');
    el.style.cssText = 'width:22px;height:22px;border-radius:50%;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.5);' +
      'color:#fff;font:700 11px/18px system-ui;text-align:center;background:' + color;
    el.textContent = label || '';
    return el;
  }
  function drawRoute(m, geom, pts) {
    function go() {
      if (m.getSource('route')) { m.getSource('route').setData({ type: 'Feature', geometry: geom }); }
      else {
        m.addSource('route', { type: 'geojson', data: { type: 'Feature', geometry: geom } });
        m.addLayer({ id: 'route-casing', type: 'line', source: 'route', paint: { 'line-color': '#fff', 'line-width': 8 } });
        m.addLayer({ id: 'route-line', type: 'line', source: 'route', paint: { 'line-color': '#1f7ae0', 'line-width': 5 } });
      }
      var b = new maplibregl.LngLatBounds();
      geom.coordinates.forEach(function (c) { b.extend(c); });
      m.fitBounds(b, { padding: 40, duration: 0 });
    }
    if (m.loaded()) go(); else m.once('load', go);
    pts.forEach(function (p, i) {
      new maplibregl.Marker({ element: pin(i === 0 ? '#14365d' : '#1f7ae0', i === 0 ? 'A' : String.fromCharCode(65 + i)) })
        .setLngLat([p.lon, p.lat]).addTo(m);
    });
  }

  /* ---------- photos (Wikipedia, runtime) ---------- */
  function loadPhoto(r, cb) {
    var pc = load('photos', {});
    var hit = pc[r.id];
    if (hit && Date.now() - hit.ts < 30 * 864e5) { cb(hit.none ? null : hit); return; }
    var url = 'https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrlimit=1' +
      '&gsrsearch=' + encodeURIComponent(r.wiki) + '&prop=pageimages|info&piprop=thumbnail&pithumbsize=900&inprop=url';
    fetchJSON(url, 10000).then(function (j) {
      var pages = j.query && j.query.pages ? Object.keys(j.query.pages).map(function (k) { return j.query.pages[k]; }) : [];
      var p = pages[0];
      var rec = (p && p.thumbnail) ? { src: p.thumbnail.source, title: p.title, page: p.fullurl, ts: Date.now() } : { none: true, ts: Date.now() };
      pc[r.id] = rec; save('photos', pc); cb(rec.none ? null : rec);
    }).catch(function () { cb(null); });
  }
  function profileSVG(r) {
    // simple generated mountain profile scaled by vertical drop - a placeholder, not a photo
    var h = Math.max(30, Math.min(150, r.vert / 18)), w = 600, base = 170;
    var peak = base - h;
    var d = 'M0,' + base + ' L90,' + (base - h * 0.35) + ' L190,' + (base - h * 0.55) + ' L300,' + peak +
      ' L390,' + (base - h * 0.6) + ' L480,' + (base - h * 0.3) + ' L600,' + base + ' Z';
    return '<svg viewBox="0 0 600 190" role="img" aria-label="Generated mountain profile"><rect width="600" height="190" fill="#cfe0ef"/>' +
      '<path d="' + d + '" fill="#6d8fb0"/><path d="M300,' + peak + ' L270,' + (peak + h * 0.22) + ' L300,' + (peak + h * 0.17) + ' L330,' + (peak + h * 0.24) + ' Z" fill="#fff" opacity=".9"/>' +
      '<text x="14" y="26" font-family="system-ui" font-size="15" fill="#14365d">' + esc(r.vert.toLocaleString()) + ' ft vertical (generated profile, not a photo)</text></svg>';
  }

  /* ---------- views ---------- */
  function setNav(name) {
    document.querySelectorAll('nav a').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-nav') === name); });
  }

  // "Within [5] [hours|miles]" - shared by the list and setup views
  function rangeControls() {
    var g = settings.range;
    return '<label class="small range">Within <input type="number" id="rv" min="0.5" max="2000" step="any" inputmode="decimal" value="' + esc(g.value) + '">' +
      '<select id="ru"><option value="h"' + (g.unit === 'h' ? ' selected' : '') + '>hours</option>' +
      '<option value="mi"' + (g.unit === 'mi' ? ' selected' : '') + '>miles</option></select></label>';
  }
  function bindRangeControls(onChange) {
    function apply() {
      var v = parseFloat($('#rv').value), u = $('#ru').value;
      if (!(v > 0)) return;
      settings.range = { unit: u, value: v }; save('settings', settings);
      if (onChange) onChange();
    }
    $('#ru').addEventListener('change', function () {
      // convert so switching units keeps roughly the same area (50 mph average)
      var v = parseFloat($('#rv').value) || 0, u = $('#ru').value;
      if (v > 0) $('#rv').value = u === 'mi' ? Math.round(v * 50 / 10) * 10 : Math.max(0.5, Math.round(v / 50 * 2) / 2);
      apply();
    });
    $('#rv').addEventListener('input', apply);
  }
  function updateBrand() {
    var s = $('#homeName');
    if (!s) return;
    s.innerHTML = settings.home ? 'from ' + esc(settings.home.name) + ' <u>change</u>' : '';
    s.hidden = !settings.home;
  }

  function viewSetup() {
    destroyMap(); setNav('');
    var first = !settings.home;
    var picked = settings.home ? Object.assign({}, settings.home) : null;
    view.innerHTML = '<h1>' + (first ? 'Welcome! Where do you start from?' : 'Home &amp; range') + '</h1>' +
      '<p class="small muted">Drive times and the resort list are based on your home. It is saved on this device only.</p>' +
      '<div class="card"><h3>Home city or address</h3>' +
      '<form id="gf" class="row" style="flex-wrap:nowrap"><input type="search" id="gq" placeholder="e.g. Portland, ME or 10 Main St, Burlington VT" autocomplete="off">' +
      '<button class="primary" type="submit">Search</button></form>' +
      '<div class="row" style="margin-top:6px"><button id="gps" type="button">Use my current location</button></div>' +
      '<div id="gres" class="results"></div>' +
      '<div id="gsel" class="small" style="margin-top:8px"></div></div>' +
      '<div class="card" style="margin-top:10px"><h3>Range</h3><p class="small muted">Only ski areas within this driving time or distance are listed and mapped (you can still show all).</p>' +
      '<div class="row">' + rangeControls() + '</div></div>' +
      '<div class="row" style="margin-top:12px"><button class="primary" id="gsave"' + (picked ? '' : ' disabled') + '>' + (first ? 'Start' : 'Save') + '</button>' +
      (first ? '' : '<a class="btn" href="#/">Cancel</a>') + '</div>' +
      '<p class="small muted" style="margin-top:14px">Place search by <a href="https://nominatim.openstreetmap.org/" target="_blank" rel="noopener">OpenStreetMap Nominatim</a>.</p>';
    function showPicked() {
      $('#gsel').innerHTML = picked ? 'Home: <b>' + esc(picked.name) + '</b> <span class="muted">' + esc(picked.full || '') + '</span>' : '';
      $('#gsave').disabled = !picked;
    }
    showPicked();
    var results = [];
    $('#gf').addEventListener('submit', function (e) {
      e.preventDefault();
      var q = $('#gq').value.trim(); if (!q) return;
      var out = $('#gres'); out.innerHTML = '<p class="muted small">Searching&hellip;</p>';
      geocode(q).then(function (arr) {
        results = arr;
        out.innerHTML = arr.length ? arr.map(function (p, i) {
          return '<button type="button" class="result" data-i="' + i + '"><b>' + esc(p.name) + '</b><span class="small muted">' + esc(p.full) + '</span></button>';
        }).join('') : '<p class="muted small">No places found. Try adding the state or country.</p>';
        if (arr.length === 1) { picked = arr[0]; out.querySelector('.result').classList.add('on'); showPicked(); }
      }).catch(function (err) { out.innerHTML = '<div class="warn">Search failed (' + esc(err.message || err) + '). Check your connection.</div>'; });
    });
    $('#gres').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-i]'); if (!b) return;
      picked = results[+b.getAttribute('data-i')];
      $('#gres').querySelectorAll('.result').forEach(function (x) { x.classList.toggle('on', x === b); });
      showPicked();
    });
    $('#gps').addEventListener('click', function () {
      if (!navigator.geolocation) { toast('Geolocation not available'); return; }
      $('#gsel').textContent = 'Locating…';
      navigator.geolocation.getCurrentPosition(function (pos) {
        var lat = pos.coords.latitude, lon = pos.coords.longitude;
        var fallback = { name: lat.toFixed(3) + ', ' + lon.toFixed(3), full: 'Current location', lat: lat, lon: lon };
        reverseGeocode(lat, lon).then(function (p) { picked = p || fallback; picked.lat = lat; picked.lon = lon; showPicked(); })
          .catch(function () { picked = fallback; showPicked(); });
      }, function () { toast('Could not get your location'); showPicked(); }, { timeout: 15000 });
    });
    bindRangeControls();
    $('#gsave').addEventListener('click', function () {
      if (!picked) return;
      var changed = homeKey(picked) !== homeKey(settings.home);
      settings.home = { name: picked.name, full: picked.full || '', lat: picked.lat, lon: picked.lon };
      save('settings', settings);
      updateBrand();
      if (changed) {
        live = {}; saveLive();
        fetchLiveTimes().then(function (n) {
          if (n) { toast('Routed drive times loaded for ' + n + ' resorts'); if (['', '#/', '#/map', '#/list'].indexOf(location.hash) >= 0) route(); }
        }).catch(function () { toast('Using estimated drive times (routing unavailable)'); });
      }
      if (location.hash === '#/') route(); else location.hash = '#/';
    });
  }

  function snowLine(r) {
    var x = snowOf(r); if (!x) return '';
    var fc = snowFc7(x);
    return '<div class="meta snowmeta"><span>' + (x.h72 >= FRESH_BADGE_IN ? '<i class="flake" aria-hidden="true">&#10052;</i>' : '') +
      '<b>' + fmtIn(x.h72) + ' in</b> new (72h)</span><span><b>' + fmtIn(fc) + ' in</b> next 7 days</span></div>';
  }
  function snowChart(x) {
    // 7 daily bars, one series: no legend; day labels under, values over non-zero bars; hover title per day.
    var W = 300, H = 104, top = 16, bot = 20, n = x.fc.length || 1, gap = 6, bw = (W - gap * (n - 1)) / n;
    var mx = Math.max(2, Math.max.apply(null, x.fc));
    var dn = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var bars = x.fc.map(function (v, i) {
      var day = x.days[i] ? new Date(x.days[i] + 'T12:00:00') : null;
      var lab = i === 0 ? 'Today' : day ? dn[day.getDay()] : '';
      var h = v < 0.05 ? 0 : Math.max(3, (H - top - bot) * v / mx), X = i * (bw + gap), Y = H - bot - h;
      var full = (day ? day.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : lab) + ': ' + fmtIn(v) + ' in';
      return '<g><title>' + full + '</title><rect x="' + X + '" y="0" width="' + bw + '" height="' + H + '" fill="transparent"/>' +
        (h ? '<path d="M' + X + ',' + (H - bot) + 'v' + -(h - 4) + 'a4,4 0 0 1 4,-4h' + (bw - 8) + 'a4,4 0 0 1 4,4v' + (h - 4) + 'z" class="sbar"/>' +
          '<text x="' + (X + bw / 2) + '" y="' + (Y - 4) + '" class="sval">' + fmtIn(v) + '</text>' : '') +
        '<text x="' + (X + bw / 2) + '" y="' + (H - 5) + '" class="sday">' + lab + '</text></g>';
    }).join('');
    return '<svg class="snowchart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Forecast snowfall by day">' +
      '<line x1="0" x2="' + W + '" y1="' + (H - bot) + '" y2="' + (H - bot) + '" class="sbase"/>' + bars + '</svg>';
  }
  function snowBox(r) {
    var x = snowOf(r);
    var report = r.web ? ' <a target="_blank" rel="noopener" href="' + esc(r.web) + '">Resort&rsquo;s own snow report &#8599;</a>' : '';
    if (!x) return snowPending ? '<p class="muted small">Loading snow data&hellip;</p>' :
      '<p class="muted small">No snow data yet (needs a connection). <a href="#" id="snowretry">Load it</a>.' + report + '</p>';
    var fc = snowFc7(x);
    return '<div class="stats snowstats">' +
      '<div class="stat"><b>' + fmtIn(x.h24) + ' in</b><span>new, last 24h</span></div>' +
      '<div class="stat"><b>' + fmtIn(x.h72) + ' in</b><span>new, last 3 days</span></div>' +
      '<div class="stat"><b>' + fmtIn(x.h120) + ' in</b><span>new, last 5 days</span></div>' +
      '<div class="stat"><b>' + fmtIn(fc) + ' in</b><span>forecast, next 7 days</span></div>' +
      '<div class="stat"><b>' + fmtIn(x.depth) + ' in</b><span>natural snow depth (model)</span></div></div>' +
      '<div class="small muted" style="margin:8px 0 2px">Forecast snowfall by day (in)</div>' + snowChart(x) +
      '<p class="muted small">Weather-model estimates near the summit' + (r.summit ? ' (' + r.summit.toLocaleString() + ' ft)' : '') +
      ', updated ' + snowAge() + '. Not the resort&rsquo;s report: depth counts natural snow only, so resorts that make snow ' +
      'often have far more base than this shows.' + report +
      ' <span class="nowrap">Data: <a target="_blank" rel="noopener" href="https://open-meteo.com/">Open-Meteo.com</a></span></p>';
  }
  function viewList() {
    destroyMap(); setNav('list');
    var states = Array.from(new Set(R.map(function (r) { return r.st; })));
    var byName = function (a, b) { return stName(a).localeCompare(stName(b)); };
    var usSts = states.filter(function (s) { return !CA_PROV[s]; }).sort(byName);
    var caSts = states.filter(function (s) { return CA_PROV[s]; }).sort(byName);
    filters.sts = filters.sts.filter(function (s) { return states.indexOf(s) >= 0; });
    var shown = filters.limit || Infinity; // grows with "Show more"; resets when filters change
    view.innerHTML =
      '<h1>Indy Pass ski areas near ' + esc(homeName()) + ' <a class="small" href="#/setup">change</a></h1>' +
      '<div class="controls">' +
      '<input type="search" id="q" placeholder="Search name or town" value="' + esc(filters.q) + '">' +
      '<details id="regbox" class="regbox"' + (filters.regOpen ? ' open' : '') + '><summary id="regsum"></summary>' +
      '<div class="row" style="margin:6px 0"><button type="button" class="chip" id="regall">All</button>' +
      '<button type="button" class="chip" id="reginrange">Only regions in range</button></div>' +
      '<div class="small muted">United States</div><div class="row" id="regus"></div>' +
      '<div class="small muted" style="margin-top:6px">Canada</div><div class="row" id="regca"></div></details>' +
      '<div class="row">' + rangeControls() +
      '<label class="small"><input type="checkbox" id="all"' + (filters.all ? ' checked' : '') + '> Show all</label>' +
      '<select id="sort" style="width:auto">' +
      [['est', 'Sort: drive time'], ['vert', 'Sort: vertical'], ['fresh', 'Sort: new snow (72h)'], ['fc7', 'Sort: snow forecast (7 days)'], ['snow', 'Sort: avg snowfall'], ['trails', 'Sort: trails'], ['name', 'Sort: name']]
        .map(function (o) { return '<option value="' + o[0] + '"' + (filters.sort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
      '</select>' +
      '<select id="limit" aria-label="List length" style="width:auto">' +
      [[10, 'Show 10'], [25, 'Show 25'], [50, 'Show 50'], [100, 'Show 100'], [0, 'Show all results']]
        .map(function (o) { return '<option value="' + o[0] + '"' + (+filters.limit === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') +
      '</select></div></div>' +
      '<div class="small muted" id="count"></div><div class="list" id="items"></div>' +
      '<div id="more" style="margin-top:10px"></div>' +
      '<p class="small muted">Drive times marked ~ are rough estimates; tap <a href="#/about">Info</a> to fetch live routed times.</p>';
    function regionOpts() {
      // Toggle chips for every state/province; the number is resorts in range (or all, with "Show all").
      var n = {};
      R.forEach(function (r) { if (filters.all || inRange(r)) n[r.st] = (n[r.st] || 0) + 1; });
      var chip = function (st) {
        var on = filters.sts.indexOf(st) >= 0;
        return '<button type="button" class="chip' + (on ? ' on' : '') + (n[st] ? '' : ' empty') + '" data-st="' + st + '" aria-pressed="' + on +
          '" title="' + esc(stName(st)) + '">' + st + ' <span class="n">' + (n[st] || 0) + '</span></button>';
      };
      $('#regus').innerHTML = usSts.map(chip).join('');
      $('#regca').innerHTML = caSts.map(chip).join('');
      $('#regall').classList.toggle('on', !filters.sts.length);
      var sel = filters.sts.slice().sort(byName);
      $('#regsum').textContent = 'States/provinces: ' + (!sel.length ? 'All' :
        sel.length <= 6 ? sel.join(', ') : sel.length + ' selected');
    }
    regionOpts();
    function render() {
      var q = filters.q.trim().toLowerCase();
      var rows = R.filter(function (r) {
        if (filters.sts.length && filters.sts.indexOf(r.st) < 0) return false;
        if (!filters.all && !inRange(r)) return false;
        if (q && (r.name + ' ' + r.town).toLowerCase().indexOf(q) < 0) return false;
        return true;
      });
      var s = filters.sort;
      rows.sort(function (a, b) {
        if (s === 'vert') return b.vert - a.vert;
        if (s === 'snow') return (b.avg || -1) - (a.avg || -1);
        if (s === 'fresh' || s === 'fc7') {
          var f = function (r) { var x = snowOf(r); return x ? (s === 'fresh' ? x.h72 : snowFc7(x)) : -1; };
          return f(b) - f(a) || homeTrip(a).mins - homeTrip(b).mins;
        }
        if (s === 'trails') return b.trails - a.trails;
        if (s === 'name') return a.name.localeCompare(b.name);
        return homeTrip(a).mins - homeTrip(b).mins;
      });
      regionOpts();
      var nIn = inRangeList().length;
      var vis = rows.slice(0, shown);
      $('#count').textContent = nIn + ' of ' + R.length + ' resorts within ' + rangeLabel() + ' of ' + homeName() +
        (vis.length !== nIn ? ' · showing ' + vis.length + (vis.length < rows.length ? ' of ' + rows.length + ' matches' : '') : '');
      var left = rows.length - vis.length, step = filters.limit || 25;
      $('#more').innerHTML = left > 0 ? '<button type="button" id="moreb">Show ' + Math.min(step, left) + ' more</button> ' +
        '<button type="button" id="allb">Show all ' + rows.length + '</button>' : '';
      if (!nIn && !filters.all && !q) {
        $('#items').innerHTML = '<div class="warn">No resorts in this app&rsquo;s list are within ' + esc(rangeLabel()) + ' of ' + esc(homeName()) +
          '. The list covers ' + R.length + ' Indy Pass alpine areas in the US and Canada. Widen the range or tick &ldquo;Show all&rdquo;.</div>';
        $('#more').innerHTML = '';
        return;
      }
      $('#items').innerHTML = vis.map(function (r) {
        var b = homeTrip(r);
        return '<a class="card item" href="#/r/' + r.id + '"><div><h3>' + esc(r.name) + '</h3>' +
          '<div class="small muted">' + esc(r.town) + ', ' + esc(r.st) + '</div>' +
          '<div class="meta"><span><b>' + r.vert.toLocaleString() + '</b> ft</span><span><b>' + r.trails + '</b> trails</span>' +
          '<span><b>' + r.lifts + '</b> lifts</span><span><b>' + (r.avg == null ? '&mdash;' : r.avg + ' in') + '</b> avg snow</span></div>' +
          snowLine(r) +
          '<div>' + (r.listed === false ? '<span class="tag warn">Not on current Indy list</span>' : '') +
          (r.allied ? '<span class="tag warn">Allied (discount)</span>' : '') +
          (inRange(r) ? '' : '<span class="tag warn">Outside range</span>') +
          (r.night ? '<span class="tag">Night</span>' : '') + (r.park ? '<span class="tag">Park</span>' : '') +
          (r.full ? '' : '<span class="tag">Partial data</span>') + '</div></div>' +
          '<div class="time"><span class="dot" style="background:' + bandColor(b.mins) + '"></span>' + timeLabel(r) + '</div></a>';
      }).join('') || '<p class="muted">No matches.</p>';
      if ((s === 'fresh' || s === 'fc7') && !Object.keys(snowStore.d).length)
        $('#count').textContent += ' · snow data loading…';
    }
    snowHook = render;
    function refilter() { shown = filters.limit || Infinity; save('filters', filters); render(); }
    render();
    $('#q').addEventListener('input', function (e) { filters.q = e.target.value; refilter(); });
    $('#all').addEventListener('change', function (e) { filters.all = e.target.checked; refilter(); });
    bindRangeControls(function () { shown = filters.limit || Infinity; render(); });
    $('#sort').addEventListener('change', function (e) { filters.sort = e.target.value; refilter(); });
    $('#limit').addEventListener('change', function (e) { filters.limit = +e.target.value; refilter(); });
    $('#more').addEventListener('click', function (e) {
      if (e.target.id === 'moreb') shown += filters.limit || 25;
      else if (e.target.id === 'allb') shown = Infinity;
      else return;
      render();
    });
    $('#regbox').addEventListener('toggle', function () { filters.regOpen = $('#regbox').open; save('filters', filters); });
    $('#regbox').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.id === 'regall') filters.sts = [];
      else if (b.id === 'reginrange') filters.sts = states.filter(function (st) { return R.some(function (r) { return r.st === st && inRange(r); }); });
      else {
        var st = b.getAttribute('data-st'), i = filters.sts.indexOf(st);
        if (i >= 0) filters.sts.splice(i, 1); else filters.sts.push(st);
      }
      refilter();
    });
  }

  function aboutText(r) {
    var parts = [];
    parts.push(esc(r.name) + ' is in ' + esc(r.town) + ', ' + esc(r.st) + '. It lists ' + r.vert.toLocaleString() + ' ft of vertical, ' +
      r.trails + ' trails and ' + r.lifts + ' lifts' + (r.acres ? ' across about ' + r.acres + ' acres' : '') + '.');
    if (r.avg != null) parts.push('The Indy-listed average snowfall is ' + r.avg + ' in' + (r.high ? ' (high ' + r.high + ' in)' : '') +
      '; this is a resort-reported figure, not a standardized measurement.');
    parts.push((r.night ? 'It offers night skiing' : 'It does not list night skiing') + ' and ' + (r.park ? 'has' : 'does not list') + ' a terrain park.');
    return parts.join(' ');
  }

  function viewResort(id) {
    var fromList = lastMain === '#/list';
    destroyMap(); setNav(fromList ? 'list' : 'map');
    var r = byId[id];
    if (!r) { view.innerHTML = '<p>Not found. <a href="' + lastMain + '">Back</a></p>'; return; }
    var n = notes[id] || { rating: 0, visited: false, wish: false, text: '' };
    var b = homeTrip(r);
    var indyUrl = 'https://www.indyskipass.com/our-resorts/' + r.slug;
    var near = R.filter(function (x) { return x.id !== r.id; }).map(function (x) { return { r: x, mi: haversine(r, x) }; })
      .sort(function (a, b2) { return a.mi - b2.mi; }).slice(0, 5);
    var opts = '<option value="home">' + esc(homeName()) + ' (home)</option><option value="me">My location (GPS)</option>' +
      R.filter(function (x) { return x.id !== r.id; }).map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + '</option>'; }).join('');
    view.innerHTML =
      '<p><a href="' + lastMain + '">&larr; ' + (fromList ? 'All resorts' : 'Map') + '</a></p><h1>' + esc(r.name) + '</h1>' +
      '<div class="small muted">' + esc(r.town) + ', ' + esc(r.st) + '</div>' +
      '<div class="hero" id="hero">' + profileSVG(r) + '</div>' +
      '<div class="stats">' +
      '<div class="stat"><b>' + timeLabel(r) + '</b><span>drive from ' + esc(homeName()) + ' ' + (b.live ? '(routed)' : '(estimate)') + '</span></div>' +
      '<div class="stat"><b>' + r.vert.toLocaleString() + ' ft</b><span>vertical</span></div>' +
      '<div class="stat"><b>' + r.trails + ' / ' + r.lifts + '</b><span>trails / lifts</span></div>' +
      '<div class="stat"><b>' + (r.avg == null ? '&mdash;' : r.avg + ' in') + '</b><span>avg snowfall' + (r.high ? ' (high ' + r.high + ')' : '') + '</span></div>' +
      (r.acres ? '<div class="stat"><b>' + r.acres + '</b><span>acres</span></div>' : '') + '</div>' +
      (inRange(r) ? '' : '<div class="warn">Outside your ' + esc(rangeLabel()) + ' range from ' + esc(homeName()) + ': this is a dedicated trip.</div>') +
      (r.flag ? '<div class="warn"><b>Data note:</b> ' + esc(r.flag) + '</div>' : '') +
      (r.full ? '' : '<div class="warn">Partial data: the Indy page for this resort does not list acres or average snowfall.</div>') +
      '<h2>Snow</h2><div class="card" id="snowbox"></div>' +
      '<h2>About</h2><div class="card"><p>' + aboutText(r) + '</p>' +
      (r.vibe ? '<p><b>Vibe.</b> ' + esc(r.vibe) + '</p>' : '') +
      (r.pass_note ? '<p><b>Indy pass notes.</b> ' + esc(r.pass_note) + ' <span class="muted small">(as of when I checked; confirm on the resort page)</span></p>'
        : '<p class="muted small">Blackout/reservation status not checked for this resort.</p>') + '</div>' +
      '<h2>Claude&rsquo;s take</h2><div class="card"><p>' + esc(r.take) + '</p>' +
      '<p class="muted small">An editorial read of the listed numbers and descriptions. I have not skied these mountains, so treat it as a starting opinion, not a review.' +
      '</p></div>' +
      '<h2>My notes</h2><div class="card">' +
      '<div class="stars" id="stars" aria-label="Your rating"></div>' +
      '<div class="row"><label><input type="checkbox" id="visited"' + (n.visited ? ' checked' : '') + '> Been here</label>' +
      '<label><input type="checkbox" id="wish"' + (n.wish ? ' checked' : '') + '> Want to go</label></div>' +
      '<textarea id="ntext" placeholder="Your opinion, conditions, tips, who to bring...">' + '</textarea>' +
      '<p class="muted small">Saved on this device only.</p></div>' +
      '<h2>Route</h2><div class="card"><div class="grid2"><div>' +
      '<label class="small muted">From</label><select id="from">' + opts + '</select>' +
      '<div class="row" style="margin-top:8px"><button class="primary" id="go">Get route</button>' +
      '<a class="btn" id="gm" target="_blank" rel="noopener">Open in Google Maps</a></div>' +
      '<div class="route-out" id="rout"><span class="muted small">Routing runs live when online.</span></div></div>' +
      '<div class="mapbox" id="map"></div></div></div>' +
      '<h2>Nearby resorts</h2><div class="card"><table class="legs"><tbody>' +
      near.map(function (x) {
        return '<tr><td><a href="#/r/' + x.r.id + '">' + esc(x.r.name) + '</a></td><td>' + fmtMiles(x.mi) + ' straight-line</td>' +
          '<td><a href="#/plan?s=' + r.id + '&to=' + x.r.id + '">Route &rarr;</a></td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<h2>Links</h2><div class="row">' +
      '<a class="btn" target="_blank" rel="noopener" href="' + indyUrl + '">Indy Pass page</a>' +
      (r.web ? '<a class="btn" target="_blank" rel="noopener" href="' + esc(r.web) + '">Official site</a>' : '') +
      '<a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(gname(r)) + '">Map</a>' +
      '<a class="btn" target="_blank" rel="noopener" href="https://www.google.com/search?tbm=isch&q=' + encodeURIComponent(gname(r) + ' ski') + '">More photos</a></div>';

    function fillSnow() { var el = $('#snowbox'); if (el) el.innerHTML = snowBox(r); }
    fillSnow(); snowHook = fillSnow;
    $('#snowbox').addEventListener('click', function (e) {
      if (e.target.id !== 'snowretry') return;
      e.preventDefault(); $('#snowbox').innerHTML = '<p class="muted small">Loading snow data&hellip;</p>';
      fetchSnow(true).catch(function () { fillSnow(); toast('Could not load snow data'); });
    });
    $('#ntext').value = n.text || '';
    function persist() { notes[id] = n; save('notes', notes); }
    function stars() {
      $('#stars').innerHTML = [1, 2, 3, 4, 5].map(function (i) {
        return '<button data-v="' + i + '" aria-label="' + i + ' stars">' + (i <= n.rating ? '\u2605' : '\u2606') + '</button>';
      }).join('');
    }
    stars();
    $('#stars').addEventListener('click', function (e) {
      var bt = e.target.closest('button'); if (!bt) return;
      var v = +bt.getAttribute('data-v'); n.rating = (n.rating === v ? 0 : v); persist(); stars();
    });
    $('#visited').addEventListener('change', function (e) { n.visited = e.target.checked; persist(); });
    $('#wish').addEventListener('change', function (e) { n.wish = e.target.checked; persist(); });
    $('#ntext').addEventListener('input', function (e) { n.text = e.target.value; persist(); });

    // photo
    loadPhoto(r, function (p) {
      if (!p) return;
      var hero = $('#hero'); if (!hero) return;
      hero.innerHTML = '<img alt="' + esc(r.name) + '" src="' + esc(p.src) + '">' +
        '<div class="cap">Auto-matched from Wikipedia: <a style="color:#fff" target="_blank" rel="noopener" href="' + esc(p.page) + '">' + esc(p.title) +
        '</a> &middot; may not be this exact resort &middot; <a href="#" id="badphoto" style="color:#fff">wrong photo?</a></div>';
      var bp = $('#badphoto');
      if (bp) bp.addEventListener('click', function (ev) {
        ev.preventDefault(); var pc = load('photos', {}); pc[r.id] = { none: true, ts: Date.now() }; save('photos', pc);
        hero.innerHTML = profileSVG(r);
      });
    });

    // route + map
    var map = makeMap($('#map'), [r.lon, r.lat], 6);
    if (map) new maplibregl.Marker({ element: pin(bandColor(b.mins), '') }).setLngLat([r.lon, r.lat]).addTo(map);
    function from() {
      var v = $('#from').value;
      return v === 'me' ? null : node(v);
    }
    function updateGM(fr) {
      var o = fr ? gname(fr) : 'My Location';
      $('#gm').href = gmapsDir([o, gname(r)]);
    }
    updateGM(home());
    function run() {
      var v = $('#from').value, out = $('#rout');
      function doRoute(fr) {
        updateGM(fr);
        out.innerHTML = '<span class="muted small">Routing&hellip;</span>';
        getRoute([fr, r]).then(function (rt) {
          out.innerHTML = '<p><b>' + fmtMins(rt.duration / 60) + '</b> &middot; ' + fmtMiles(toMiles(rt.distance)) +
            ' <span class="muted small">driving, no traffic/weather/border waits' + (rt.fromCache ? ' &middot; cached (offline)' : '') + '</span></p>';
          if (fr.id === 'home') { live[r.id] = { mins: rt.duration / 60, miles: toMiles(rt.distance) }; saveLive(); }
          if (map) { map.remove(); activeMap = null; map = makeMap($('#map'), [r.lon, r.lat], 6); drawRoute(map, rt.geometry, [fr, r]); }
        }).catch(function (e) {
          var mi = haversine(fr, r);
          out.innerHTML = '<div class="warn">Live routing failed (' + esc(e.message || e) + '). Straight-line distance is ' + fmtMiles(mi) +
            '. Use &ldquo;Open in Google Maps&rdquo; for the real route.</div>';
        });
      }
      if (v === 'me') {
        if (!navigator.geolocation) { toast('Geolocation not available'); return; }
        navigator.geolocation.getCurrentPosition(function (pos) {
          doRoute({ id: 'me', name: 'My location', lat: pos.coords.latitude, lon: pos.coords.longitude });
        }, function () { toast('Could not get your location'); });
      } else doRoute(node(v));
    }
    $('#go').addEventListener('click', run);
    $('#from').addEventListener('change', function () { var f = from(); updateGM(f || { id: 'me' }); });
    run();
  }

  // Map encoding: drive time -> one-hue blue ramp (darker = closer, ordinal bands); vertical -> pin size (area ~ vertical).
  var TIME_RAMP = ['#0d366b', '#1c5cab', '#2a78d6', '#5598e7', '#86b6ef'];
  function timeBands() {
    var g = settings.range, hrs = g.unit === 'mi' ? g.value / 50 : g.value; // ~50 mph, as in the range unit switch
    var step = Math.max(1, Math.ceil(hrs / TIME_RAMP.length));
    return TIME_RAMP.map(function (c, i) { return { max: (i + 1) * step * 60, color: c, label: (i ? i * step + '-' : '&le;') + (i + 1) * step + 'h' }; });
  }
  function vertSize(v) { return Math.round(12 + 26 * Math.sqrt(Math.min(v, 3000) / 3000)); }
  function bandColor(m) {
    var bands = timeBands(), b = bands.filter(function (x) { return m <= x.max; })[0];
    return b ? b.color : TIME_RAMP[TIME_RAMP.length - 1];
  }
  function viewMap() {
    destroyMap(); setNav('map');
    if (!filters.mapLabels) filters.mapLabels = 'both';
    if (!filters.mapColor) filters.mapColor = 'time';
    var legendOpen = filters.legendOpen != null ? filters.legendOpen : window.innerWidth >= 600;
    var bands = timeBands();
    var lastBand = bands[bands.length - 1];
    var seg = function (id, attr, cur, opts) {
      return '<div class="seg" id="' + id + '">' + opts.map(function (o) {
        return '<button type="button" data-' + attr + '="' + o[0] + '"' + (cur === o[0] ? ' class="on"' : '') + '>' + o[1] + '</button>';
      }).join('') + '</div>';
    };
    view.innerHTML = '<div class="mapwrap"><div id="bigmap" class="mapbox"></div>' +
      '<details class="maplegend" id="legend"' + (legendOpen ? ' open' : '') + '><summary>Legend</summary>' +
      '<div class="lg-h">Colour pins by</div>' +
      seg('colmode', 'c', filters.mapColor, [['time', 'Drive'], ['fresh', 'New snow'], ['fc7', 'Forecast']]) +
      '<div id="colkey"></div>' +
      '<div class="lg-h">Vertical</div><div class="lg-row lg-size">' +
      [500, 1500, 2500].map(function (v) { var d = vertSize(v); return '<span class="lg-sw"><i style="width:' + d + 'px;height:' + d + 'px"></i>' + v.toLocaleString() + ' ft</span>'; }).join('') +
      '</div>' +
      '<div class="lg-row"><span class="lg-sw"><i class="flake" aria-hidden="true">&#10052;</i>' + FRESH_BADGE_IN + '+ in new snow (72h)</span></div>' +
      '<div class="lg-h">Labels</div>' +
      seg('lblmode', 'm', filters.mapLabels, [['both', 'Both'], ['time', 'Time'], ['vert', 'Vertical'], ['none', 'Off']]) +
      '</details></div>' +
      '<p class="small muted" id="mapnote"></p>';
    var h = home();
    var m = makeMap($('#bigmap'), [h.lon, h.lat], 6);
    if (!m) return;
    var wrap = $('.mapwrap');
    wrap.setAttribute('data-labels', filters.mapLabels);
    new maplibregl.Marker({ element: pin('#14365d', 'H') }).setLngLat([h.lon, h.lat]).addTo(m);
    var bounds = new maplibregl.LngLatBounds([h.lon, h.lat], [h.lon, h.lat]), any = false;
    var pins = [];
    // Draw out-of-range first, then in range from farthest to nearest, so the nearest pins sit on top.
    R.slice().sort(function (a, b) {
      var ia = inRange(a), ib = inRange(b);
      if (ia !== ib) return ia ? 1 : -1;
      return homeTrip(b).mins - homeTrip(a).mins;
    }).forEach(function (r) {
      var d = vertSize(r.vert);
      var el = document.createElement('div');
      var popup = new maplibregl.Popup({ offset: d / 2 + 4, maxWidth: '250px' });
      new maplibregl.Marker({ element: el }).setLngLat([r.lon, r.lat]).setPopup(popup).addTo(m);
      pins.push({ r: r, el: el, d: d, popup: popup });
      if (inRange(r)) { bounds.extend([r.lon, r.lat]); any = true; }
    });
    function snowVal(r) { var x = snowOf(r); return !x ? null : filters.mapColor === 'fresh' ? x.h72 : snowFc7(x); }
    function paint() {
      var mode = filters.mapColor, snowMode = mode !== 'time';
      var haveSnow = Object.keys(snowStore.d).length > 0;
      wrap.setAttribute('data-color', mode);
      $('#lblmode [data-m=time]').textContent = snowMode ? 'Snow' : 'Time';
      $('#colkey').innerHTML = snowMode
        ? '<div class="lg-row">' + SNOW_BINS.map(function (b, i) { return '<span class="lg-sw"><i style="background:' + SNOW_RAMP[i] + '"></i>' + b.label + '</span>'; }).join('') +
          '<span class="lg-sw"><i style="background:' + SNOW_NONE + '"></i>none</span></div>' +
          '<div class="lg-sub">' + (mode === 'fresh' ? 'New snow, last 72 hours' : 'Forecast snowfall, next 7 days') +
          (haveSnow ? ' &middot; model, ' + snowAge() : snowPending ? ' &middot; loading&hellip;' : ' &middot; not loaded') + '</div>'
        : '<div class="lg-sub">Drive from ' + esc(homeName()) + '</div><div class="lg-row">' +
          bands.map(function (b) { return '<span class="lg-sw"><i style="background:' + b.color + '"></i>' + b.label + '</span>'; }).join('') +
          '<span class="lg-sw"><i class="out"></i>out of range</span></div>';
      $('#mapnote').innerHTML = (snowMode
        ? 'Pin colour is ' + (mode === 'fresh' ? 'new snow in the last 72 hours' : 'forecast snowfall over the next 7 days') +
          ' from the Open-Meteo weather model (not resort reports); faded pins are outside your ' + esc(rangeLabel()) + ' range. '
        : 'Pin colour is drive time from ' + esc(homeName()) + ' (estimated unless routed); grey pins are outside your ' + esc(rangeLabel()) + ' range. ') +
        'Pin size is vertical; &#10052; marks ' + FRESH_BADGE_IN + '+ in of new snow. Labels appear when you zoom in. H is home. Tap a pin for details.';
      pins.forEach(function (p) {
        var r = p.r, ok = inRange(r), t = homeTrip(r), x = snowOf(r), sv = snowVal(r);
        var band = bands.filter(function (b) { return t.mins <= b.max; })[0] || lastBand;
        var col = snowMode ? snowColor(sv) : ok ? band.color : null;
        var grey = snowMode ? col == null : !ok;
        p.el.classList.add('rpin'); p.el.classList.toggle('out', grey); p.el.classList.toggle('far', !!(snowMode && !ok && col));
        var primary = snowMode ? (sv == null ? '&mdash;' : fmtIn(sv) + '&Prime;') : timeLabel(r);
        p.el.title = r.name + ' · ' + timeLabel(r) + ' · ' + r.vert.toLocaleString() + ' ft' + (x ? ' · ' + fmtIn(x.h72) + ' in new (72h)' : '');
        p.el.innerHTML = '<span class="dotm" style="width:' + p.d + 'px;height:' + p.d + 'px;' + (col ? 'background:' + col : '') + '"></span>' +
          (x && x.h72 >= FRESH_BADGE_IN ? '<i class="flake pinflake" aria-hidden="true">&#10052;</i>' : '') +
          (ok ? '<span class="lbl"><b class="lt">' + primary + '</b><span class="lv">' + r.vert.toLocaleString() + ' ft</span></span>' : '');
        p.popup.setHTML(
          '<div class="pop"><b>' + esc(r.name) + '</b><div class="pop-sub">' + esc(r.town) + ', ' + esc(r.st) + '</div>' +
          '<div class="pop-stats"><div><b>' + timeLabel(r) + '</b><span>' + (t.live ? 'drive' : 'est. drive') + '</span></div>' +
          '<div><b>' + r.vert.toLocaleString() + '</b><span>ft vertical</span></div>' +
          '<div><b>' + (r.avg == null ? '&mdash;' : r.avg) + '</b><span>in avg snow</span></div></div>' +
          (x ? '<div class="pop-stats"><div><b>' + fmtIn(x.h24) + '</b><span>in 24h</span></div><div><b>' + fmtIn(x.h72) + '</b><span>in 72h</span></div>' +
            '<div><b>' + fmtIn(snowFc7(x)) + '</b><span>in next 7d</span></div></div>' : '') +
          (ok ? '' : '<div class="pop-sub"><i>Outside your ' + esc(rangeLabel()) + ' range</i></div>') +
          (r.listed === false ? '<div class="pop-sub"><i>Not on current Indy list</i></div>' : '') +
          '<a href="#/r/' + r.id + '">Details &rarr;</a></div>');
      });
    }
    paint();
    snowHook = paint;
    function zoomClass() { wrap.classList.toggle('zoomed', m.getZoom() >= 6); }
    m.on('zoom', zoomClass); zoomClass();
    $('#legend').addEventListener('toggle', function () { filters.legendOpen = $('#legend').open; save('filters', filters); });
    $('#lblmode').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-m]'); if (!b) return;
      filters.mapLabels = b.getAttribute('data-m'); save('filters', filters);
      wrap.setAttribute('data-labels', filters.mapLabels);
      $('#lblmode').querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === b); });
    });
    $('#colmode').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-c]'); if (!b) return;
      filters.mapColor = b.getAttribute('data-c'); save('filters', filters);
      $('#colmode').querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === b); });
      paint();
      if (filters.mapColor !== 'time') fetchSnow().catch(function () { toast('Could not load snow data'); paint(); });
    });
    // frame home + in-range resorts; if none are in range, frame everything so the user sees where the data is
    if (!any) R.forEach(function (r) { bounds.extend([r.lon, r.lat]); });
    m.fitBounds(bounds, { padding: 40, maxZoom: 8, duration: 0 });
  }


  /* ---------- trip planner ---------- */
  function applyPlanParams() {
    var q = (location.hash.split('?')[1] || '');
    if (!q) return;
    var p = {};
    q.split('&').forEach(function (kv) { var a = kv.split('='); p[a[0]] = decodeURIComponent(a[1] || ''); });
    if (p.s && node(p.s)) { plan.start = p.s; plan.stops = []; }
    if (p.to && byId[p.to]) { plan.stops = [p.to]; }
    save('plan', plan);
    history.replaceState(null, '', '#/plan');
  }
  function viewPlan() {
    destroyMap(); setNav('plan');
    applyPlanParams();
    var startOpts = '<option value="home">' + esc(homeName()) + ' (home)</option>' + R.map(function (r) {
      return '<option value="' + r.id + '"' + (plan.start === r.id ? ' selected' : '') + '>' + esc(r.name) + '</option>';
    }).join('');
    var addOpts = '<option value="">Add a stop&hellip;</option>' + R.map(function (r) { return '<option value="' + r.id + '">' + esc(r.name) + '</option>'; }).join('');
    view.innerHTML = '<h1>Trip routing</h1>' +
      '<div class="card"><label class="small muted">Start</label><select id="start">' + startOpts + '</select>' +
      '<label class="small muted" style="display:block;margin-top:8px">Stops (in order)</label><ol class="stops" id="stops"></ol>' +
      '<select id="add">' + addOpts + '</select>' +
      '<div class="row" style="margin-top:8px"><label class="small"><input type="checkbox" id="loop"' + (plan.loop ? ' checked' : '') + '> Return to start</label>' +
      '<button id="nn">Sort by nearest next</button><button id="clear">Clear</button></div>' +
      '<div class="row" style="margin-top:8px"><button class="primary" id="calc">Calculate route</button><a class="btn" id="gm" target="_blank" rel="noopener">Open in Google Maps</a></div>' +
      '<div id="pout" class="route-out"></div></div>' +
      '<div class="mapbox" id="map" style="margin-top:10px;height:380px"></div>';
    $('#start').value = plan.start;
    function pts() {
      var arr = [node(plan.start)].concat(plan.stops.map(node));
      if (plan.loop) arr.push(node(plan.start));
      return arr;
    }
    function renderStops() {
      $('#stops').innerHTML = plan.stops.map(function (id, i) {
        return '<li><span>' + esc(node(id).name) + '</span><button data-a="up" data-i="' + i + '">&uarr;</button>' +
          '<button data-a="dn" data-i="' + i + '">&darr;</button><button data-a="rm" data-i="' + i + '">&times;</button></li>';
      }).join('') || '<li class="muted small">No stops yet.</li>';
      var p = pts();
      var names = p.map(gname);
      $('#gm').href = p.length >= 2 ? gmapsDir(names) : '#';
      if (p.length > 10) toast('Google Maps links support about 9 waypoints');
    }
    renderStops();
    function mutate() { save('plan', plan); renderStops(); }
    $('#start').addEventListener('change', function (e) { plan.start = e.target.value; mutate(); });
    $('#add').addEventListener('change', function (e) { if (e.target.value) { plan.stops.push(e.target.value); e.target.value = ''; mutate(); } });
    $('#loop').addEventListener('change', function (e) { plan.loop = e.target.checked; mutate(); });
    $('#clear').addEventListener('click', function () { plan.stops = []; mutate(); $('#pout').innerHTML = ''; });
    $('#stops').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var i = +b.getAttribute('data-i'), a = b.getAttribute('data-a');
      if (a === 'rm') plan.stops.splice(i, 1);
      if (a === 'up' && i > 0) { var t = plan.stops[i - 1]; plan.stops[i - 1] = plan.stops[i]; plan.stops[i] = t; }
      if (a === 'dn' && i < plan.stops.length - 1) { var t2 = plan.stops[i + 1]; plan.stops[i + 1] = plan.stops[i]; plan.stops[i] = t2; }
      mutate();
    });
    $('#nn').addEventListener('click', function () {
      var cur = node(plan.start), left = plan.stops.slice(), out = [];
      while (left.length) {
        var bi = 0, bd = Infinity;
        left.forEach(function (id, i) { var d = haversine(cur, node(id)); if (d < bd) { bd = d; bi = i; } });
        cur = node(left[bi]); out.push(left.splice(bi, 1)[0]);
      }
      plan.stops = out; mutate(); toast('Sorted by straight-line nearest next; calculate for real times');
    });
    var map = makeMap($('#map'), null, 5);
    $('#calc').addEventListener('click', function () {
      var p = pts(), out = $('#pout');
      if (p.length < 2) { out.innerHTML = '<div class="warn">Add at least one stop.</div>'; return; }
      out.innerHTML = '<span class="muted small">Routing&hellip;</span>';
      getRoute(p).then(function (rt) {
        var rows = rt.legs.map(function (l, i) {
          return '<tr><td>' + esc(p[i].name) + ' &rarr; ' + esc(p[i + 1].name) + '</td><td>' + fmtMins(l.duration / 60) + '</td><td>' + fmtMiles(toMiles(l.distance)) + '</td></tr>';
        }).join('');
        out.innerHTML = '<table class="legs"><thead><tr><th>Leg</th><th>Drive</th><th>Dist</th></tr></thead><tbody>' + rows +
          '<tr><th>Total</th><th>' + fmtMins(rt.duration / 60) + '</th><th>' + fmtMiles(toMiles(rt.distance)) + '</th></tr></tbody></table>' +
          '<p class="muted small">Driving only; no traffic, weather, border waits or stops' + (rt.fromCache ? ' &middot; cached (offline)' : '') + '.</p>';
        if (map) { map.remove(); activeMap = null; map = makeMap($('#map'), null, 5); drawRoute(map, rt.geometry, p); }
      }).catch(function (e) {
        out.innerHTML = '<div class="warn">Live routing failed (' + esc(e.message || e) + '). Use &ldquo;Open in Google Maps&rdquo; for the route.</div>';
      });
    });
  }

  /* ---------- info / settings ---------- */
  function viewAbout() {
    destroyMap(); setNav('about');
    view.innerHTML = '<h1>Info &amp; data</h1>' +
      '<div class="card"><h3>Home &amp; range</h3><p class="small">Home: <b>' + esc(homeName()) + '</b>' +
      (settings.home && settings.home.full ? ' <span class="muted">' + esc(settings.home.full) + '</span>' : '') +
      '<br>Range: within <b>' + esc(rangeLabel()) + '</b> driving</p><a class="btn" href="#/setup">Change home or range</a></div>' +
      '<div class="card" style="margin-top:10px"><h3>Live drive times from ' + esc(homeName()) + '</h3><p class="small">Replace the rough estimates with routed drive times for every resort within about 900 miles (straight line), in batches of up to 90. This runs automatically when you set a new home.</p>' +
      '<button class="primary" id="live">Fetch routed times</button> <button id="clearlive">Reset to estimates</button><div id="lout" class="small muted" style="margin-top:6px"></div></div>' +
      '<div class="card" style="margin-top:10px"><h3>Routing server</h3><p class="small">Any OSRM-compatible server. The default is the free public demo server, which is rate-limited and has no uptime guarantee; ' +
      'for regular use, point this at your own OSRM instance.</p><input type="text" id="router" value="' + esc(settings.router) + '"> ' +
      '<div class="row" style="margin-top:6px"><button id="saver">Save</button><button id="resetr">Default</button></div></div>' +
      '<div class="card" style="margin-top:10px"><h3>Where the data comes from</h3><ul class="small">' +
      '<li>Vertical, trails, lifts, acres and average snowfall: each resort&rsquo;s Indy Pass page (2026-27 roster) where marked; resorts shown as &ldquo;Partial data&rdquo; are missing acres or snowfall.</li>' +
      '<li>Indy pages also list cross-country-only centers and partners outside North America; those are not in this app.</li>' +
      '<li>Estimated drive times (~) are a straight-line conversion and map coordinates are approximate; routed times replace them. Routes exclude traffic, weather and border waits.</li>' +
      '<li>&ldquo;Claude&rsquo;s take&rdquo; is an editorial read of the numbers, not a first-hand review.</li>' +
      '<li>Snow figures (new snow, 7-day forecast, natural depth) are <a target="_blank" rel="noopener" href="https://open-meteo.com/">Open-Meteo</a> weather-model estimates near each summit, refreshed every 3 hours while the app is open. They are not resort snow reports and leave out man-made snow.</li>' +
      '<li>Photos are auto-matched from Wikipedia at runtime and can be wrong; there is a &ldquo;wrong photo?&rdquo; button. Where none matches, a generated profile is shown.</li>' +
      '<li>Indy rules (blackouts, reservations, Allied status) change; confirm on each resort&rsquo;s Indy page.</li></ul></div>' +
      '<div class="card" style="margin-top:10px"><h3>Your data</h3><p class="small">Notes, ratings and trip plans live in this browser only.</p>' +
      '<button id="export">Export notes (JSON)</button></div>';
    $('#live').addEventListener('click', function () {
      var out = $('#lout'); out.textContent = 'Routing...';
      fetchLiveTimes().then(function (ok) {
        out.textContent = 'Updated ' + ok + ' of ' + R.length + ' resorts (those within about 900 mi). Open the List to see routed times.';
      }).catch(function (e) { out.textContent = 'Failed: ' + (e.message || e) + '. Large table requests may be blocked on some servers.'; });
    });
    $('#clearlive').addEventListener('click', function () { live = {}; saveLive(); toast('Back to estimates'); });
    $('#saver').addEventListener('click', function () { settings.router = $('#router').value.trim() || DEFAULT_ROUTER; save('settings', settings); toast('Saved'); });
    $('#resetr').addEventListener('click', function () { settings.router = DEFAULT_ROUTER; save('settings', settings); $('#router').value = DEFAULT_ROUTER; });
    $('#export').addEventListener('click', function () {
      var blob = new Blob([JSON.stringify({ notes: notes, plan: plan }, null, 2)], { type: 'application/json' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'indy-runs-notes.json'; a.click();
    });
  }

  /* ---------- router ---------- */
  // The map is the home view (#/); the list lives at #/list. A resort page links back to whichever of the two you came from.
  var lastMain = '#/';
  function route() {
    var h = location.hash || '#/';
    var path = h.split('?')[0];
    window.scrollTo(0, 0);
    snowHook = null;
    if (settings.home) fetchSnow().catch(function () { if (snowHook) snowHook(); /* offline: keep old snow data */ });
    if (path === '#/setup' || !settings.home) return viewSetup();   // a home is required before anything else
    if (path.indexOf('#/r/') === 0) return viewResort(path.slice(4));
    if (path === '#/list') { lastMain = '#/list'; return viewList(); }
    if (path === '#/plan') return viewPlan();
    if (path === '#/about') return viewAbout();
    lastMain = '#/';
    return viewMap();   // #/, #/map (old links) and anything unknown
  }
  window.addEventListener('hashchange', route);
  updateBrand();
  route();

  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
    navigator.serviceWorker.register('sw.js').catch(function () { /* offline support optional */ });
  }
  window.__app = { haversine: haversine, fmtMins: fmtMins, gmapsDir: gmapsDir, gname: gname, R: R };
})();
