#!/usr/bin/env node
// Build a compact offline basemap extract for TJU Peiyang Park campus
// from the Overpass JSON dumps in the project root.
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const RAW = path.join(ROOT, 'osm_raw.json');
const BND = path.join(ROOT, 'campus_boundary.json');
const EXTRA = path.join(ROOT, 'data', 'extra_buildings.json');
const SUPPLEMENT = path.join(ROOT, 'data', 'map_supplement.json');
const OUT = path.join(ROOT, 'data', 'basemap.json');

const raw = JSON.parse(fs.readFileSync(RAW, 'utf8'));
const bnd = JSON.parse(fs.readFileSync(BND, 'utf8'));
const ways = raw.elements.filter(e => e.type === 'way');
const relations = raw.elements.filter(e => e.type === 'relation');
const boundaryWay = bnd.elements.find(e => e.id === 476603051);
if (!boundaryWay) throw new Error('boundary way 476603051 not found');

const r6 = v => Math.round(v * 1e6) / 1e6;

function toPts(geometry) {
  const out = [];
  for (const p of geometry) {
    const pt = [r6(p.lon), r6(p.lat)];
    const last = out[out.length - 1];
    if (last && last[0] === pt[0] && last[1] === pt[1]) continue;
    out.push(pt);
  }
  return out;
}

function samePt(a, b) { return a[0] === b[0] && a[1] === b[1]; }

function closeRing(pts) {
  if (pts.length < 3) return null;
  const ring = pts.slice();
  if (!samePt(ring[0], ring[ring.length - 1])) ring.push(ring[0].slice());
  if (ring.length < 4) return null;
  return ring;
}

// Approximate polygon area in m^2 (local equirectangular projection).
function areaM2(ring) {
  const lat0 = ring[0][1] * Math.PI / 180;
  const mx = 111320 * Math.cos(lat0), my = 110540;
  let s = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    s += (ring[i][0] * mx) * (ring[i + 1][1] * my) - (ring[i + 1][0] * mx) * (ring[i][1] * my);
  }
  return Math.abs(s / 2);
}

function poly(geometry, minArea) {
  const ring = closeRing(toPts(geometry));
  if (!ring) return null;
  if (areaM2(ring) < (minArea || 0.5)) return null;
  return ring;
}

function line(geometry) {
  const pts = toPts(geometry);
  if (pts.length < 2) return null;
  let distinct = 1;
  for (let i = 1; i < pts.length; i++) if (!samePt(pts[i], pts[i - 1])) distinct++;
  if (distinct < 2) return null;
  return pts;
}

function keyOf(geom) { return JSON.stringify(geom); }

function nameOf(tags) {
  return (tags['name:zh'] || tags.name || '').trim();
}

// ---- boundary + bbox ----
const boundaryPts = toPts(boundaryWay.geometry);
const boundaryRing = closeRing(boundaryPts);
if (!boundaryRing) throw new Error('bad boundary ring');
let minLon = 180, minLat = 90, maxLon = -180, maxLat = -90;
for (const p of boundaryRing) {
  minLon = Math.min(minLon, p[0]); maxLon = Math.max(maxLon, p[0]);
  minLat = Math.min(minLat, p[1]); maxLat = Math.max(maxLat, p[1]);
}
const bbox = [r6(minLon), r6(minLat), r6(maxLon), r6(maxLat)];

// ---- collect layers ----
const buildings = [];
const roads = [];
const areas = [];
const sports = [];

const seenB = new Set(), seenR = new Set(), seenA = new Set(), seenS = new Set();

for (const w of ways) {
  const t = w.tags || {};
  if (!w.geometry || w.geometry.length < 2) continue;

  if (t.building) {
    const p = poly(w.geometry);
    if (!p) continue;
    const k = keyOf(p);
    if (seenB.has(k)) continue;
    seenB.add(k);
    buildings.push({ name: nameOf(t), poly: p });
  }

  if (t.highway) {
    const l = line(w.geometry);
    if (!l) continue;
    const k = keyOf(l);
    if (seenR.has(k)) continue;
    seenR.add(k);
    roads.push({ class: t.highway, name: nameOf(t), line: l });
  }

  let kind = null;
  if (t.leisure === 'park') kind = 'park';
  else if (t.natural === 'water') kind = 'water';
  else if (t.landuse === 'grass') kind = 'grass';
  else if (t.landuse === 'forest') kind = 'forest';
  else if (t.natural === 'wood') kind = 'forest';
  else if (t.landuse === 'meadow') kind = 'grass';
  if (kind) {
    const p = poly(w.geometry);
    if (p) {
      const k = keyOf(p);
      if (!seenA.has(k)) { seenA.add(k); areas.push({ kind, poly: p }); }
    }
  }

  const isPitch = t.leisure === 'pitch';
  const isTrack = t.leisure === 'track' && t.sport;
  const isSportCentre = t.leisure === 'sports_centre';
  if (isPitch || isTrack || isSportCentre) {
    const p = poly(w.geometry);
    if (p) {
      const k = keyOf(p);
      if (!seenS.has(k)) { seenS.add(k); sports.push({ sport: (t.sport || '').trim(), poly: p }); }
    }
  }
}

const out = { bbox, boundary: [boundaryRing], buildings, roads, areas, sports, places: [] };

// ---- multipolygon relations ----
// Many named buildings (38/39 教, 平园 21–24 斋, 郑东图书馆 …) and some water
// bodies are OSM relations, not ways. With `out geom` each member carries its
// own geometry array; each outer ring becomes its own polygon (a building with
// two wings yields two same-named polygons, which the renderer de-dupes).
for (const rel of relations) {
  const t = rel.tags || {};
  if (t.type !== 'multipolygon') continue;
  const outers = (rel.members || []).filter(m => m.role === 'outer' && Array.isArray(m.geometry));
  for (const m of outers) {
    const p = poly(m.geometry);
    if (!p) continue;
    const k = keyOf(p);
    if (t.building) {
      if (seenB.has(k)) continue;
      seenB.add(k);
      buildings.push({ name: nameOf(t), poly: p });
      continue;
    }
    let kind = null;
    if (t.natural === 'water') kind = 'water';
    else if (t.leisure === 'park') kind = 'park';
    else if (t.landuse === 'grass') kind = 'grass';
    else if (t.landuse === 'forest' || t.natural === 'wood') kind = 'forest';
    if (kind && !seenA.has(k)) {
      seenA.add(k);
      areas.push({ kind, poly: p });
    }
  }
}

// Legacy hand-patch file (pre-relation support); kept for older extracts.
if (fs.existsSync(EXTRA)) {
  const extras = JSON.parse(fs.readFileSync(EXTRA, 'utf8'));
  for (const e of extras) {
    const ring = closeRing(toPts(e.poly.map(([lon, lat]) => ({ lon, lat }))));
    if (!ring || areaM2(ring) < 0.5) continue;
    const k = keyOf(ring);
    if (seenB.has(k)) continue;
    seenB.add(k);
    buildings.push({ name: (e.name || '').trim(), poly: ring });
  }
}

// ---- manual supplement (features OSM has not mapped yet, e.g. 三问园 2025) ----
// Every entry carries `source`; outlines traced from imagery are flagged approx.
const supplement = fs.existsSync(SUPPLEMENT) ? JSON.parse(fs.readFileSync(SUPPLEMENT, 'utf8')) : { places: [], buildings: [] };
const suppPolys = [];
for (const e of supplement.buildings || []) {
  const ring = closeRing(toPts(e.poly.map(([lon, lat]) => ({ lon, lat }))));
  if (!ring || areaM2(ring) < 0.5) continue;
  suppPolys.push(ring);
  const b = { name: (e.name || '').trim(), poly: ring, source: e.source || 'supplement' };
  if (e.approx) b.approx = true;
  buildings.push(b);
}

// Pre-construction OSM leftovers (farm tracks / meadow) that cross a newly
// built footprint are dropped so they don't run through the new buildings.
function pointInRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function segX(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}
function hitsSupplement(pts) {
  for (const ring of suppPolys) {
    if (pts.some((p) => pointInRing(p, ring))) return true;
    for (let i = 0; i < pts.length - 1; i++) {
      for (let k = 0; k < ring.length - 1; k++) if (segX(pts[i], pts[i + 1], ring[k], ring[k + 1])) return true;
    }
  }
  return false;
}
const MINOR = new Set(['track', 'path', 'footway', 'service']);
const droppedRoads = [], droppedAreas = [];
for (let i = roads.length - 1; i >= 0; i--) {
  const r = roads[i];
  if (!r.name && MINOR.has(r.class) && hitsSupplement(r.line)) { droppedRoads.push(r.class); roads.splice(i, 1); }
}
for (let i = areas.length - 1; i >= 0; i--) {
  const a = areas[i];
  if (a.kind === 'grass' && hitsSupplement(a.poly)) { droppedAreas.push(a.kind); areas.splice(i, 1); }
}

// ---- place labels (园区名 / 湖 / 广场 / 公园 / 校门 …) ----
const [bx0, by0, bx1, by1] = bbox;
const PAD = 0.0015;
const inCampus = (lon, lat) => lon >= bx0 - PAD && lon <= bx1 + PAD && lat >= by0 - PAD && lat <= by1 + PAD
;
function ringCentroid(ring) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x0, y0] = ring[i], [x1, y1] = ring[i + 1];
    const f = x0 * y1 - x1 * y0;
    a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1e-14) return ring[0];
  return [r6(cx / (3 * a)), r6(cy / (3 * a))];
}
const places = out.places;
const placeNames = new Set();
function addPlace(p) {
  if (!p.name || placeNames.has(p.name)) return;
  if (!inCampus(p.lon, p.lat)) return;
  placeNames.add(p.name);
  places.push(p);
}
// 1) supplement first (authoritative for features OSM lacks)
for (const p of supplement.places || []) {
  const e = { name: p.name, kind: p.kind || 'district', lon: r6(p.lon), lat: r6(p.lat), source: p.source || 'supplement' };
  if (p.approx) e.approx = true;
  addPlace(e);
}
// 2) OSM named nodes: place=neighbourhood (园区) and named gates
for (const n of raw.elements.filter((e) => e.type === 'node')) {
  const t = n.tags || {};
  const name = nameOf(t);
  let kind = null;
  if (t.place === 'neighbourhood' || t.place === 'quarter') kind = 'district';
  else if (t.barrier === 'gate' && /门$/.test(name)) kind = 'gate';
  if (kind) addPlace({ name: name.replace(/^天津大学北洋园校区/, ''), kind, lon: r6(n.lon), lat: r6(n.lat), source: `osm:node/${n.id}` });
}
// 3) OSM named areas (lakes, parks, squares, sports grounds, clinic …)
function areaKind(t) {
  if (t.natural === 'water') return 'water';
  if (t.leisure === 'park' || t.landuse === 'meadow') return 'park';
  if (t.place === 'square') return 'square';
  if (t.leisure === 'sports_centre') return 'sport';
  if (t.man_made === 'bridge') return 'bridge';
  if (t.landuse === 'residential') return 'area';
  if (t.amenity === 'hospital' || t.amenity === 'clinic' || t.amenity === 'fire_station') return 'poi';
  return null;
}
for (const e of raw.elements) {
  if (e.type === 'node') continue;
  const t = e.tags || {};
  if (t.building || t.highway) continue;
  const name = nameOf(t);
  const kind = name && areaKind(t);
  if (!kind) continue;
  let ring = null;
  if (e.type === 'way' && e.geometry) ring = closeRing(toPts(e.geometry));
  else if (e.type === 'relation') {
    const m = (e.members || []).filter((x) => x.role === 'outer' && x.geometry)
      .map((x) => closeRing(toPts(x.geometry))).filter(Boolean)
      .sort((a, b) => areaM2(b) - areaM2(a))[0];
    ring = m || null;
  }
  if (!ring) continue;
  const [lon, lat] = ringCentroid(ring);
  addPlace({ name, kind, lon, lat, source: `osm:${e.type}/${e.id}` });
}
// 4) 园区 labels derived from OSM dorm names ("格园1斋" → 格园) where OSM has no place node
const groups = new Map();
for (const b of buildings) {
  const m = /^(.{1,2}园)\d+斋$/.exec(b.name || '');
  if (!m || b.source) continue;
  const g = groups.get(m[1]) || { x: 0, y: 0, w: 0 };
  const c = ringCentroid(b.poly), w = areaM2(b.poly);
  g.x += c[0] * w; g.y += c[1] * w; g.w += w;
  groups.set(m[1], g);
}
for (const [name, g] of groups) {
  addPlace({ name, kind: 'district', lon: r6(g.x / g.w), lat: r6(g.y / g.w), source: 'derived:osm-building-names' });
}

out.meta = {
  osmBase: raw.osm3s && raw.osm3s.timestamp_osm_base,
  generated: new Date().toISOString().slice(0, 10),
  supplementUpdated: supplement.updated || null,
  license: 'Map data © OpenStreetMap contributors (ODbL); supplement: see data/map_supplement.json',
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out));

const st = fs.statSync(OUT);
console.log(JSON.stringify({
  file: OUT,
  bytes: st.size,
  bbox,
  boundaryPoints: boundaryRing.length,
  buildings: buildings.length,
  namedBuildings: buildings.filter(b => b.name).length,
  roads: roads.length,
  areas: areas.length,
  areaKinds: areas.reduce((m, a) => (m[a.kind] = (m[a.kind] || 0) + 1, m), {}),
  sports: sports.length,
  places: places.length,
  placesByKind: places.reduce((m, p) => (m[p.kind] = (m[p.kind] || 0) + 1, m), {}),
  supplementBuildings: suppPolys.length,
  droppedRoads, droppedAreas,
  osmBase: out.meta.osmBase,
  sportsByKind: sports.reduce((m, s) => (m[s.sport || '(none)'] = (m[s.sport || '(none)'] || 0) + 1, m), {})
}, null, 2));