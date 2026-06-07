/* Shelby County Demographic Explorer — V2 */
'use strict';
console.log('[app v2] starting');

/* ─── Layer configs (grouped) ────────────────────────────────────── */
const LAYER_GROUPS = [
  {group:'Equity & vulnerability', layers:[
    {key:'transit_need', name:'Transit Need Index (composite)',  unit:'',  scheme:'YlOrRd', max:100, isCount:true},
    {key:'pct_pov',      name:'% Households below poverty',      unit:'%', scheme:'YlOrRd', max:50},
    {key:'pct_0veh',     name:'% Zero-vehicle households',       unit:'%', scheme:'YlOrRd', max:40},
    {key:'pct_disabled', name:'% Population with a disability',  unit:'%', scheme:'Reds',   max:25},
    {key:'pct_lep',      name:'% Limited-English households',    unit:'%', scheme:'Oranges',max:25},
  ]},
  {group:'Race & ethnicity', layers:[
    {key:'pct_minority', name:'% Minority (non-white-non-Hisp.)',unit:'%', scheme:'PuRd',   max:100},
    {key:'pct_black',    name:'% Black (non-Hispanic)',          unit:'%', scheme:'Purples',max:100},
    {key:'pct_hispanic', name:'% Hispanic',                      unit:'%', scheme:'OrRd',   max:25},
    {key:'pct_asian',    name:'% Asian',                         unit:'%', scheme:'BuGn',   max:25},
  ]},
  {group:'Age', layers:[
    {key:'pct_seniors',  name:'% Seniors (65+)',                 unit:'%', scheme:'BuPu',   max:30},
    {key:'pct_children', name:'% Children (under 18)',           unit:'%', scheme:'YlGn',   max:40},
    {key:'med_age',      name:'Median age (years)',              unit:'',  scheme:'YlOrBr', max:60, isCount:true},
  ]},
  {group:'Income & education', layers:[
    {key:'med_inc',      name:'Median household income ($)',     unit:'$', scheme:'BuGn',   max:120000, isCount:true},
    {key:'pct_no_hs',    name:'% Adults without HS diploma',     unit:'%', scheme:'Reds',   max:25},
    {key:'pct_bachplus', name:'% Adults with bachelor or more',  unit:'%', scheme:'BuGn',   max:60},
  ]},
  {group:'Density', layers:[
    {key:'pop',          name:'Total population',                unit:'',  scheme:'Blues',  max:3000, isCount:true},
    {key:'density',      name:'Population density (per sq km)',  unit:'',  scheme:'YlGnBu', max:8000, isCount:true},
    {key:'hh_density',   name:'Household density (per sq km)',   unit:'',  scheme:'YlGnBu', max:3500, isCount:true},
    {key:'hu_density',   name:'Housing-unit density (per sq km)',unit:'',  scheme:'YlGnBu', max:4000, isCount:true},
  ]},
  {group:'Commute mode', layers:[
    {key:'pct_transit',     name:'% Transit commuters',           unit:'%', scheme:'Greens', max:10},
    {key:'pct_drove',       name:'% Drove alone',                 unit:'%', scheme:'Greys',  max:100},
    {key:'pct_walk',        name:'% Walked',                      unit:'%', scheme:'Greens', max:10},
    {key:'pct_wfh',         name:'% Worked from home',            unit:'%', scheme:'BuPu',   max:25},
    {key:'pct_carless_cmt', name:'% Carless commute (transit+walk+WFH)', unit:'%', scheme:'BuGn', max:30},
    {key:'trans_dep',       name:'Transit-dependent (count)',     unit:'',  scheme:'Reds',   max:2000, isCount:true},
  ]},
];
const LAYERS = LAYER_GROUPS.flatMap(g => g.layers);

/* Count (extensive) columns — summable, so they get area-weighted by the
   free-area overlap fraction. Everything else (pct_*, med_*, density,
   transit_need, GEOID) is a rate/identifier and is left as-is. Keep this in
   sync with the sumCols list in aggregate(). */
const COUNT_COLS = ['pop','hh','seniors','children','disabled','minority',
                    'hh_0veh','workers','transit_cmt','drove','walk','wfh',
                    'pov_hh','trans_dep','lep_hh','hu','area_km2'];

/* Minimum BG-area overlap fraction for a block group to be included in a
   free-area selection/export. Below this, the overlap is treated as a
   negligible boundary sliver and dropped. Used by BOTH selectedFeatures()
   (export) and aggregateFreeArea() (right-hand panel) so the two stay
   consistent. */
const FREE_AREA_MIN_FRAC = 0.05;   // 5%

/* ─── Basemaps ───────────────────────────────────────────────────── */
const BASEMAPS = {
  'carto-light': {
    url:'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
    opts:{attribution:'© OpenStreetMap © CARTO', subdomains:'abcd', maxZoom:19}},
  'carto-dark': {
    url:'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    opts:{attribution:'© OpenStreetMap © CARTO', subdomains:'abcd', maxZoom:19}},
  'osm': {
    url:'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    opts:{attribution:'© OpenStreetMap contributors', maxZoom:19}},
  'esri-sat': {
    url:'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    opts:{attribution:'Tiles © Esri', maxZoom:19}},
};

/* ─── State ──────────────────────────────────────────────────────── */
let bgData = null, routesData = null, stopsData = null;
let bgLayer = null, routesLayer = null, stopsLayer = null, basemap = null;
let countyBaseline = null;

let selectionSets = {A: new Set()};          // dynamic A/B/C/D…
let activeSetKey  = 'A';

let freeArea = null;             // turf feature (polygon) for area-weighted analysis
let freeAreaLayer = null;        // Leaflet layer rendering freeArea

let currentLayer = LAYERS[0];
let currentTool  = 'click';
let addMode      = true;
let opacity      = 0.65;
let showBorders  = true;
let showLayer    = true;
let bufferRadius = 0.5;          // miles

let filters = [];                // [{field, op, value}]

let colorScaleCache = {};
let centroidCache  = new Map();
let bgGeomCache    = new Map();   // GEOID -> turf feature
let bgAreaCache    = new Map();   // GEOID -> sq km
let lastPaintGeoid = null;
let lastHoverGeoid = null;

/* ─── Map ────────────────────────────────────────────────────────── */
const map = L.map('map', {zoomControl:true, preferCanvas:true}).setView([35.13,-89.95], 11);
basemap = L.tileLayer(BASEMAPS['carto-light'].url, BASEMAPS['carto-light'].opts).addTo(map);
console.log('[app v2] map initialized');

/* ─── Init UI synchronously ──────────────────────────────────────── */
try {
  populateLayerList();
  setupTools();
  setupControls();
  populateSetTabs();
  console.log('[app v2] UI wired');
} catch (err) {
  console.error('[app v2] UI setup failed', err);
}

/* ─── Fetch BG GeoJSON + GTFS in parallel ────────────────────────── */
Promise.all([
  fetch('data/shelby_bg.geojson').then(r => r.json()),
  fetch('data/mata_routes.geojson').then(r => r.ok ? r.json() : null).catch(() => null),
  fetch('data/mata_stops.geojson').then(r => r.ok ? r.json() : null).catch(() => null),
]).then(([bg, routes, stops]) => {
  bgData = bg;
  routesData = routes;
  stopsData = stops;
  console.log('[app v2] data loaded:', bg.features.length, 'BGs,',
              routes && routes.features.length, 'routes,',
              stops && stops.features.length, 'stops');
  try {
    buildCaches();
    computeBaseline();
    renderBG();
    updateStats();
    if (bgLayer && bgLayer.getBounds().isValid()) map.fitBounds(bgLayer.getBounds());
    parseUrlState();
    console.log('[app v2] ready');
  } catch (err) {
    console.error('[app v2] render error', err);
    alert('Render error: ' + err.message);
  }
}).catch(err => {
  console.error('[app v2] fetch error', err);
  alert('Failed to load data: ' + err.message);
});

/* ============================================================== */
/* ===                  LAYER PANEL                            === */
/* ============================================================== */
function populateLayerList() {
  const c = document.getElementById('layerList');
  c.innerHTML = '';
  const off = document.createElement('div');
  off.className = 'layer-item' + (showLayer ? '' : ' active');
  off.innerHTML = '<span class="swatch off">⊘</span><span class="name"><i>(no background)</i></span>';
  off.onclick = () => {
    showLayer = false;
    document.querySelectorAll('#layerList .layer-item').forEach(el => el.classList.remove('active'));
    off.classList.add('active');
    if (bgLayer) restyleAll();
    drawLegend();
    updateUrl();
  };
  c.appendChild(off);

  LAYER_GROUPS.forEach(grp => {
    const h = document.createElement('div');
    h.className = 'layer-item grp-header';
    h.textContent = grp.group;
    c.appendChild(h);
    grp.layers.forEach((l, idx) => {
      const i = LAYERS.indexOf(l);
      const scale = chroma.scale(l.scheme).domain([0, l.max]).mode('lab');
      const swatchGrad = `linear-gradient(to right, ${scale(0).hex()}, ${scale(l.max/2).hex()}, ${scale(l.max).hex()})`;
      const item = document.createElement('div');
      const isActive = showLayer && currentLayer === l;
      item.className = 'layer-item' + (isActive ? ' active' : '');
      item.dataset.idx = i;
      item.innerHTML = `<span class="swatch" style="background:${swatchGrad}"></span><span class="name">${l.name}</span>`;
      item.onclick = () => {
        currentLayer = l;
        showLayer = true;
        document.querySelectorAll('#layerList .layer-item').forEach(el => el.classList.remove('active'));
        item.classList.add('active');
        if (bgData) restyleAll();
        drawLegend();
        updateUrl();
      };
      c.appendChild(item);
    });
  });
  drawLegend();
}

function drawLegend() {
  const c = document.getElementById('legend');
  if (!showLayer) { c.innerHTML = '<i>Background layer off.</i>'; return; }
  const scale = chroma.scale(currentLayer.scheme).domain([0, currentLayer.max]).mode('lab');
  const N = 8;
  let bars = '';
  for (let i = 0; i < N; i++) {
    const v = (i + 0.5) / N * currentLayer.max;
    bars += `<div style="background:${scale(v).hex()}"></div>`;
  }
  const fmt = v => currentLayer.unit === '$' ? '$' + v.toLocaleString() :
                   currentLayer.isCount       ? v.toLocaleString()      :
                                                v + currentLayer.unit;
  c.innerHTML = `
    <div><b>${currentLayer.name}</b></div>
    <div class="legend-bar">${bars}</div>
    <div class="legend-ticks">
      <span>0</span><span>${fmt(currentLayer.max/2)}</span><span>${fmt(currentLayer.max)}+</span>
    </div>`;
}

/* ============================================================== */
/* ===                  BG RENDER & STYLE                      === */
/* ============================================================== */
function buildCaches() {
  for (const l of LAYERS)
    colorScaleCache[l.key] = chroma.scale(l.scheme).domain([0, l.max]).mode('lab');
  centroidCache.clear(); bgGeomCache.clear(); bgAreaCache.clear();
  bgData.features.forEach(f => {
    try {
      const c = turf.centroid(f).geometry.coordinates;
      centroidCache.set(f.properties.GEOID, c);
      bgGeomCache.set(f.properties.GEOID, f);
      // Use precomputed area_km2 from properties when available
      const ak = f.properties.area_km2;
      bgAreaCache.set(f.properties.GEOID, ak != null ? +ak : turf.area(f) / 1e6);
    } catch (e) {}
  });
  console.log('[cache] built',
              Object.keys(colorScaleCache).length, 'scales,',
              centroidCache.size, 'centroids');
}

function renderBG() {
  if (bgLayer) { map.removeLayer(bgLayer); }
  bgLayer = L.geoJSON(bgData, {style: styleFn}).addTo(map);

  // Hover preview + popup
  bgLayer.on('mouseover', e => {
    const p = e.layer.feature.properties;
    lastHoverGeoid = p.GEOID;
    showHoverTip(e.originalEvent, p);
  });
  bgLayer.on('mousemove', e => moveHoverTip(e.originalEvent));
  bgLayer.on('mouseout', () => hideHoverTip());
  // Safety: hide hover tip if mouse leaves the map container entirely
  map.getContainer().addEventListener('mouseleave', hideHoverTip);
  bgLayer.on('click', e => {
    if (currentTool !== 'click') return;
    const p = e.layer.feature.properties;
    L.popup({maxWidth:280}).setLatLng(e.latlng).setContent(bgPopup(p)).openOn(map);
  });
}

function styleFn(f) {
  const p = f.properties;
  const v = p[currentLayer.key];
  const sel = activeSet();                          // direct Set ref
  const isSel = sel.has(p.GEOID);                   // O(1) instead of O(N)
  const passFilter = !filters.length || filterPasses(p);
  const scale = colorScaleCache[currentLayer.key];
  const baseFill = showLayer
    ? ((v == null || isNaN(v)) ? '#cccccc' : scale(v).hex())
    : 'transparent';
  const fillOp = showLayer ? (passFilter ? opacity : opacity * 0.18) : 0;
  return {
    fillColor:   baseFill,
    fillOpacity: fillOp,
    color:       isSel ? '#1a73e8' : (passFilter ? '#666' : '#bbb'),
    weight:      isSel ? 2.5 : (showBorders ? (passFilter ? 0.5 : 0.2) : 0),
    opacity:     showBorders || isSel ? 1 : 0,
  };
}

function restyleAll() { if (bgLayer) bgLayer.setStyle(styleFn); }

function bgPopup(p) {
  const fmt  = v => v == null ? '—' : Number(v).toLocaleString(undefined,{maximumFractionDigits:0});
  const fmtP = v => v == null ? '—' : Number(v).toFixed(1) + '%';
  return `<div class="bg-popup"><b>BG ${p.GEOID.slice(-1)} · Tract ${p.GEOID.slice(5,11)}</b>
    <table>
      <tr><td>Population</td><td>${fmt(p.pop)}</td></tr>
      <tr><td>Households</td><td>${fmt(p.hh)}</td></tr>
      <tr><td>Median income</td><td>$${fmt(p.med_inc)}</td></tr>
      <tr><td>% Poverty</td><td>${fmtP(p.pct_pov)}</td></tr>
      <tr><td>% Minority</td><td>${fmtP(p.pct_minority)}</td></tr>
      <tr><td>% Zero-vehicle HH</td><td>${fmtP(p.pct_0veh)}</td></tr>
      <tr><td>% Transit commute</td><td>${fmtP(p.pct_transit)}</td></tr>
      <tr><td>% Disability</td><td>${fmtP(p.pct_disabled)}</td></tr>
      <tr><td>% Seniors (65+)</td><td>${fmtP(p.pct_seniors)}</td></tr>
      <tr><td>% Children (&lt;18)</td><td>${fmtP(p.pct_children)}</td></tr>
      <tr><td>Transit-need idx</td><td>${fmtP(p.transit_need)}</td></tr>
    </table></div>`;
}

/* ============================================================== */
/* ===                  HOVER TIP                              === */
/* ============================================================== */
function showHoverTip(ev, p) {
  const tip = document.getElementById('hoverTip');
  const fmt  = v => v == null ? '—' : Math.round(v).toLocaleString();
  const fmtP = v => v == null ? '—' : v.toFixed(1) + '%';
  tip.innerHTML = `
    <b>BG ${p.GEOID.slice(-1)} · Tract ${p.GEOID.slice(5,11)}</b><br>
    <div class="row"><span>Population</span><span>${fmt(p.pop)}</span></div>
    <div class="row"><span>% Poverty</span><span>${fmtP(p.pct_pov)}</span></div>
    <div class="row"><span>% 0-veh HH</span><span>${fmtP(p.pct_0veh)}</span></div>
    <div class="row"><span>% Minority</span><span>${fmtP(p.pct_minority)}</span></div>
    <div class="row"><span>Median inc</span><span>$${fmt(p.med_inc)}</span></div>
  `;
  tip.style.display = 'block';
  moveHoverTip(ev);
}
function moveHoverTip(ev) {
  const tip = document.getElementById('hoverTip');
  tip.style.left = (ev.clientX + 14) + 'px';
  tip.style.top  = (ev.clientY + 14) + 'px';
}
function hideHoverTip() {
  document.getElementById('hoverTip').style.display = 'none';
  lastHoverGeoid = null;
}

/* ============================================================== */
/* ===                  SELECTION                              === */
/* ============================================================== */
function sets() { return Array.from(selectionSets[activeSetKey] || []); }
function activeSet() { return selectionSets[activeSetKey]; }

function applySel(geoid) {
  if (!geoid) return;
  if (addMode) activeSet().add(geoid);
  else         activeSet().delete(geoid);
}
function toggleSel(geoid) {
  if (!geoid) return;
  if (activeSet().has(geoid)) activeSet().delete(geoid);
  else activeSet().add(geoid);
}

function findGeoidAt(latlng) {
  if (!bgData) return null;
  const pt = turf.point([latlng.lng, latlng.lat]);
  for (const f of bgData.features) {
    try { if (turf.booleanPointInPolygon(pt, f)) return f.properties.GEOID; }
    catch (e) {}
  }
  return null;
}

function selectByBounds(bounds) {
  if (!bgData) return;
  let n = 0;
  for (const f of bgData.features) {
    const c = centroidCache.get(f.properties.GEOID);
    if (!c) continue;
    if (bounds.contains(L.latLng(c[1], c[0]))) { applySel(f.properties.GEOID); n++; }
  }
  console.log('[rect] +/-', n, 'BGs');
  restyleAll(); updateStats(); updateUrl();
}

function selectByTurfPoly(poly) {
  if (!bgData) return;
  let n = 0;
  for (const f of bgData.features) {
    const c = centroidCache.get(f.properties.GEOID);
    if (!c) continue;
    if (turf.booleanPointInPolygon(turf.point(c), poly)) { applySel(f.properties.GEOID); n++; }
  }
  console.log('[poly] +/-', n, 'BGs');
  restyleAll(); updateStats(); updateUrl();
}

/* ============================================================== */
/* ===                  SELECTION SETS (A/B/C…)                === */
/* ============================================================== */
function populateSetTabs() {
  const c = document.getElementById('setTabs');
  c.innerHTML = '';
  Object.keys(selectionSets).forEach(k => {
    const ct = selectionSets[k].size;
    const t = document.createElement('div');
    t.className = 'set-tab' + (k === activeSetKey ? ' active' : '');
    t.innerHTML = `Set ${k}<span class="ct">${ct}</span>`;
    t.onclick = () => { activeSetKey = k; populateSetTabs(); restyleAll(); updateStats(); updateUrl(); };
    c.appendChild(t);
  });
  const add = document.createElement('div');
  add.className = 'set-tab add-btn';
  add.textContent = '+';
  add.title = 'Add a new selection set';
  add.onclick = () => {
    const used = new Set(Object.keys(selectionSets));
    const letters = 'ABCDEFGHIJ';
    for (const L of letters) if (!used.has(L)) {
      selectionSets[L] = new Set();
      activeSetKey = L;
      populateSetTabs(); restyleAll(); updateStats(); updateUrl();
      return;
    }
  };
  c.appendChild(add);
}

/* ============================================================== */
/* ===                  TOOLS                                  === */
/* ============================================================== */
let isPainting = false;
let rectStart = null, rectLayer = null;
let polyPoints = [], polyMarkers = [], polyLine = null;
let freePoints = [], freeMarkers = [], freeLine = null;
let bufferPoint = null;

function setupTools() {
  document.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.tool-btn[data-tool]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentTool = btn.dataset.tool;
      cancelInteractive();
      map.getContainer().style.cursor = (currentTool === 'click' ? '' : 'crosshair');
      const dragOff = ['rect','paint'].includes(currentTool);
      if (dragOff) map.dragging.disable(); else map.dragging.enable();
      if (currentTool === 'poly' || currentTool === 'free') map.doubleClickZoom.disable();
      else map.doubleClickZoom.enable();
      document.getElementById('bufferOpts').style.display = (currentTool === 'buffer' ? 'flex' : 'none');
      console.log('[tool]', currentTool);
    };
  });

  document.getElementById('clearBtn').onclick = () => {
    activeSet().clear(); clearFreeArea();
    restyleAll(); updateStats(); populateSetTabs(); updateUrl();
  };
  document.getElementById('addModeBtn').onclick = () => {
    addMode = true;
    document.getElementById('addModeBtn').classList.add('active');
    document.getElementById('subModeBtn').classList.remove('active');
  };
  document.getElementById('subModeBtn').onclick = () => {
    addMode = false;
    document.getElementById('subModeBtn').classList.add('active');
    document.getElementById('addModeBtn').classList.remove('active');
  };

  document.getElementById('bufferRadius').onchange = e => { bufferRadius = parseFloat(e.target.value) || 0.5; };

  /* Map mouse events */
  map.on('mousedown', e => {
    if (currentTool === 'paint') {
      isPainting = true; lastPaintGeoid = null;
      const g = findGeoidAt(e.latlng);
      if (g) { applySel(g); lastPaintGeoid = g; restyleAll(); updateStats(); populateSetTabs(); }
    } else if (currentTool === 'rect') {
      rectStart = e.latlng;
      if (rectLayer) map.removeLayer(rectLayer);
      rectLayer = L.rectangle([rectStart, rectStart],
                  {color:'#1a73e8', weight:1.5, fillOpacity:0.1}).addTo(map);
    }
  });
  map.on('mousemove', e => {
    if (currentTool === 'paint' && isPainting) {
      const g = findGeoidAt(e.latlng);
      if (g && g !== lastPaintGeoid) {
        applySel(g); lastPaintGeoid = g; restyleAll(); updateStats(); populateSetTabs();
      }
    } else if (currentTool === 'rect' && rectStart && rectLayer) {
      rectLayer.setBounds([rectStart, e.latlng]);
    }
  });
  map.on('mouseup', e => {
    if (currentTool === 'paint') { isPainting = false; lastPaintGeoid = null; updateUrl(); }
    else if (currentTool === 'rect' && rectStart) {
      selectByBounds(L.latLngBounds(rectStart, e.latlng));
      rectStart = null;
      if (rectLayer) { map.removeLayer(rectLayer); rectLayer = null; }
    }
  });
  window.addEventListener('mouseup', () => {
    isPainting = false;
    if (rectStart) { rectStart = null;
      if (rectLayer) { map.removeLayer(rectLayer); rectLayer = null; } }
  });

  map.on('click', e => {
    if (currentTool === 'click') {
      const g = findGeoidAt(e.latlng);
      if (g) { toggleSel(g); restyleAll(); updateStats(); populateSetTabs(); updateUrl(); }
    } else if (currentTool === 'poly') {
      addPolyVertex(e.latlng);
    } else if (currentTool === 'free') {
      addFreeVertex(e.latlng);
    } else if (currentTool === 'buffer') {
      applyBuffer(e.latlng, bufferRadius);
    }
  });

  map.on('dblclick', e => {
    if (currentTool === 'poly')  { L.DomEvent.stop(e); closePolygon(); }
    if (currentTool === 'free')  { L.DomEvent.stop(e); closeFreeArea(); }
  });
}

function cancelInteractive() {
  // close any in-progress drawing
  cancelPolygon(); cancelFree();
  if (rectLayer) { map.removeLayer(rectLayer); rectLayer = null; rectStart = null; }
}

function addPolyVertex(latlng) {
  polyPoints.push([latlng.lng, latlng.lat]);
  polyMarkers.push(L.circleMarker(latlng,
    {radius:4, color:'#1a73e8', fillColor:'#1a73e8', fillOpacity:1}).addTo(map));
  if (polyLine) map.removeLayer(polyLine);
  polyLine = L.polyline(polyPoints.map(p=>[p[1],p[0]]),
              {color:'#1a73e8', weight:2, dashArray:'5,5'}).addTo(map);
}
function closePolygon() {
  if (polyPoints.length < 3) { cancelPolygon(); return; }
  const closed = [...polyPoints, polyPoints[0]];
  selectByTurfPoly(turf.polygon([closed]));
  cancelPolygon();
}
function cancelPolygon() {
  polyPoints = [];
  polyMarkers.forEach(m => map.removeLayer(m)); polyMarkers = [];
  if (polyLine) { map.removeLayer(polyLine); polyLine = null; }
}

function addFreeVertex(latlng) {
  freePoints.push([latlng.lng, latlng.lat]);
  freeMarkers.push(L.circleMarker(latlng,
    {radius:4, color:'#fb8c00', fillColor:'#fb8c00', fillOpacity:1}).addTo(map));
  if (freeLine) map.removeLayer(freeLine);
  freeLine = L.polyline(freePoints.map(p=>[p[1],p[0]]),
              {color:'#fb8c00', weight:2, dashArray:'5,5'}).addTo(map);
}
function closeFreeArea() {
  if (freePoints.length < 3) { cancelFree(); return; }
  const closed = [...freePoints, freePoints[0]];
  setFreeArea(turf.polygon([closed]));
  cancelFree();
}
function cancelFree() {
  freePoints = [];
  freeMarkers.forEach(m => map.removeLayer(m)); freeMarkers = [];
  if (freeLine) { map.removeLayer(freeLine); freeLine = null; }
}

function applyBuffer(latlng, milesRadius) {
  const km = milesRadius * 1.60934;
  const center = turf.point([latlng.lng, latlng.lat]);
  const circle = turf.buffer(center, km, {units:'kilometers', steps:64});
  setFreeArea(circle);
}

function setFreeArea(turfFeat) {
  freeArea = turfFeat;
  if (freeAreaLayer) map.removeLayer(freeAreaLayer);
  freeAreaLayer = L.geoJSON(freeArea, {style:{color:'#fb8c00', weight:2, fillOpacity:0.15}}).addTo(map);
  document.getElementById('freeAreaInfo').style.display = 'block';
  updateStats();
}
function clearFreeArea() {
  freeArea = null;
  if (freeAreaLayer) { map.removeLayer(freeAreaLayer); freeAreaLayer = null; }
  document.getElementById('freeAreaInfo').style.display = 'none';
  updateStats();
}

/* ============================================================== */
/* ===                  FILTER                                 === */
/* ============================================================== */
const FILTERABLE = LAYERS.map(l => ({key:l.key, name:l.name}));
function setupFilterUI() {
  document.getElementById('addFilterBtn').onclick = () => { filters.push({field:'pct_pov',op:'>',value:30}); renderFilterRows(); restyleAll(); };
  document.getElementById('clearFilterBtn').onclick = () => { filters = []; renderFilterRows(); restyleAll(); };
  renderFilterRows();
}
function renderFilterRows() {
  const c = document.getElementById('filterRows');
  c.innerHTML = '';
  filters.forEach((f, idx) => {
    const row = document.createElement('div');
    row.className = 'filter-row';
    const fieldSel = document.createElement('select');
    fieldSel.className = 'field';
    FILTERABLE.forEach(opt => {
      const o = document.createElement('option'); o.value = opt.key; o.textContent = opt.name;
      if (opt.key === f.field) o.selected = true;
      fieldSel.appendChild(o);
    });
    fieldSel.onchange = e => { f.field = e.target.value; restyleAll(); };
    const opSel = document.createElement('select');
    ['>', '>=', '<', '<=', '=='].forEach(op => {
      const o = document.createElement('option'); o.value = op; o.textContent = op;
      if (op === f.op) o.selected = true; opSel.appendChild(o);
    });
    opSel.onchange = e => { f.op = e.target.value; restyleAll(); };
    const valInp = document.createElement('input');
    valInp.type = 'number'; valInp.className = 'val'; valInp.value = f.value;
    valInp.oninput = e => { f.value = parseFloat(e.target.value); restyleAll(); };
    const del = document.createElement('button'); del.className = 'del'; del.textContent='✕';
    del.onclick = () => { filters.splice(idx, 1); renderFilterRows(); restyleAll(); };
    row.append(fieldSel, opSel, valInp, del);
    c.appendChild(row);
  });
}
function filterPasses(p) {
  for (const f of filters) {
    const v = p[f.field];
    if (v == null || isNaN(v)) return false;
    if (f.op === '>'  && !(v >  f.value)) return false;
    if (f.op === '>=' && !(v >= f.value)) return false;
    if (f.op === '<'  && !(v <  f.value)) return false;
    if (f.op === '<=' && !(v <= f.value)) return false;
    if (f.op === '==' && !(v == f.value)) return false;
  }
  return true;
}

/* ============================================================== */
/* ===                  OVERLAYS (routes / stops)              === */
/* ============================================================== */
function showRoutes(on) {
  if (on && routesData && !routesLayer) {
    routesLayer = L.geoJSON(routesData, {
      style: f => ({color: f.properties.color || '#444', weight: 3, opacity: 0.75}),
      onEachFeature: (f, l) => l.bindTooltip(`<b>Rt ${f.properties.short_name}</b> — ${f.properties.long_name}`),
    }).addTo(map);
  } else if (!on && routesLayer) { map.removeLayer(routesLayer); routesLayer = null; }
}
function showStops(on) {
  if (on && stopsData && !stopsLayer) {
    stopsLayer = L.geoJSON(stopsData, {
      pointToLayer: (f, ll) => L.circleMarker(ll, {
        radius:3, color:'#2c7a2c', fillColor:'#62c462', fillOpacity:0.9, weight:1,
      }),
      onEachFeature: (f, l) => l.bindTooltip(f.properties.name, {sticky:true}),
    }).addTo(map);
  } else if (!on && stopsLayer) { map.removeLayer(stopsLayer); stopsLayer = null; }
}

/* ============================================================== */
/* ===                  CONTROLS WIRING                        === */
/* ============================================================== */
function setupControls() {
  document.getElementById('opacityRange').oninput = e => { opacity = (+e.target.value)/100; if (bgLayer) restyleAll(); };
  document.getElementById('showBordersChk').onchange = e => { showBorders = e.target.checked; if (bgLayer) restyleAll(); };

  /* zoom & reset */
  document.getElementById('zoomBtn').onclick = () => zoomToSelection();
  document.getElementById('resetViewBtn').onclick = () => { if (bgLayer) map.fitBounds(bgLayer.getBounds()); };

  /* basemap */
  document.getElementById('basemapSelect').onchange = e => {
    const def = BASEMAPS[e.target.value];
    if (basemap) map.removeLayer(basemap);
    basemap = L.tileLayer(def.url, def.opts).addTo(map);
    updateUrl();
  };

  /* overlays */
  document.getElementById('showRoutesChk').onchange = e => { showRoutes(e.target.checked); updateUrl(); };
  document.getElementById('showStopsChk').onchange  = e => { showStops(e.target.checked); updateUrl(); };

  /* filter */
  setupFilterUI();

  /* search (Nominatim) */
  document.getElementById('searchBtn').onclick = doSearch;
  document.getElementById('searchBox').addEventListener('keydown', e => {
    if (e.key === 'Enter') doSearch();
  });

  /* import / export */
  document.getElementById('importFile').onchange = handleImport;
  document.getElementById('exportCsvBtn').onclick = exportCSV;
  document.getElementById('exportGeoBtn').onclick = exportGeoJSON;
  document.getElementById('exportShpBtn').onclick = exportShapefile;

  /* free area widget */
  document.getElementById('freeAreaInfo').innerHTML =
    '<b>Free area active</b><br>Stats below are area-weighted from intersecting BGs.<br>' +
    '<button id="clearFreeBtn">Clear area</button>';
  document.getElementById('clearFreeBtn').onclick = () => clearFreeArea();

  /* URL */
  document.getElementById('copyUrlBtn').onclick = () => {
    updateUrl();
    navigator.clipboard.writeText(location.href).then(() => alert('URL copied!'));
  };
}

function zoomToSelection() {
  if (freeAreaLayer) { map.fitBounds(freeAreaLayer.getBounds(), {padding:[40,40]}); return; }
  const sel = activeSet();
  if (sel.size === 0) {
    if (bgLayer) map.fitBounds(bgLayer.getBounds());
    return;
  }
  const feats = bgData.features.filter(f => sel.has(f.properties.GEOID));
  const layer = L.geoJSON({type:'FeatureCollection', features:feats});
  if (layer.getBounds().isValid()) map.fitBounds(layer.getBounds(), {padding:[40,40]});
}

/* ============================================================== */
/* ===                  SEARCH (Nominatim)                     === */
/* ============================================================== */
async function doSearch() {
  const q = document.getElementById('searchBox').value.trim();
  if (!q) return;
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`;
    const r = await fetch(url, {headers:{'Accept':'application/json'}});
    const arr = await r.json();
    if (!arr.length) { alert('No results for "' + q + '"'); return; }
    const lat = parseFloat(arr[0].lat), lon = parseFloat(arr[0].lon);
    map.setView([lat, lon], 15);
    L.popup().setLatLng([lat,lon]).setContent(`<b>${q}</b><br>${arr[0].display_name}`).openOn(map);
  } catch (err) { alert('Search failed: ' + err.message); }
}

/* ============================================================== */
/* ===                  IMPORT (.zip shapefile / .geojson)     === */
/* ============================================================== */
async function handleImport(e) {
  const file = e.target.files[0];
  if (!file) return;
  const mode = document.querySelector('input[name=importMode]:checked').value;
  try {
    let gj;
    if (/\.zip$/i.test(file.name)) {
      const buf = await file.arrayBuffer();
      gj = await shp(buf);
    } else {
      const txt = await file.text();
      gj = JSON.parse(txt);
    }
    // Normalize: may be {features:[...]} or array of {features:[...]}
    if (Array.isArray(gj)) gj = gj[0];
    if (!gj || !gj.features) throw new Error('Bad GeoJSON / shapefile');
    console.log('[import] features:', gj.features.length);

    // Combine all geometries into a single polygon (union of polygons)
    const polys = gj.features.filter(f =>
      f.geometry && (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'));
    if (!polys.length) { alert('No polygons found in import'); return; }
    let merged = polys[0];
    for (let i = 1; i < polys.length; i++) merged = safeUnion(merged, polys[i]);

    if (mode === 'free') {
      setFreeArea(merged);
      map.fitBounds(L.geoJSON(merged).getBounds(), {padding:[40,40]});
    } else {
      // Centroid-in-polygon: select BGs whose centroid is inside imported geom
      let n = 0;
      bgData.features.forEach(f => {
        const c = centroidCache.get(f.properties.GEOID);
        if (!c) return;
        if (turf.booleanPointInPolygon(turf.point(c), merged)) {
          activeSet().add(f.properties.GEOID); n++;
        }
      });
      restyleAll(); updateStats(); populateSetTabs(); updateUrl();
      // Show the imported polygon outline for 6 seconds so user sees what they imported
      const ghost = L.geoJSON(merged, {
        style:{color:'#9c27b0', weight:2.5, fillOpacity:0.05, dashArray:'6,4'}
      }).addTo(map);
      setTimeout(() => map.removeLayer(ghost), 6000);
      map.fitBounds(L.geoJSON(merged).getBounds(), {padding:[40,40]});
      alert(`Imported. Selected ${n} BGs into set ${activeSetKey}. Outline shown for 6 seconds.`);
    }
  } catch (err) { alert('Import failed: ' + err.message); }
  finally { e.target.value = ''; }
}

/* ============================================================== */
/* ===                  EXPORT (CSV / GeoJSON / Shapefile)     === */
/* ============================================================== */
function selectedFeatures() {
  if (freeArea) {
    // Intersect each BG with freeArea, attach fraction property
    const out = [];
    for (const f of bgData.features) {
      try {
        const inter = turf.intersect(turf.featureCollection([f, freeArea]));
        if (!inter) continue;
        const interArea = turf.area(inter) / 1e6;
        const bgArea = bgAreaCache.get(f.properties.GEOID) || (turf.area(f)/1e6);
        const frac = bgArea > 0 ? interArea / bgArea : 0;
        if (frac > FREE_AREA_MIN_FRAC) {
          const ff = JSON.parse(JSON.stringify(f));
          // Area-weight the count columns so per-BG rows sum to the
          // free-area totals shown in the right-hand stats panel.
          // Rates (pct_*, med_*, density, transit_need) are left untouched.
          for (const c of COUNT_COLS) {
            if (ff.properties[c] != null) ff.properties[c] = +(ff.properties[c] * frac).toFixed(4);
          }
          ff.properties._frac = +frac.toFixed(4);
          out.push(ff);
        }
      } catch (e) {}
    }
    return out;
  }
  const sel = activeSet();
  if (sel.size === 0) return [];        // BUG FIX: was returning all 685 BGs
  return bgData.features.filter(f => sel.has(f.properties.GEOID));
}

function exportCSV() {
  const feats = exportFeatures();   // honors Per-BG / Dissolved toggle
  if (!feats.length) { alert('Nothing to export — select BGs or draw a free area first.'); return; }
  const cols = Object.keys(feats[0].properties);
  const lines = [cols.join(',')];
  for (const f of feats) {
    const row = cols.map(c => {
      const v = f.properties[c];
      if (v == null) return '';
      const s = String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g,'""') + '"' : s;
    });
    lines.push(row.join(','));
  }
  downloadBlob(lines.join('\n'), 'text/csv', `shelby_sel_${tag()}.csv`);
}

function exportGeoJSON() {
  const feats = exportFeatures();
  if (!feats.length) { alert('Nothing to export — select BGs or draw a free area first.'); return; }
  const fc = {type:'FeatureCollection', features:feats};
  downloadBlob(JSON.stringify(fc, null, 2), 'application/geo+json', `shelby_sel_${tag()}.geojson`);
}

async function exportShapefile() {
  if (typeof shpwrite === 'undefined') { alert('Shapefile library not loaded.'); return; }
  const feats = exportFeatures();
  if (!feats.length) { alert('Nothing to export'); return; }
  const fc = {type:'FeatureCollection', features:feats};
  const name = 'shelby_sel_' + tag();
  const options = {
    folder: name,
    outputType: 'blob',
    types: { polygon: name, polyline: name + '_lines', point: name + '_pts' }
  };
  try {
    console.log('[export shp] zipping', feats.length, 'features…');
    let blob = shpwrite.zip(fc, options);
    // zip() may return a Promise or sync value depending on options/version
    if (blob && typeof blob.then === 'function') blob = await blob;
    // If we got base64 string instead of Blob, convert
    if (typeof blob === 'string') {
      const bin = atob(blob);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      blob = new Blob([arr], {type:'application/zip'});
    }
    if (!(blob instanceof Blob)) {
      throw new Error('Unexpected zip return type: ' + (typeof blob));
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name + '.zip';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    console.log('[export shp] done');
  } catch (e) {
    console.error('[export shp] failed', e);
    alert('Shapefile export failed: ' + e.message);
  }
}

function exportFeatures() {
  const mode = document.querySelector('input[name=exportMode]:checked').value;
  const feats = selectedFeatures();
  if (!feats.length) return [];
  if (mode === 'per_bg') return feats;

  // Dissolved
  const weights = new Map();
  for (const f of feats) weights.set(f.properties.GEOID, f.properties._frac || 1);
  const agg = aggregate(weights);

  let geom;
  if (freeArea) {
    // For free-area, the dissolved geometry IS the user-drawn polygon
    geom = freeArea.geometry;
  } else {
    let dissolved = feats[0];
    for (let i = 1; i < feats.length; i++) dissolved = safeUnion(dissolved, feats[i]);
    geom = dissolved.geometry;
  }
  return [{type:'Feature', geometry: geom, properties: agg}];
}

// turf 7 union API takes a FeatureCollection of 2+ polygons.
function safeUnion(a, b) {
  try {
    const fc = turf.featureCollection([a, b]);
    const u = turf.union(fc);
    return u || a;
  } catch (e) { return a; }
}

function downloadBlob(content, mime, filename) {
  const blob = new Blob([content], {type: mime + ';charset=utf-8'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(a.href);
}
function tag() {
  if (freeArea) return 'freearea_' + ymd();
  return `${activeSetKey}_${activeSet().size}bgs_${ymd()}`;
}
function ymd() { return new Date().toISOString().slice(0,10); }

/* ============================================================== */
/* ===                  AGGREGATION + STATS                    === */
/* ============================================================== */
function computeBaseline() {
  const w = new Map();
  bgData.features.forEach(f => w.set(f.properties.GEOID, 1));
  countyBaseline = aggregate(w);
}

function aggregate(weights) {
  // weights: Map<GEOID, fraction>  (1.0 for whole-BG selection)
  const sumCols = COUNT_COLS;
  const out = {n: weights.size};
  for (const c of sumCols) out[c] = 0;
  let inc_num = 0, inc_den = 0;
  let ageNum = 0, ageDen = 0;
  for (const [geoid, frac] of weights.entries()) {
    const feat = bgGeomCache.get(geoid);
    if (!feat) continue;
    const p = feat.properties;
    for (const c of sumCols) out[c] += (+p[c] || 0) * frac;
    if (p.med_inc != null && p.hh) {
      inc_num += p.med_inc * p.hh * frac;
      inc_den += p.hh * frac;
    }
    if (p.med_age != null && p.pop) {
      ageNum += p.med_age * p.pop * frac;
      ageDen += p.pop * frac;
    }
  }
  out.med_inc_w = inc_den > 0 ? inc_num / inc_den : null;
  out.med_age_w = ageDen > 0 ? ageNum / ageDen : null;
  out.pct_pov      = out.hh      ? out.pov_hh    / out.hh      * 100 : 0;
  out.pct_minority = out.pop     ? out.minority  / out.pop     * 100 : 0;
  out.pct_seniors  = out.pop     ? out.seniors   / out.pop     * 100 : 0;
  out.pct_children = out.pop     ? out.children  / out.pop     * 100 : 0;
  out.pct_disabled = out.pop     ? out.disabled  / out.pop     * 100 : 0;
  out.pct_0veh     = out.hh      ? out.hh_0veh   / out.hh      * 100 : 0;
  out.pct_transit  = out.workers ? out.transit_cmt / out.workers * 100 : 0;
  out.pct_lep      = out.hh      ? out.lep_hh    / out.hh      * 100 : 0;
  return out;
}

function aggregateFreeArea() {
  if (!freeArea) return null;
  const w = new Map();
  for (const f of bgData.features) {
    try {
      const inter = turf.intersect(turf.featureCollection([f, freeArea]));
      if (!inter) continue;
      const interArea = turf.area(inter) / 1e6;
      const bgArea = bgAreaCache.get(f.properties.GEOID) || (turf.area(f)/1e6);
      const frac = bgArea > 0 ? interArea / bgArea : 0;
      if (frac > FREE_AREA_MIN_FRAC) w.set(f.properties.GEOID, frac);
    } catch (e) {}
  }
  const agg = aggregate(w);
  agg.n_partial = w.size;
  agg.free_area_km2 = turf.area(freeArea) / 1e6;
  return agg;
}

function updateStats() {
  updateSelCount();
  populateSetTabs();
  const body = document.getElementById('statsBody');
  if (freeArea) {
    const agg = aggregateFreeArea();
    body.innerHTML = renderStats(agg, false, true);
    return;
  }
  const sel = activeSet();
  if (sel.size === 0) {
    body.innerHTML = renderStats(countyBaseline, true, false);
    return;
  }
  const w = new Map();
  for (const g of sel) w.set(g, 1);
  body.innerHTML = renderStats(aggregate(w), false, false);
}

function updateSelCount() {
  const el = document.getElementById('selCount');
  if (freeArea) {
    el.textContent = `Free area · ${(turf.area(freeArea)/1e6).toFixed(2)} sq km`;
    el.classList.add('active');
    return;
  }
  const n = activeSet().size;
  if (n === 0) {
    el.textContent = `Set ${activeSetKey} — no BGs selected`;
    el.classList.remove('active');
  } else {
    el.textContent = `Set ${activeSetKey} — ${n} BG${n>1?'s':''} selected`;
    el.classList.add('active');
  }
}

function renderStats(agg, isBaseline, isFreeArea) {
  if (!agg) return '<p class="empty">Loading…</p>';
  const fmt  = v => v == null ? '—' : Math.round(v).toLocaleString();
  const fmt1 = v => v == null ? '—' : v.toFixed(1);
  const fmtP = v => v == null ? '—' : v.toFixed(1) + '%';
  const $    = v => v == null ? '—' : '$' + Math.round(v).toLocaleString();
  let head;
  if (isBaseline) {
    head = `<p class="empty">Shelby County baseline. Use tools to filter.</p>`;
  } else if (isFreeArea) {
    head = `<p><b>Free area</b> · ${fmt1(agg.free_area_km2)} sq km · ${agg.n_partial} BGs intersected · <b>${fmt(agg.pop)}</b> est. residents (area-weighted)</p>`;
  } else {
    head = `<p><b>${agg.n}</b> block groups · <b>${fmt1(agg.area_km2)}</b> sq km · <b>${fmt(agg.pop)}</b> residents</p>`;
  }
  const cmp = (val, base, max) => {
    if (isBaseline) return '';
    const w  = Math.max(0, Math.min(100, val/max*100));
    const bw = Math.max(0, Math.min(100, base/max*100));
    return `<div class="compare-bar"><div class="fill" style="width:${w}%"></div>
            <div class="base-mark" style="left:${bw}%" title="County avg: ${fmtP(base)}"></div></div>`;
  };
  return head + `
    <div class="stat-block">
      <h3>Population</h3>
      <div class="stat-row"><span>Total</span><span class="v">${fmt(agg.pop)}</span></div>
      <div class="stat-row"><span>Children (&lt;18)</span><span class="v">${fmt(agg.children)} <span class="pct">${fmtP(agg.pct_children)}</span></span></div>
      ${cmp(agg.pct_children, countyBaseline.pct_children, 40)}
      <div class="stat-row"><span>Seniors (65+)</span><span class="v">${fmt(agg.seniors)} <span class="pct">${fmtP(agg.pct_seniors)}</span></span></div>
      ${cmp(agg.pct_seniors, countyBaseline.pct_seniors, 30)}
      <div class="stat-row"><span>Minority</span><span class="v">${fmt(agg.minority)} <span class="pct">${fmtP(agg.pct_minority)}</span></span></div>
      ${cmp(agg.pct_minority, countyBaseline.pct_minority, 100)}
      <div class="stat-row"><span>With disability</span><span class="v">${fmt(agg.disabled)} <span class="pct">${fmtP(agg.pct_disabled)}</span></span></div>
      ${cmp(agg.pct_disabled, countyBaseline.pct_disabled, 25)}
      <div class="stat-row"><span>Median age (wt.)</span><span class="v">${fmt1(agg.med_age_w)}</span></div>
    </div>
    <div class="stat-block">
      <h3>Households &amp; Income</h3>
      <div class="stat-row"><span>Households</span><span class="v">${fmt(agg.hh)}</span></div>
      <div class="stat-row"><span>Housing units</span><span class="v">${fmt(agg.hu)}</span></div>
      <div class="stat-row"><span>Median HH income (wt.)</span><span class="v">${$(agg.med_inc_w)}</span></div>
      <div class="stat-row"><span>HHs below poverty</span><span class="v">${fmt(agg.pov_hh)} <span class="pct">${fmtP(agg.pct_pov)}</span></span></div>
      ${cmp(agg.pct_pov, countyBaseline.pct_pov, 50)}
      <div class="stat-row"><span>Limited-Eng. HHs</span><span class="v">${fmt(agg.lep_hh)} <span class="pct">${fmtP(agg.pct_lep)}</span></span></div>
      ${cmp(agg.pct_lep, countyBaseline.pct_lep, 25)}
    </div>
    <div class="stat-block">
      <h3>Vehicles &amp; Transit</h3>
      <div class="stat-row"><span>Zero-vehicle HHs</span><span class="v">${fmt(agg.hh_0veh)} <span class="pct">${fmtP(agg.pct_0veh)}</span></span></div>
      ${cmp(agg.pct_0veh, countyBaseline.pct_0veh, 40)}
      <div class="stat-row"><span>Workers</span><span class="v">${fmt(agg.workers)}</span></div>
      <div class="stat-row"><span>Transit commuters</span><span class="v">${fmt(agg.transit_cmt)} <span class="pct">${fmtP(agg.pct_transit)}</span></span></div>
      ${cmp(agg.pct_transit, countyBaseline.pct_transit, 10)}
      <div class="stat-row"><span>Transit-dependent</span><span class="v">${fmt(agg.trans_dep)}</span></div>
    </div>
    <div class="stat-block">
      <h3>Commute mode</h3>
      <div class="stat-row"><span>Drove alone</span><span class="v">${fmt(agg.drove)}</span></div>
      <div class="stat-row"><span>Walked</span><span class="v">${fmt(agg.walk)}</span></div>
      <div class="stat-row"><span>Worked from home</span><span class="v">${fmt(agg.wfh)}</span></div>
    </div>
  `;
}

/* ============================================================== */
/* ===                  URL STATE (throttled, comprehensive)   === */
/* ============================================================== */
let _urlTimer = null;
function updateUrl() {
  // Throttle: coalesce rapid writes during paint
  if (_urlTimer) clearTimeout(_urlTimer);
  _urlTimer = setTimeout(_writeUrl, 250);
}

function _writeUrl() {
  const st = {
    layer: showLayer ? LAYERS.indexOf(currentLayer) : -1,
    base:  document.getElementById('basemapSelect').value,
    rt:    !!routesLayer,
    sp:    !!stopsLayer,
    sets:  Object.fromEntries(Object.entries(selectionSets)
              .map(([k,s]) => [k, Array.from(s)])),
    active: activeSetKey,
    free:   freeArea ? freeArea.geometry : null,
    filt:   filters.length ? filters : null,
  };
  const json = JSON.stringify(st);
  // Skip if URL would exceed reasonable browser limit (8KB)
  if (json.length > 7800) {
    console.warn('[url-state] state too large (', json.length, 'bytes) — skipping URL update');
    return;
  }
  history.replaceState(null, '', '#' + encodeURIComponent(json));
}

function parseUrlState() {
  if (!location.hash || location.hash.length < 2) return;
  try {
    const st = JSON.parse(decodeURIComponent(location.hash.slice(1)));
    if (st.layer != null && st.layer >= 0 && st.layer < LAYERS.length) {
      currentLayer = LAYERS[st.layer]; showLayer = true;
    } else if (st.layer === -1) {
      showLayer = false;
    }
    if (st.base) { document.getElementById('basemapSelect').value = st.base;
      document.getElementById('basemapSelect').dispatchEvent(new Event('change')); }
    if (st.rt) { document.getElementById('showRoutesChk').checked = true; showRoutes(true); }
    if (st.sp) { document.getElementById('showStopsChk').checked = true; showStops(true); }
    if (st.sets) {
      selectionSets = {};
      for (const [k, arr] of Object.entries(st.sets)) selectionSets[k] = new Set(arr);
      if (!Object.keys(selectionSets).length) selectionSets = {A: new Set()};
    }
    if (st.active && selectionSets[st.active]) activeSetKey = st.active;
    if (st.free) {
      setFreeArea({type:'Feature', geometry: st.free, properties:{}});
    }
    if (st.filt && Array.isArray(st.filt)) {
      filters = st.filt;
      renderFilterRows();
    }
    populateLayerList(); populateSetTabs(); restyleAll(); updateStats();
    console.log('[url-state] restored');
  } catch (e) { console.warn('URL state parse failed', e); }
}
