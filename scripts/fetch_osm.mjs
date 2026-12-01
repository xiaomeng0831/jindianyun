#!/usr/bin/env node
/**
 * 从 OpenStreetMap Overpass API 重新抓取北洋园校区底图原始数据，写入 osm_raw.json。
 * 之后运行 `node scripts/build_basemap.js` 生成 data/basemap.json。
 *
 * - 范围：北洋园校区边界 (way 476603051) 外扩约 100–200 m 的矩形。
 * - 内容：建筑/道路/绿地/水体/运动场等 way、全部 multipolygon relation（out geom 自带几何），
 *   以及带 name 的 node（园区名 place=neighbourhood、校门等，用于地名注记）。
 * - 坐标系：OSM 原生 WGS84，与 data/stations.json 一致，无需转换。
 * - 公共 Overpass 服务器经常满载（502/504），脚本按指数退避重试，并依次尝试多个镜像。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'osm_raw.json');
const BBOX = '38.9875,117.2905,39.0060,117.3210'; // south,west,north,east

export const QUERY = `[out:json][timeout:120];
(
  way(${BBOX})[~"^(building|highway|leisure|natural|landuse|amenity|water|waterway|man_made|construction|place)$"~"."];
  relation(${BBOX})[type=multipolygon];
  node(${BBOX})[name];
);
out geom;`;

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

async function tryFetch(url) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'jinDianYun-basemap/1.1 (https://github.com/xiaomeng0831/jindianyun)',
    },
    body: 'data=' + encodeURIComponent(QUERY),
    signal: AbortSignal.timeout(150_000),
  });
  const text = await res.text();
  if (!res.ok || !text.trimStart().startsWith('{')) throw new Error(`${url} -> HTTP ${res.status}`);
  return JSON.parse(text);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let data = null;
  let wait = 10_000;
  for (let round = 0; round < 4 && !data; round++) {
    for (const url of ENDPOINTS) {
      try { data = await tryFetch(url); break; } catch (e) { console.error('  ', e.message); }
    }
    if (!data) { console.error(`全部失败，${wait / 1000}s 后重试…`); await new Promise((r) => setTimeout(r, wait)); wait *= 2; }
  }
  if (!data) { console.error('Overpass 抓取失败'); process.exit(1); }
  fs.writeFileSync(OUT, JSON.stringify(data));
  const count = data.elements.reduce((m, e) => (m[e.type] = (m[e.type] || 0) + 1, m), {});
  console.log(JSON.stringify({ file: OUT, osmBase: data.osm3s?.timestamp_osm_base, count }));
}
