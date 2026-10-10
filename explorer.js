// Snowline explorer — INTERNAL, EXPERIMENTAL (HANDOFF §9b). Plain JS, no build step.
// Two modes (snow quality / avalanche), each with a simple default view; "Customize" exposes the rest.
'use strict';
window.addEventListener('error', (e) => { document.body.dataset.err = (document.body.dataset.err || '') + ' | ' + e.message; });
window.addEventListener('unhandledrejection', (e) => { document.body.dataset.err = (document.body.dataset.err || '') + ' | ' + (e.reason && e.reason.message || e.reason); });

const TZ = 'America/Los_Angeles';
const $ = (id) => document.getElementById(id);
const PARAMS = new URLSearchParams(location.search);
// Public build (tools/build_public.py sets this): snow quality only, no avalanche mode, no case-study events.
const PUBLIC = !!window.SNOWLINE_PUBLIC;

// ---------- constants ----------
const QUALITY = {   // order of states comes from index.surface_states
  no_snow: ['No skiable snow', 'rgba(0,0,0,0)'], new_soft: ['New / soft snow', '#2b5fd9'], settled: ['Settled dry snow', '#8fb3e8'],
  wind_affected: ['Wind-affected', '#8e44ad'], frozen: ['Frozen / crust', '#6c7a89'],
  softening_corn: ['Softening — corn', '#27ae60'], wet_heavy: ['Wet / heavy', '#d35400'],
};
// Detailed skier terms (shades of their main state's color).
const DETAIL = {
  no_snow: ['No skiable snow', 'rgba(0,0,0,0)'],
  cold_powder: ['Cold powder', '#1a49c9'], heavy_powder: ['Heavy powder (Sierra cement)', '#5a86e3'], dust_on_crust: ['Dust on crust', '#b3c7f2'],
  wind_touched: ['Wind-touched powder', '#a9b4f5'],
  packed_powder: ['Packed powder / chalk', '#a9c6ee'], hardpack: ['Firm / hardpack', '#6f95c8'],
  // wind-affected, graded from best to worst skiing
  wind_buff: ['Wind buff (smooth, soft-firm)', '#dcc3ea'], wind_board: ['Wind board (packed, edgeable)', '#c09ad6'],
  wind_crust: ['Wind crust (breakable)', '#a06cc0'], wind_slab: ['Wind slab / pillows (stiff, hollow)', '#7d3c98'],
  sastrugi: ['Sastrugi (rough, firm)', '#5b2c6f'], stripped: ['Scoured to old surface', '#2e1538'],
  breakable_crust: ['Breakable crust', '#a6b1b3'], frozen_granular: ['Frozen granular / firm', '#5d6d7e'], rain_crust: ['Rain crust / icy', '#2c3e50'],
  sun_softened_powder: ['Sun-softened (first melt)', '#82e0aa'], corn: ['Corn', '#1e8449'],
  glop: ['Sticky new snow (glop)', '#eb9b62'], slush: ['Slush / mashed potatoes', '#a04000'],
};
const dColor = (code) => DETAIL[S.index.detail_states[code]][1];
// Wind grades are main categories in the Simple view (graded purples); everything else uses its main state.
const WIND_GRADES = ['wind_touched', 'wind_buff', 'wind_board', 'wind_crust', 'wind_slab', 'sastrugi', 'stripped'];
const isWindGrade = (dcode) => WIND_GRADES.includes(S.index.detail_states[dcode]);
// simple-view class of a zone-hour: a wind grade name or a main state name
const simpleKey = (main, det) => (det != null && isWindGrade(det)) ? S.index.detail_states[det] : S.index.surface_states[main];
const simpleColor = (main, det) => { const k = simpleKey(main, det); return (QUALITY[k] || DETAIL[k])[1]; };
const simpleName = (main, det) => { const k = simpleKey(main, det); return (QUALITY[k] || DETAIL[k])[0]; };
const dName = (code) => DETAIL[S.index.detail_states[code]][0];
const DANGER = { 1: ['Low', '#50b848'], 2: ['Moderate', '#fff200'], 3: ['Considerable', '#f7941e'], 4: ['High', '#ed1c24'], 5: ['Extreme', '#231f20'] };
const REASON_BITS = { 1: 'wind slab', 2: 'storm slab', 4: 'wet', 8: 'persistent slab' };
const GRAIN = { 1: ['PP', '#00ff00'], 2: ['DF', '#228b22'], 3: ['RG', '#ffb6c1'], 4: ['FC', '#add8e6'], 5: ['DH', '#0000ff'],
  6: ['SH', '#ff00ff'], 7: ['MF', '#ff0000'], 8: ['IF', '#00ffff'], 9: ['FCxr', '#87ceeb'] };
const SNOW_STOPS = [0, 'rgba(0,0,0,0)', 1, '#deebf7', 5, '#9ecae1', 15, '#4292c6', 30, '#2171b5', 50, '#08306b']; // mm SWE ≈ cm

// Default views. Customize changes are kept per mode in localStorage; "Reset to default" restores these.
const DEFAULTS = {
  snow: { quality: true, runs: true, runLabels: false, qualityOpacity: 0.55, flags: false, runouts: false, unflagged: false,
          slope: false, observed: false, reason: 15, wind: false, newSnow: false, newSnowNext: false, detail: false, windTexture: false, depthAlpha: true,
          base: 'winter', hillshade: true, lifts: true, terrain: true },
  avy:  { quality: false, runs: true, runLabels: false, qualityOpacity: 0.55, flags: true, runouts: false, unflagged: false,
          slope: false, observed: true, reason: 15, wind: true, newSnow: false, newSnowNext: false, detail: false, windTexture: false, depthAlpha: true,
          base: 'winter', hillshade: true, lifts: true, terrain: true },
};

const S = { mode: !PUBLIC && PARAMS.get('mode') === 'avy' ? 'avy' : 'snow', opts: null, season: null, index: null, n: 0, dayIdx: 0,
  hour: Number(PARAMS.get('hour') || 10), cache: new Map(), daily: null, prevC: null, prevK: null, playing: null,
  profileCache: new Map(), avalancheLoaded: false, popup: null, layersReady: false };

function loadOpts(mode) {
  try { return { ...DEFAULTS[mode], ...JSON.parse(localStorage.getItem(`snowline.opts.${mode}`) || '{}') }; }
  catch { return { ...DEFAULTS[mode] }; }
}
function saveOpts() { localStorage.setItem(`snowline.opts.${S.mode}`, JSON.stringify(S.opts)); }
S.opts = loadOpts(S.mode);

// ---------- units (US first) ----------
const mph = (ms) => Math.round(ms * 2.237);
const inch = (cm) => Math.round(cm / 2.54);
const degF = (c) => Math.round(c * 9 / 5 + 32);
const compass = (deg) => ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(deg / 22.5) % 16];

// ---------- time helpers (UTC storage, Pacific display) ----------
function localToUTC(dateStr, hour) {
  const [y, m, d] = dateStr.split('-').map(Number);
  for (const off of [8, 7]) {
    const t = new Date(Date.UTC(y, m - 1, d, hour + off));
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(t).reduce((a, x) => (a[x.type] = x.value, a), {});
    if (`${p.year}-${p.month}-${p.day}` === dateStr && Number(p.hour) === hour) return t;
  }
  return new Date(Date.UTC(y, m - 1, d, hour + 8));
}
const utcKey = (t) => t.toISOString().slice(0, 10);
const fmtLocal = (t) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', timeZoneName: 'short' }).format(t);

// ---------- data ----------
async function gunzip(url) {
  const r = await fetch(url);
  if (!r.ok) return null;
  return new Uint8Array(await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
async function dayData(key) {
  if (!S.cache.has(key)) {
    const base = `season/${S.season}/days/${key}`;
    const [flags, wx] = await Promise.all([PUBLIC ? null : gunzip(`${base}.bin.gz`), fetch(`${base}.json`).then(r => r.ok ? r.json() : null)]);
    S.cache.set(key, { flags, wx });
    if (S.cache.size > 20) S.cache.delete(S.cache.keys().next().value);
  }
  return S.cache.get(key);
}
async function hourData() {
  const day = S.index.days[S.dayIdx], t = localToUTC(day.date, S.hour), dd = await dayData(utcKey(t));
  const h = t.getUTCHours(), i = dd && dd.wx ? dd.wx.hours_utc.indexOf(h) : -1;
  return { day, t, h, i, dd, wx: dd && dd.wx };
}
const qColor = (code) => QUALITY[S.index.surface_states[code]][1];
const qName = (code) => QUALITY[S.index.surface_states[code]][0];

// Season data first: browsers allow ~6 connections per host and map tiles would queue ahead of it.
initSeasons().catch((e) => { document.body.dataset.err = 'initSeasons: ' + (e && e.stack || e); });

// ---------- map ----------
const map = new maplibregl.Map({
  container: 'map', center: [-119.032, 37.634], zoom: 13.4, pitch: 58, bearing: 160, maxPitch: 80,
  style: {
    version: 8,
    glyphs: 'https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf',
    sources: {
      imagery: { type: 'raster', tileSize: 256, maxzoom: 16, attribution: 'USGS The National Map',
        tiles: ['https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}'] },
      winter: { type: 'raster', tiles: ['tiles/winter/{z}/{x}/{y}.jpg'], tileSize: 256, minzoom: 10, maxzoom: 16,
        attribution: 'Contains modified Copernicus Sentinel-2 data (2026-03-11)' },
      dem: { type: 'raster-dem', tiles: ['tiles/terrain-rgb/{z}/{x}/{y}.png'], tileSize: 256, encoding: 'mapbox', minzoom: 10, maxzoom: 16 },
      demHs: { type: 'raster-dem', tiles: ['tiles/terrain-rgb/{z}/{x}/{y}.png'], tileSize: 256, encoding: 'mapbox', minzoom: 10, maxzoom: 16 },
      slope: { type: 'raster', tiles: ['tiles/slope/{z}/{x}/{y}.png'], tileSize: 256, minzoom: 12, maxzoom: 16 },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': '#e8edf2' } },
      { id: 'imagery', type: 'raster', source: 'imagery', layout: { visibility: 'none' } },
      { id: 'winter', type: 'raster', source: 'winter', paint: { 'raster-contrast': 0.1 } },
      { id: 'hillshade', type: 'hillshade', source: 'demHs', paint: { 'hillshade-exaggeration': 0.35 } },
      { id: 'slope', type: 'raster', source: 'slope', layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.7 } },
    ],
  },
});
map.on('error', (e) => { document.body.dataset.maperr = (document.body.dataset.maperr || '') + ' | ' + (e.error && e.error.message || e); });
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }));
map.addControl(new maplibregl.ScaleControl({ unit: 'imperial' }));

const EMPTY = { type: 'FeatureCollection', features: [] };

// Wind arrow: white with a dark outline, so it never competes with the snow-quality or avalanche colors.
function arrowImage() {
  const c = document.createElement('canvas'); c.width = 32; c.height = 56;
  const g = c.getContext('2d');
  g.beginPath(); g.moveTo(16, 3); g.lineTo(28, 22); g.lineTo(19.5, 22); g.lineTo(19.5, 53); g.lineTo(12.5, 53); g.lineTo(12.5, 22); g.lineTo(4, 22); g.closePath();
  g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2.5; g.strokeStyle = 'rgba(20,20,20,.9)'; g.stroke();
  return g.getImageData(0, 0, 32, 56);
}

map.once('load', () => {
  try {
    map.addImage('arrow', arrowImage(), { pixelRatio: 2 });
    map.addSource('zones', { type: 'geojson', data: 'geo/zones.geojson' });
    map.addSource('runs', { type: 'geojson', data: 'geo/runs.geojson' });
    map.addSource('lifts', { type: 'geojson', data: 'geo/lifts.geojson' });
    map.addSource('observed', { type: 'geojson', data: 'geo/observed_avalanches.geojson' });
    map.addSource('areas', { type: 'geojson', data: EMPTY });     // ≈40 MB: loaded on first use
    map.addSource('runouts', { type: 'geojson', data: EMPTY });
    map.addSource('cells', { type: 'geojson', data: EMPTY });     // HRRR 3 km cells (new snow)
    map.addSource('cellpts', { type: 'geojson', data: EMPTY });   // HRRR cell centers (wind)
    map.addSource('texture', { type: 'geojson', data: EMPTY });   // 30 m scoured / deposited patches, loaded on first use

    map.addLayer({ id: 'newSnow', type: 'fill', source: 'cells', layout: { visibility: 'none' },
      paint: { 'fill-color': ['interpolate', ['linear'], ['get', 'v'], ...SNOW_STOPS], 'fill-opacity': 0.55 } });
    map.addLayer({ id: 'quality', type: 'fill', source: 'zones', paint: { 'fill-color': 'rgba(0,0,0,0)', 'fill-opacity': 0.38 } });
    map.addLayer({ id: 'texture', type: 'fill', source: 'texture', layout: { visibility: 'none' }, filter: ['==', ['get', 'd'], -1],
      paint: { 'fill-color': ['match', ['get', 't'], 'scour', '#3b1f4a', '#e8d6f0'], 'fill-opacity': ['match', ['get', 't'], 'scour', 0.6, 0.55],
               'fill-outline-color': 'rgba(0,0,0,0)' } });
    const c = ['coalesce', ['feature-state', 'c'], 0], k = ['coalesce', ['feature-state', 'k'], 0];
    map.addLayer({ id: 'unflagged', type: 'line', source: 'areas', layout: { visibility: 'none' },
      paint: { 'line-color': '#555', 'line-width': 0.5, 'line-opacity': 0.6 } });
    map.addLayer({ id: 'flags', type: 'fill', source: 'areas', layout: { visibility: 'none' }, paint: {
      'fill-color': ['match', c, 2, '#c0392b', 1, '#f39c12', '#000'],
      'fill-opacity': ['case', ['>', c, 0], ['match', k, 0, 0.5, 0.8], 0] } });
    map.addLayer({ id: 'runouts', type: 'line', source: 'runouts', layout: { visibility: 'none' }, paint: {
      'line-color': ['match', c, 2, '#c0392b', 1, '#f39c12', '#000'], 'line-width': 1.2,
      'line-opacity': ['case', ['>', c, 0], 0.7, 0], 'line-dasharray': [2, 1] } });
    map.addLayer({ id: 'runs-casing', type: 'line', source: 'runs', paint: { 'line-color': '#111', 'line-width': 5, 'line-opacity': 0.55 } });
    map.addLayer({ id: 'runs', type: 'line', source: 'runs', paint: { 'line-color': '#fff', 'line-width': 3 } });
    map.addLayer({ id: 'run-labels', type: 'symbol', source: 'runs', layout: { visibility: 'none',
      'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 12 },
      paint: { 'text-color': '#fff', 'text-halo-color': '#000', 'text-halo-width': 1.5 } });
    map.addLayer({ id: 'lifts', type: 'line', source: 'lifts', filter: ['==', ['geometry-type'], 'LineString'],
      paint: { 'line-color': '#222', 'line-width': 1.6, 'line-dasharray': [3, 1.5] } });
    map.addLayer({ id: 'lift-labels', type: 'symbol', source: 'lifts', filter: ['==', ['geometry-type'], 'LineString'], layout: {
      'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11 },
      paint: { 'text-color': '#222', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } });
    // dense arrows (interpolated to ~1 km); MapLibre hides colliding ones, so density adapts to zoom
    map.addLayer({ id: 'wind', type: 'symbol', source: 'cellpts', layout: { visibility: 'none',
      'icon-image': 'arrow', 'icon-rotate': ['+', ['get', 'dir'], 180], 'icon-rotation-alignment': 'map',
      'icon-allow-overlap': false, 'icon-padding': 1, 'symbol-sort-key': ['get', 'rank'],
      'icon-size': ['interpolate', ['linear'], ['get', 'spd'], 0, 0.6, 8, 1.0, 20, 1.5, 30, 1.8] } });
    map.addLayer({ id: 'wind-labels', type: 'symbol', source: 'cellpts', filter: ['==', ['get', 'label'], 1], layout: { visibility: 'none',
      'text-field': ['concat', ['to-string', ['get', 'mph']], ' mph'], 'text-font': ['Noto Sans Regular'], 'text-size': 11,
      'text-offset': [0, 1.6], 'text-allow-overlap': false, 'text-padding': 30 },
      paint: { 'text-color': '#fff', 'text-halo-color': 'rgba(0,0,0,.85)', 'text-halo-width': 1.4 } });
    map.addLayer({ id: 'observed', type: 'circle', source: 'observed', layout: { visibility: 'none' }, paint: {
      'circle-radius': 6, 'circle-color': '#000', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    S.layersReady = true;
    if (S.index) buildCells();
    applyOpts();
  } catch (e) { document.body.dataset.err = 'layers: ' + e.message; }
});

// ---------- season ----------
async function initSeasons() {
  const seasons = await fetch('season/seasons.json').then(r => r.json());
  const want = PARAMS.get('season'), sel = $('season');
  sel.innerHTML = seasons.map(s => `<option>${s}</option>`).join('');
  sel.value = seasons.includes(want) ? want : (seasons.filter(s => !s.startsWith('test')).pop() || seasons[seasons.length - 1]);
  sel.onchange = () => loadSeason(sel.value);
  await loadSeason(sel.value);
}

async function loadSeason(season) {
  S.season = season; S.cache.clear(); S.prevC = null;
  S.index = await fetch(`season/${season}/index.json`).then(r => r.json());
  S.n = S.index.n_areas;
  S.daily = PUBLIC ? null : await gunzip(`season/${season}/season_daily.bin.gz`);
  const days = S.index.days;
  $('date').min = days[0].date; $('date').max = days[days.length - 1].date;
  const want = PARAMS.get('date') || (PUBLIC ? (days.find(d => d.date === '2026-02-20') || days[0]) : (days.find(d => d.event) || days[0])).date;
  S.dayIdx = Math.max(0, days.findIndex(d => d.date === want));
  if (S.layersReady) buildCells();
  await update();
}

// HRRR cell polygons (corners = mean of the 4 surrounding centers) and center points.
function buildCells() {
  const lat = S.index.grid.lat, lon = S.index.grid.lon, ny = lat.length, nx = lat[0].length;
  const at = (a, j, i) => {  // extrapolate past the edge
    const jj = Math.min(Math.max(j, 0), ny - 1), ii = Math.min(Math.max(i, 0), nx - 1);
    return a[jj][ii] + (j - jj) * (a[Math.min(ny - 1, jj + 1)][ii] - a[Math.max(0, jj - 1)][ii]) / 2
      + (i - ii) * (a[jj][Math.min(nx - 1, ii + 1)] - a[jj][Math.max(0, ii - 1)]) / 2;
  };
  const corner = (a, j, i) => (at(a, j, i) + at(a, j - 1, i) + at(a, j, i - 1) + at(a, j - 1, i - 1)) / 4;
  S.cellGeom = []; S.cellPts = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const ring = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1], [i, j]].map(([ii, jj]) => [corner(lon, jj, ii), corner(lat, jj, ii)]);
    S.cellGeom.push(ring); S.cellPts.push([lon[j][i], lat[j][i]]);
  }
}
// Bilinear interpolation of u/v (and positions) in HRRR index space, `sub` points per cell along each axis.
// Display density only: the information is still HRRR's 3 km field.
function denseWind(spd, dir, sub) {
  const lat = S.index.grid.lat, lon = S.index.grid.lon, ny = lat.length, nx = lat[0].length;
  const U = [], V = [];
  for (let k = 0; k < spd.length; k++) { const a = dir[k] * Math.PI / 180; U.push(-spd[k] * Math.sin(a)); V.push(-spd[k] * Math.cos(a)); }
  const bil = (A, j, i, flat) => {
    const j0 = Math.min(Math.floor(j), ny - 2), i0 = Math.min(Math.floor(i), nx - 2), fj = j - j0, fi = i - i0;
    const v = (jj, ii) => flat ? A[jj * nx + ii] : A[jj][ii];
    return (1 - fj) * ((1 - fi) * v(j0, i0) + fi * v(j0, i0 + 1)) + fj * ((1 - fi) * v(j0 + 1, i0) + fi * v(j0 + 1, i0 + 1));
  };
  const feats = [];
  for (let a = 0; a <= (ny - 1) * sub; a++) for (let b = 0; b <= (nx - 1) * sub; b++) {
    const j = a / sub, i = b / sub, u = bil(U, j, i, true), v = bil(V, j, i, true);
    const s_ = Math.hypot(u, v), d = (Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360;
    const onGrid = a % sub === 0 && b % sub === 0;
    feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [bil(lon, j, i, false), bil(lat, j, i, false)] },
      properties: { spd: s_, dir: d, mph: mph(s_), rank: onGrid ? 0 : 1, label: onGrid && (a / sub + b / sub) % 2 === 0 ? 1 : 0 } });
  }
  return { type: 'FeatureCollection', features: feats };
}

function setGridLayers(wx, i) {
  if (!S.layersReady || !S.cellGeom || !wx || !wx.grid || i < 0) return;
  const g = wx.grid, key = S.opts.newSnowNext ? 'snow24_next' : 'snow24_past';
  if (S.opts.newSnow || S.opts.newSnowNext) {
    map.getSource('cells').setData({ type: 'FeatureCollection', features: S.cellGeom.map((ring, k) => ({
      type: 'Feature', properties: { v: g[key][i][k] }, geometry: { type: 'Polygon', coordinates: [ring] } })) });
  }
  if (S.opts.wind) map.getSource('cellpts').setData(denseWind(g.wspd[i], g.wdir[i], 3));
}

// ---------- main update ----------
async function update() {
  if (!S.index) return;
  const { day, t, h, i, dd, wx } = await hourData();
  $('date').value = day.date; $('hour').value = S.hour;
  $('hourLabel').textContent = fmtLocal(t);
  showConditions(wx, i);
  showEsac(day);
  applyQuality(wx, i);
  applyTexture(wx, i);
  showLegend();
  applyFlags(dd && dd.flags, h);
  setGridLayers(wx, i);
  if (!$('drawer').hidden) { drawStrip(); if (S.mode === 'snow') drawZoneGrid(day.date); }
}

// depth (cm) → opacity: 0 at no snow, ~0.3·max at 10 cm, ~0.65·max at 50 cm, max at ≥200 cm
const depthAlpha = (cm, maxA) => cm < 2 ? 0 : maxA * Math.min(1, 0.15 + 0.85 * Math.log10(1 + cm / 10) / Math.log10(21));

function applyQuality(wx, i) {
  if (wx && wx.zones_detail && i >= 0) S.present = Object.values(wx.zones_detail).map(a => S.index.detail_states[a[i]]);
  if (!S.layersReady || !wx || !wx.zones || i < 0) return;
  const zm = ['match', ['get', 'zone']], rm = ['match', ['get', 'dominant_zone']];
  for (const z of Object.keys(wx.zones)) {
    const det = wx.zones_detail ? wx.zones_detail[z][i] : null;
    const c = S.opts.detail && det != null ? dColor(det) : simpleColor(wx.zones[z][i], det);
    zm.push(Number(z), c); rm.push(Number(z), c);
  }
  zm.push('rgba(0,0,0,0)'); rm.push('#fff');
  map.setPaintProperty('quality', 'fill-color', zm);
  // snow depth as transparency: faint where thin, solid where deep (capped by the opacity slider)
  const maxA = Number(S.opts.qualityOpacity);
  if (S.opts.depthAlpha && wx.zone_hs) {
    const om = ['match', ['get', 'zone']];
    for (const [z, arr] of Object.entries(wx.zone_hs)) om.push(Number(z), depthAlpha(arr[i], maxA));
    om.push(0);
    map.setPaintProperty('quality', 'fill-opacity', om);
  } else map.setPaintProperty('quality', 'fill-opacity', maxA);
  map.setPaintProperty('runs', 'line-color', S.mode === 'snow' ? rm : '#ffffff');
  map.setPaintProperty('runs', 'line-width', S.mode === 'snow' ? 3 : 1.5);
  map.setPaintProperty('runs-casing', 'line-width', S.mode === 'snow' ? 5 : 2.5);
}

function applyTexture(wx, i) {
  if (!S.layersReady || !S.opts.windTexture || !wx || i < 0) return;
  if (!S.textureLoaded) { S.textureLoaded = true; map.getSource('texture').setData('geo/wind_texture.geojson'); }
  // direction that moved snow over the last 24 h; fall back to the current ridge wind
  const dir = wx.transport24_high[i] > 0 ? wx.load_from_high[i] : wx.ridge_wdir[i];
  S.textureDir = dir;
  map.setFilter('texture', ['==', ['get', 'd'], Math.round(dir / 22.5) % 16]);
}

function applyFlags(arr, h) {
  if (!S.avalancheLoaded) return;
  const n = S.n, f = S.opts.reason;
  if (!S.prevC) { S.prevC = new Uint8Array(n).fill(255); S.prevK = new Uint8Array(n).fill(255); }
  for (let i = 0; i < n; i++) {
    let c = 0, k = 0;
    if (arr) { c = (arr[n * 24 + h * n + i] & f) ? arr[h * n + i] : 0; k = arr[2 * n * 24 + h * n + i]; }
    if (c !== S.prevC[i] || k !== S.prevK[i]) {
      map.setFeatureState({ source: 'areas', id: i + 1 }, { c, k });
      map.setFeatureState({ source: 'runouts', id: i + 1 }, { c, k });
      S.prevC[i] = c; S.prevK[i] = k;
    }
  }
}
function loadAvalanche() {
  if (S.avalancheLoaded || !S.layersReady) return;
  S.avalancheLoaded = true;
  map.getSource('areas').setData('geo/release_areas.geojson');
  map.getSource('runouts').setData('geo/runouts.geojson');
  map.on('sourcedata', function once(e) {
    if (e.sourceId === 'areas' && e.isSourceLoaded) { map.off('sourcedata', once); S.prevC = null; update(); }
  });
}

// ---------- cards ----------
function showConditions(wx, i) {
  const el = $('conditions');
  if (!wx || i < 0) { el.innerHTML = '<span class="sub">No weather data for this hour</span>'; return; }
  // HRRR's gust is at its (smoothed) surface, below the ridge; never show gusts weaker than the ridge wind
  const spd = wx.ridge_wspd[i], dir = wx.ridge_wdir[i], gust = wx.site ? Math.max(wx.site.gust[i], spd) : null;
  const past = wx.site ? wx.site.snow24_past[i] : null, next = wx.site ? wx.site.snow24_next[i] : null;
  const hs = wx.hs_mid_cm ? wx.hs_mid_cm[i] : null, mhp = wx.mhp_depth_cm ? wx.mhp_depth_cm[i] : null;
  el.innerHTML = `
    <div class="row"><span class="arrow" style="transform:rotate(${dir + 180}deg)">↑</span>
      <div><div class="big">${mph(spd)} mph</div><div class="sub">ridge wind from ${compass(dir)}${gust != null ? ` · gusts ${mph(gust)} mph` : ''}</div></div></div>
    <div class="row"><b>${degF(wx.ta_high[i])}°F</b><span class="sub">at 10,500 ft</span></div>
    <div class="row"><b>❄ ${past != null ? inch(past) : '–'}″</b><span class="sub">last 24 h</span>
      <b>${next != null ? inch(next) : '–'}″</b><span class="sub">next 24 h</span></div>
    <div class="row sub">Depth: model ${hs != null ? inch(hs) + '″' : '–'} · Mammoth Pass ${mhp != null ? inch(mhp) + '″' : 'n/a'}</div>`;
}

function showEsac(day) {
  const e = day.esac, el = $('esacCard');
  if (PUBLIC) el.classList.remove('avy-only');
  const chip = (v) => v ? `<span class="danger" style="background:${DANGER[v][1]};${v >= 4 ? 'color:#fff' : ''}">${v} ${DANGER[v][0]}</span>` : '–';
  el.innerHTML = e ? `<b>ESAC forecast</b> · <a href="https://www.esavalanche.org/forecasts" target="_blank" rel="noopener">esavalanche.org</a>
      <table><tr><td>Above treeline</td><td>${chip(e.upper)}</td></tr><tr><td>Near treeline</td><td>${chip(e.middle)}</td></tr>
      <tr><td>Below treeline</td><td>${chip(e.lower)}</td></tr></table><div class="sub">${e.problems.join(' · ')}</div>`
    : '<b>ESAC forecast</b><div class="sub">none in archive for this day</div>';
}

function showLegend() {
  const items = [];
  if (S.mode === 'snow') {
    items.push(`<div class="title">Snow quality <span class="seg"><button data-detail="0" class="${S.opts.detail ? '' : 'on'}">Simple</button><button data-detail="1" class="${S.opts.detail ? 'on' : ''}">Detailed</button></span></div>`);
    if (S.opts.detail && S.index.detail_states) {
      // by default only the types present right now, grouped under their main state; "show all" lists every type
      const present = new Set(S.legendAll ? S.index.detail_states : (S.present || []));
      for (const parent of S.index.surface_states.filter(k => k !== 'no_snow')) {
        const kids = S.index.detail_states.filter(d => S.index.detail_parent[d] === parent && present.has(d));
        if (!kids.length) continue;
        items.push(`<div class="sub" style="margin-top:3px">${QUALITY[parent][0]}</div>` + kids.map(d => `<div class="item"><span class="sw" style="background:${DETAIL[d][1]}"></span>${DETAIL[d][0]}</div>`).join(''));
      }
    } else {
      for (const k of S.index.surface_states.filter(k => k !== 'no_snow')) {
        if (k === 'wind_affected' && S.index.detail_states) {
          items.push('<div class="sub" style="margin-top:3px">Wind-affected, best → worst</div>' + WIND_GRADES.map(w =>
            `<div class="item"><span class="sw" style="background:${DETAIL[w][1]}"></span>${DETAIL[w][0]}</div>`).join(''));
        } else items.push(`<div class="item"><span class="sw" style="background:${QUALITY[k][1]}"></span>${QUALITY[k][0]}</div>`);
      }
    }
    if (S.opts.detail) items.push(`<a href="#" id="legendAll" class="sub">${S.legendAll ? 'show only types on the map now' : 'show all types'}</a>`);
    items.push('<div class="sub">Runs show the color of their slope.</div>');
    if (S.opts.depthAlpha) items.push(`<div class="title" style="margin-top:6px">Snow depth (opacity)</div><div class="item">${[10, 50, 100, 200].map(cm =>
      `<span class="sw" style="background:rgba(43,95,217,${depthAlpha(cm, 1).toFixed(2)})"></span>${inch(cm)}″`).join(' ')}</div>`);
  } else {
    items.push('<div class="title">Avalanche flags (experimental)</div>');
    items.push('<div class="item"><span class="sw" style="background:#c0392b"></span>Likely</div>');
    items.push('<div class="item"><span class="sw" style="background:#f39c12"></span>Possible</div>');
    items.push('<div class="sub">No color = not modeled, <b>not</b> safe.</div>');
  }
  if (S.opts.windTexture) items.push(`<div class="title" style="margin-top:6px">Wind texture${S.textureDir != null ? ` (wind from ${compass(S.textureDir)})` : ''}</div>
    <div class="item"><span class="sw" style="background:#3b1f4a"></span>Scoured / firm</div><div class="item"><span class="sw" style="background:#e8d6f0"></span>Deposited (buff or slab)</div>`);
  if (S.opts.wind) items.push(`<div class="title" style="margin-top:6px">Wind at ridge level</div>
    <div class="sub">Arrows point downwind; bigger = stronger. HRRR 3 km, smoothed for display.</div>`);
  if (S.opts.newSnow || S.opts.newSnowNext) items.push(`<div class="title" style="margin-top:6px">New snow, ${S.opts.newSnowNext ? 'next' : 'last'} 24 h</div><div class="item">${[[1, '#deebf7'], [5, '#9ecae1'], [15, '#4292c6'], [30, '#2171b5'], [50, '#08306b']].map(([v, c]) =>
    `<span class="sw" style="background:${c}"></span>${Math.max(1, inch(v))}″`).join(' ')}</div>`);
  $('legend').innerHTML = items.join('');
  $('legend').querySelectorAll('[data-detail]').forEach(b => b.onclick = () => { S.opts.detail = b.dataset.detail === '1'; saveOpts(); applyOpts(); });
  const la = $('legendAll'); if (la) la.onclick = (e) => { e.preventDefault(); S.legendAll = !S.legendAll; showLegend(); };
}

// ---------- options → map ----------
function applyOpts() {
  document.body.className = `mode-${S.mode}`;
  document.querySelectorAll('#modes button').forEach(b => b.classList.toggle('on', b.dataset.mode === S.mode));
  $('drawerTitle').textContent = `Customize: ${S.mode === 'snow' ? 'Snow quality' : 'Avalanche'}`;
  document.querySelectorAll('[data-opt]').forEach(el => {
    const v = S.opts[el.dataset.opt];
    if (el.type === 'checkbox') el.checked = !!v; else if (el.type === 'radio') el.checked = el.value === v; else el.value = v;
  });
  if (!S.layersReady) return;
  const vis = (id, on) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  const o = S.opts;
  vis('quality', S.mode === 'snow' && o.quality);
  vis('runs', o.runs); vis('runs-casing', o.runs); vis('run-labels', o.runs && o.runLabels);
  vis('flags', S.mode === 'avy' && o.flags); vis('runouts', S.mode === 'avy' && o.runouts); vis('unflagged', S.mode === 'avy' && o.unflagged);
  vis('slope', o.slope); vis('observed', S.mode === 'avy' && o.observed);
  vis('wind', o.wind); vis('wind-labels', o.wind); vis('newSnow', o.newSnow || o.newSnowNext); vis('texture', o.windTexture);
  vis('winter', o.base === 'winter'); vis('imagery', o.base === 'summer'); vis('hillshade', o.hillshade);
  vis('lifts', o.lifts); vis('lift-labels', o.lifts);
  map.setTerrain(o.terrain ? { source: 'dem', exaggeration: 1 } : null);
  if (S.mode === 'avy' && (o.flags || o.runouts || o.unflagged)) loadAvalanche();
  S.prevC = null;
  update();
}

document.querySelectorAll('[data-opt]').forEach(el => el.addEventListener(el.type === 'range' ? 'input' : 'change', () => {
  const k = el.dataset.opt;
  S.opts[k] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : (k === 'reason' ? Number(el.value) : el.value);
  if (k === 'newSnow' && el.checked) S.opts.newSnowNext = false;
  if (k === 'newSnowNext' && el.checked) S.opts.newSnow = false;
  saveOpts(); applyOpts();
}));
document.querySelectorAll('#modes button').forEach(b => b.onclick = () => {
  S.mode = b.dataset.mode; S.opts = loadOpts(S.mode); if (S.popup) S.popup.remove(); applyOpts();
});
$('customizeBtn').onclick = () => {
  const d = $('drawer'); d.hidden = !d.hidden; $('customizeBtn').classList.toggle('on', !d.hidden);
  setTimeout(() => map.resize(), 0); update();
};
$('closeDrawer').onclick = () => $('customizeBtn').click();
$('resetBtn').onclick = () => { localStorage.removeItem(`snowline.opts.${S.mode}`); S.opts = { ...DEFAULTS[S.mode] }; applyOpts(); };

// ---------- drawer extras: season strip, zone grid ----------
function drawStrip() {
  const cv = $('strip'), days = S.index.days;
  cv.width = cv.clientWidth * devicePixelRatio; cv.height = 56 * devicePixelRatio;
  const g = cv.getContext('2d'), W = cv.width, H = cv.height, w = W / days.length, s = devicePixelRatio;
  const maxSnow = Math.max(10, ...days.map(d => d.hrrr_snow_high_mm || 0));
  days.forEach((d, i) => {
    const x = i * w;
    if (d.esac) { g.fillStyle = DANGER[d.esac.upper][1]; g.fillRect(x, 0, Math.max(1, w - 0.5), 8 * s); }
    if (d.missing) { g.fillStyle = '#bbb'; g.fillRect(x, 10 * s, w, H - 10 * s); return; }
    const h = (d.hrrr_snow_high_mm || 0) / maxSnow * (H - 14 * s);
    g.fillStyle = '#3b6fb6'; g.fillRect(x, H - h, Math.max(1, w - 0.5), h);
    if (d.event && !PUBLIC) { g.fillStyle = '#000'; g.font = `${11 * s}px sans-serif`; g.fillText('▲', x - 4 * s, 20 * s); }
  });
  g.strokeStyle = '#27ae60'; g.lineWidth = 1.5 * s; g.beginPath();
  days.forEach((d, i) => { const y = H - (d.soft_share_13 || 0) * (H - 14 * s); i ? g.lineTo(i * w + w / 2, y) : g.moveTo(w / 2, y); });
  g.stroke();
  g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(S.dayIdx * w, 0, Math.max(2, w), H);
  cv.onclick = (e) => { S.dayIdx = Math.floor(e.offsetX * devicePixelRatio / w); update(); };
}

async function zoneDay(dateStr) {
  const hours = [];
  for (let hh = 6; hh <= 18; hh++) {
    const t = localToUTC(dateStr, hh), dd = await dayData(utcKey(t));
    hours.push({ hh, wx: dd && dd.wx, i: dd && dd.wx ? dd.wx.hours_utc.indexOf(t.getUTCHours()) : -1 });
  }
  return hours;
}
async function drawZoneGrid(dateStr) {
  const cv = $('zoneGrid'), g = cv.getContext('2d');
  g.clearRect(0, 0, cv.width, cv.height);
  const hours = await zoneDay(dateStr), aspects = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW', 'flat'], bands = ['high', 'mid', 'low'];
  const zid = {};
  for (const [z, m] of Object.entries(S.index.zones)) zid[`${m.band}_${m.aspect}`] = z;
  const x0 = 58, cw = (cv.width - x0) / hours.length, ch = 9.5;
  g.font = '9px sans-serif'; g.fillStyle = '#000';
  hours.forEach((h, k) => { if (h.hh % 2 === 0) g.fillText(String(h.hh), x0 + k * cw + 1, 9); });
  let y = 12;
  for (const b of bands) {
    g.fillStyle = '#000'; g.fillText(b, 2, y + 8);
    for (const a of aspects) {
      const z = zid[`${b}_${a}`];
      g.fillStyle = '#444'; g.fillText(a, 32, y + 8);
      hours.forEach((h, k) => {
        const ok = z && h.wx && h.i >= 0, m = ok ? h.wx.zones[z][h.i] : null, d = ok && h.wx.zones_detail ? h.wx.zones_detail[z][h.i] : null;
        g.fillStyle = m === null ? '#eee' : (m === 0 ? '#f4f4f4' : (S.opts.detail && d != null ? dColor(d) : simpleColor(m, d)));
        g.fillRect(x0 + k * cw, y, cw - 1, ch - 1);
      });
      y += ch;
    }
    y += 4;
  }
  const cur = hours.findIndex(h => h.hh === S.hour);
  if (cur >= 0) { g.strokeStyle = '#000'; g.lineWidth = 2; g.strokeRect(x0 + cur * cw, 11, cw - 1, y - 14); }
}

// ---------- click popups ----------
map.on('click', async (e) => {
  const order = S.mode === 'snow' ? ['runs', 'lifts', 'quality'] : ['flags', 'observed', 'runs', 'lifts'];
  const layers = order.filter(l => map.getLayer(l) && map.getLayoutProperty(l, 'visibility') !== 'none');
  const feats = map.queryRenderedFeatures(e.point, { layers });
  if (!feats.length) return;
  const f = order.map(l => feats.find(x => x.layer.id === l)).find(Boolean);
  const html = await popupHtml(f);
  if (S.popup) S.popup.remove();
  S.popup = new maplibregl.Popup({ maxWidth: '360px' }).setLngLat(e.lngLat).setHTML(html).addTo(map);
  if (S.afterPopup) { S.afterPopup(); S.afterPopup = null; }
});
['runs', 'lifts', 'flags', 'quality'].forEach(l => {
  map.on('mouseenter', l, () => map.getCanvas().style.cursor = 'pointer');
  map.on('mouseleave', l, () => map.getCanvas().style.cursor = '');
});

const bandOf = (elev) => { const b = S.index.bands_m; return elev < b[0] ? 'low' : elev < b[1] ? 'mid' : 'high'; };
const BAND_LABEL = { low: 'below ~8,900 ft', mid: '8,900–9,800 ft', high: 'above ~9,800 ft' };
const ft = (m) => Math.round(m * 3.281).toLocaleString();

async function popupHtml(f) {
  const p = f.properties, { day, i, wx, dd, h } = await hourData();
  if (f.layer.id === 'lifts') return `<b>${p.name || 'Lift'}</b><div class="sub">${p.aerialway || ''}</div>`;
  if (f.layer.id === 'observed') return `<b>Observed avalanche</b><pre>${JSON.stringify(p, null, 1)}</pre>`;
  if (f.layer.id === 'runs' || f.layer.id === 'quality') {
    const z = String(f.layer.id === 'runs' ? p.dominant_zone : p.zone), zm = S.index.zones[z] || {};
    const now = wx && i >= 0 && wx.zones[z] ? wx.zones[z][i] : null;
    const conf = now != null ? ['low', 'medium', 'high'][wx.zone_conf[z][i]] : '';
    const det = now != null && wx.zones_detail ? wx.zones_detail[z][i] : null;
    const win = (S.index.windows[z] || []).find(w => w.date === day.date) || {};
    S.afterPopup = () => drawMiniTimeline(z, day.date);
    const head = f.layer.id === 'runs' ? `<b>${p.name || 'Unnamed run'}</b> <span class="sub">${p.difficulty || ''} · faces ${p.aspect} · ${ft(p.elev_min_m)}–${ft(p.elev_max_m)} ft</span>`
      : `<b>${zm.aspect} aspects, ${BAND_LABEL[zm.band]}</b>`;
    return `${head}<div style="margin:6px 0"><span style="display:inline-block;width:12px;height:12px;border-radius:2px;background:${now != null ? simpleColor(now, det) : '#eee'}"></span>
      <b>${now != null ? simpleName(now, det) : '—'}</b> <span class="sub">${conf ? `(${conf} confidence)` : ''}</span>
      ${det != null && S.index.detail_states[det] !== 'no_snow' && !isWindGrade(det) ? `<div>Type: <b>${dName(det)}</b> <span class="sub">(low confidence)</span></div>` : ''}
      ${det != null && isWindGrade(det) ? '<div class="sub">Wind grade: low confidence</div>' : ''}</div>
      <table><tr><td>Snow depth</td><td>${wx && i >= 0 && wx.zone_hs && wx.zone_hs[z] ? `~${inch(wx.zone_hs[z][i])}″ (model)` : '—'}</td></tr>
      <tr><td>Softens</td><td>${win.soft_from != null ? `~${win.soft_from}:00–${win.soft_to}:00` : 'not today'}</td></tr>
      <tr><td>Heavy from</td><td>${win.heavy_from != null ? `~${win.heavy_from}:00` : '—'}</td></tr></table>
      <canvas id="mini" width="320" height="44"></canvas><div class="sub">Today 6 am – 6 pm</div>`;
  }
  // release area (avalanche mode)
  const id = f.id, n = S.n;
  const c = dd && dd.flags ? dd.flags[h * n + id - 1] : 0, r = dd && dd.flags ? dd.flags[n * 24 + h * n + id - 1] : 0;
  const k = dd && dd.flags ? dd.flags[2 * n * 24 + h * n + id - 1] : 0;
  const band = bandOf(p.elev_mean);
  S.afterPopup = () => drawAreaPanels(id, band, p.aspect, day.date);
  return `<b>${['Not flagged', 'Possible', 'Likely'][c]}</b> <span class="sub">${c ? `(${['low', 'medium', 'high'][k]} confidence) · ` : ''}experimental</span>
    <div>${Object.entries(REASON_BITS).filter(([b]) => r & b).map(([, v]) => v).join(', ') || (c ? '' : 'not modeled ≠ safe')}</div>
    <table><tr><td>Slope</td><td>faces ${p.aspect}, ${p.slope_mean}° · ${ft(p.elev_min)}–${ft(p.elev_max)} ft</td></tr>
    <tr><td>Size</td><td>${Math.round(p.area_m2).toLocaleString()} m² · runout ${ft(p.runout_m)} ft</td></tr></table>
    <canvas id="hist" width="320" height="40"></canvas><div class="sub">Season: daily max flag</div>
    <canvas id="prof" width="320" height="200"></canvas>`;
}

async function drawMiniTimeline(z, date) {
  const cv = $('mini'); if (!cv) return;
  const g = cv.getContext('2d'), hours = await zoneDay(date), w = cv.width / hours.length;
  hours.forEach((h, k) => {
    const ok = h.wx && h.i >= 0, m = ok ? h.wx.zones[z][h.i] : null, d = ok && h.wx.zones_detail ? h.wx.zones_detail[z][h.i] : null;
    g.fillStyle = m === null ? '#eee' : (m === 0 ? '#f4f4f4' : (S.opts.detail && d != null ? dColor(d) : simpleColor(m, d))); g.fillRect(k * w, 2, w - 1, 26);
    g.fillStyle = '#000'; g.font = '9px sans-serif'; if (h.hh % 3 === 0) g.fillText(String(h.hh), k * w + 2, 40);
    if (h.hh === S.hour) { g.strokeStyle = '#000'; g.lineWidth = 2; g.strokeRect(k * w, 1, w - 1, 28); }
  });
}

async function drawAreaPanels(id, band, aspect, date) {
  const hc = $('hist'); if (!hc) return;
  const g = hc.getContext('2d'), n = S.n, nd = S.index.days.length, w = hc.width / nd;
  for (let d = 0; d < nd; d++) {
    const v = S.daily[d * n + id - 1];
    g.fillStyle = v === 2 ? '#c0392b' : v === 1 ? '#f39c12' : '#eee'; g.fillRect(d * w, 4, Math.max(1, w - 0.3), 30);
  }
  g.fillStyle = '#000'; g.fillRect(S.dayIdx * w, 0, Math.max(1.5, w), 40);
  const key = `${S.season}/${band}_${aspect}`;
  if (!S.profileCache.has(key)) S.profileCache.set(key, await fetch(`season/${S.season}/snowpack/${band}_${aspect}.json`).then(r => r.ok ? r.json() : null));
  const prof = S.profileCache.get(key), pc = $('prof');
  if (!prof || !pc) return;
  const dates = Object.keys(prof).filter(d => d <= date).sort();
  if (!dates.length) return;
  drawProfile(pc.getContext('2d'), prof[dates[dates.length - 1]], `SNOWPACK ${band} band, ${aspect} 38° · ${dates[dates.length - 1]}`);
}

function drawProfile(g, pr, title) {
  const hs = Math.max(...pr.height_cm), H = 160, top = 28;
  g.font = '10px sans-serif'; g.fillStyle = '#000'; g.fillText(title, 2, 10);
  const scale = H / Math.max(hs, 50);
  let below = 0;
  for (let i = 0; i < pr.height_cm.length; i++) {
    const z1 = pr.height_cm[i], z0 = below; below = z1;
    const gt = Math.floor((pr.grain[i] || 0) / 100), hard = Math.abs(pr.hardness ? pr.hardness[i] : 1);
    g.fillStyle = (GRAIN[gt] || ['?', '#999'])[1];
    const w = 40 + 40 * Math.min(6, Math.max(1, hard));
    g.fillRect(300 - w, top + H - z1 * scale, w, Math.max(0.5, (z1 - z0) * scale));
    if (pr.sk38 && pr.sk38[i] < 1 && pr.sk38[i] > 0) { g.fillStyle = '#000'; g.fillRect(302, top + H - z1 * scale, 6, Math.max(1, (z1 - z0) * scale)); }
  }
  g.fillStyle = '#000'; g.fillText(`HS ${Math.round(hs)} cm · width = hardness · ■ = Sk38 < 1`, 2, 22);
}

// ---------- time controls ----------
$('hour').oninput = (e) => { S.hour = Number(e.target.value); update(); };
$('prevDay').onclick = () => { S.dayIdx = Math.max(0, S.dayIdx - 1); update(); };
$('nextDay').onclick = () => { S.dayIdx = Math.min(S.index.days.length - 1, S.dayIdx + 1); update(); };
$('date').onchange = (e) => { const i = S.index.days.findIndex(d => d.date === e.target.value); if (i >= 0) { S.dayIdx = i; update(); } };
$('play').onclick = () => {
  if (S.playing) { clearInterval(S.playing); S.playing = null; $('play').textContent = '▶'; return; }
  $('play').textContent = '❚❚';
  S.playing = setInterval(() => { S.hour++; if (S.hour > 23) { S.hour = 0; S.dayIdx = Math.min(S.index.days.length - 1, S.dayIdx + 1); } update(); }, 800);
};
window.addEventListener('resize', () => { if (S.index && !$('drawer').hidden) drawStrip(); });
applyOpts();
