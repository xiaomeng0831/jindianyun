# 底图数据来源与更新方法

`data/basemap.json` 是离线矢量底图，由两部分合成：

| 部分 | 文件 | 来源 | 时间 |
| --- | --- | --- | --- |
| OSM 原始数据 | `osm_raw.json` | OpenStreetMap Overpass API（`scripts/fetch_osm.mjs` 里的查询） | `osm3s.timestamp_osm_base` = 2026-12-01T04:58:16Z |
| 校园边界 | `campus_boundary.json` | OSM way 476603051（与 2026-12-01 数据逐点一致，未改） | 2026-11-09 |
| 人工补充 | `data/map_supplement.json` | OSM 尚未收录的新建要素，每条带 `source`；影像勾绘的标 `approx: true` | 2026-12-01 |

坐标系统一为 **WGS84**（OSM 原生），与 `data/stations.json` 一致，不做 GCJ-02 转换。

## 更新步骤

```bash
node scripts/fetch_osm.mjs          # 重新抓 OSM → osm_raw.json（公共 Overpass 常 502，脚本自动退避重试）
node scripts/build_basemap.js       # 合成 data/basemap.json（含 places 地名层、meta.osmBase）
node scripts/build_file_fallback.mjs  # 把新底图内联进 file:// 回退包
node scripts/verify_all.mjs && npm run test:e2e
```

## 地名注记层 `places`

`basemap.json.places[]`：`{ name, kind, lon, lat, source, approx? }`，按以下优先级生成（同名只取第一个）：

1. `data/map_supplement.json` 的 `places`（目前只有三问园）；
2. OSM `place=neighbourhood` 节点（修园、正园、诚园、齐园）和带名字的校门节点（南门、北门、东门）；
3. OSM 命名面要素的形心：湖（青年湖、敬业湖）、公园、广场、体育场、校医院、消防站、三问桥等；
4. 由 OSM 宿舍楼名推导的园区名（`格园1斋` → 格园；格园、知园、治园、平园），`source: derived:osm-building-names`。

渲染（`js/basemap.js` `_drawPlaceLabels`）：园区名（`kind: district`）在全校视图就显示（窄屏校园宽度 < 640px 时隐藏，以免压住图钉），其余地名放大后显示；地名也进入搜索框的「楼宇」结果。

## 三问园为什么之前没有

- 三问园是 **2025 年新建** 的本科生宿舍园区（北洋维基：位于北洋园北区、平园宿舍西侧，27–30 斋 + 附属用房）。
- 截至 2026-12-01，**OSM 里这块地仍是农田 / 草地**（way 918325314–918325323 等），没有任何三问园建筑或名称，所以 11-09 的底图、以及直接重抓的最新 OSM 都画不出来。
- 旧底图另外两个限制：只抓了 way/relation，没有抓 node，OSM 里已有的园区名节点（修园等）也没进底图；渲染端只画建筑名，不画园区/湖/广场等地名。

## 人工补充的处理原则

- 只补有可靠公开来源的：三问园的归属与相对位置来自北洋维基，轮廓按 Esri World Imagery 卫星影像（与 OSM 平园轮廓对齐核验）目视勾绘，标 `approx: true`。
- 不编楼号：4 栋宿舍都只叫「三问园宿舍」，哪栋是 27/28/29/30 斋待现场确认；中部低层建筑用途不确定，不命名。
- 被新建筑压住的旧 OSM 农田小路（track/service）和草地，在构建时自动剔除（`build_basemap.js` 的 `hitsSupplement`），不会穿过新楼。
- 等 OSM 收录三问园后，删掉 `map_supplement.json` 里的对应条目即可。

## 待确认

- 三问园 4 栋宿舍各自是几斋（27/28/29/30）。
- 三问园中部低层建筑、北侧白色低层建筑的用途（社区综合服务中心？施工用房？）。
- 三问园西侧蓝顶临时建筑（疑为施工工棚）是否已拆除，未画入底图。
- 三问园内部道路与出入口（OSM 无，影像只能看出轮廓，未画）。
- 31 教、留园留学生公寓、青园教工公寓、自行车管理中心等在 OSM 只有英文名，未擅自翻译。
