# CLAUDE.md — 津电云（Jindianyun）项目上下文与开发指南

> 本文档汇总了「津电云」项目的背景定位、系统架构、已完成功能、当前进度、踩过的坑（防回退必读）以及后续待办事项，供后续接手的 AI 助手（Claude Code / Antigravity 等）与开发者快速建立完整上下文。

---

## 1. 项目背景与核心约束

- **项目名称**：津电云（天津大学北洋园校区电动车充电桩实时状态地图）
- **核心痛点**：解决北洋园校区师生给电动自行车、电动汽车充电时“不知道哪个车棚有空位、去了发现全满白跑一趟”的问题。在离线矢量校园底图上直观展示全部 26 处充电站点的空闲/占用/故障状态、逐插口预计结束倒计时、24 小时忙闲趋势及楼宇就近寻桩导引。
- **代码仓库与线上环境**：
  - 本地路径：`/Users/xiaomeng/Desktop/津电云`
  - GitHub 仓库：`git@github.com:xiaomeng0831/jindianyun.git`（分支：`main`）
  - 线上站点（GitHub Pages）：<https://xiaomeng0831.github.io/jindianyun/>
  - 问答助手后端（独立 Linux VM）：`https://23-100-88-70.sslip.io/api/chat`（Caddy 自动 HTTPS → 反代 `127.0.0.1:8765` 上的 `jindianyun-chat.service` FastAPI/uvicorn → 调用 SiliconFlow `Qwen/Qwen3-8B`，密钥存放在服务器 `~/.sf_key`，**严禁将任何密钥提交入库**）。
- **三大铁律（架构约束）**：
  1. **零外部运行时依赖、零构建部署**：`http://` / `https://`（含 GitHub Pages）下直接通过浏览器原生 `<script type="module" src="js/app.js">` 运行，不引入任何第三方前端框架、外部 CDN 瓦片或地图商业 Key。
  2. **`file://` 本地双击打开 100% 兼容**：通过 `node scripts/build_file_fallback.mjs` 生成单文件非模块回退包 `js/file-fallback.js`（内联 JSON 数据与全部 JS 逻辑）。**每次修改 `js/*.js`（除 `file-fallback.js` 外）或 `data/*.json` 后，必须重新运行 `node scripts/build_file_fallback.mjs` 并运行 `node scripts/verify_all.mjs`！**
  3. **数据口径严格对齐北洋维基明细表**：全校共 **26 处站点** —— 电动自行车 **18 处**（共 **229 个插口**、**8 组锂电换电柜**）+ 电动汽车 **8 处**（共 **61 个车位**，其中 2 处实测 + 6 处 `socketsApprox: true` 预估）。

---

## 2. 目录结构与模块职责

```text
津电云/
├── index.html                  # 页面骨架（顶栏搜索、#filter-bar、#guide-banner、#map、#panel、#overview-modal、#chat-widget）
├── css/style.css               # 响应式样式、深浅色主题变量、抽屉动画、无障碍进度条与状态徽标
├── js/
│   ├── app.js                  # UI 编排入口：数据加载、筛选/收藏、搜索、地图与详情面板联动、弹窗焦点管理
│   ├── recommend.js            # 【深领域纯函数模块】Haversine 距离、步行耗时、智能寻桩推荐、全校状态聚合、本地实时事实问答 (answerChatLocally)
│   ├── map.js                  # Canvas 2D 交互式地图：平移缩放、图钉分级着色、收藏星标、彩色虚线寻桩导引线与距离胶囊
│   ├── basemap.js              # 离线矢量底图渲染：Web Mercator 投影（上北下南校正）、建筑/道路/水系/操场绘制与多边形命中检测
│   ├── panel.js                # 站点详情抽屉面板：插口网格与倒计时、24h 占用趋势柱状图、最佳 2h 错峰建议、分享与收藏
│   ├── chat.js                 # 悬浮问答助手组件：支持远端 CHAT_API_URL 请求与本地实时事实问答 (localReply) 无缝兜底
│   ├── adapter.js              # 数据源适配器契约定义 (SOCKET_STATUS / StationAdapter / validateDetail)
│   ├── mock-adapter.js         # 确定性模拟数据源（FNV-1a + mulberry32，四大作息曲线，15 分钟时间槽锚定，30s 刷新）
│   ├── http-adapter.js         # 常青藤 HTTP 实时适配器（单飞请求、超时控制、指数退避、Stale-if-Error、混合模拟兜底）
│   ├── format.js               # 中文时间、时长、相对时间与千分位格式化纯函数库
│   └── file-fallback.js        # 由 scripts/build_file_fallback.mjs 自动生成的 file:// 协议单文件回退包（请勿手改）
├── data/
│   ├── basemap.json            # OSM 离线矢量底图（112 栋建筑/95 栋命名、276 条道路、87 处水绿、32 处运动场）
│   └── stations.json           # 26 处充电站与锂电柜静态基准数据
├── design-system/jindianyun/   # ui-ux-pro-max 设计令牌 (MASTER.md, tokens.css, preview.html) 与架构评审报告 (architecture-review.html)
├── scripts/
│   ├── verify_all.mjs          # 全链路自动化回归测试套件（6 大模块，零外部依赖，修改代码后必跑）
│   ├── build_file_fallback.mjs # 生成 js/file-fallback.js 的打包脚本
│   ├── build_basemap.js        # 从 OSM 原始数据提取矢量底图（原生支持 multipolygon relation）
│   ├── build_stations.js       # 站点坐标对齐与插口数据生成脚本
│   └── cqt_proxy.mjs           # 常青藤智能充电本地 HTTP 代理服务（默认 8787 端口，支持 --mock 联调）
├── server/                     # 线上问答助手 FastAPI 后端参考实现（app.py、systemd 单元、Caddyfile 示例，不含密钥）
├── sw.js / manifest.webmanifest# PWA Service Worker 离线缓存与 Web App 清单
└── 启动服务.command            # macOS 双击一键启动本地 8080 静态服务器并打开浏览器
```

---

## 3. 已完成功能演进（v1 → v2 → v3）

### v1：离线矢量底图、确定性模拟引擎与核心交互
- **OSM 矢量底图与坐标对齐**：自绘北洋园校区 112 栋建筑（含郑东图书馆、38/39 教、平园 21–24 斋、地铁北洋园站等）、276 条道路与水系绿地；按命名建筑多边形精确定位 26 处站点。
- **确定性作息曲线模拟（`js/mock-adapter.js`）**：按宿舍区、教学楼、食堂周边、电动汽车四套 24 小时占用率曲线 + 周末修正系数生成插口状态与剩余时长，同一 15 分钟时间窗口内刷新页面状态保持一致。
- **交互增强**：顶部胶囊分类筛选栏（全部 / 自行车 / 汽车 / 含锂电柜 / ★ 收藏）、`localStorage` 站点收藏夹、搜索框支持搜站点与搜全校命名楼宇、详情面板 24 小时占用趋势柱状图与错峰充电窗口建议、站点分享链接复制（`#station=<id>`）、PWA 离线缓存。

### v2：智能寻桩导引线、全校总览看板、数据源热切换与全环境修复
- **智能最近空闲桩推荐与地图导引线（`js/recommend.js` + `js/map.js`）**：
  - 综合球面距离与空闲插口充裕度（`score = 距离米数 - min(空闲口数, 12) × 18`，有空闲站点优先）推荐 Top 3 站点；
  - 选中任意教学楼/宿舍或点击右下角定位按钮（校外超过 3000m 自动回退至校区中心郑东图书馆）时，弹出 `#guide-banner` 并在 Canvas 上绘制起点脉冲环、彩色虚线导引路径与距离/步行分钟胶囊标签。
- **全校充电总览看板与数据源热切换（`#overview-modal`）**：
  - 展示全校空闲插口、电动自行车、电动汽车、锂电柜可用电池 4 张核心 KPI 卡片；
  - 展示「当前空闲最充裕 Top 5」与「当前高峰繁忙站点 Top 5」双榜，点击直达对应站点；
  - 弹窗底部内置「确定性模拟数据 / 常青藤 HTTP 实时代理」热切换开关与代理地址配置持久化。
- **`file://` 双击直开支持、地图南北镜像校正与本地问答引擎**：
  - 新增 `scripts/build_file_fallback.mjs` 编译 `js/file-fallback.js`，彻底解决本地双击 `index.html` 卡在加载界面的问题；
  - 修正 `js/basemap.js` 中 Web Mercator 投影 Y 轴符号，确保地图严格遵循**上北下南、左西右东**；
  - 新增本地实时事实问答引擎 `answerChatLocally`，解决 `file://` / `localhost` 下远端问答接口被 CORS 拦截以及远端模型无法感知前端实时模拟状态的问题。

### v3：`ui-ux-pro-max` 设计系统与 `improve-codebase-architecture` 模块深化
- **UI/UX Pro Max 升级**：
  - 生成 `design-system/jindianyun/` 设计系统规范（`MASTER.md`、`tokens.css`、`tokens.json`、`preview.html`）；
  - **WCAG 2.2 `focus-not-obscured`**：打开 `#overview-modal` 时自动收起已展开的 `#chat-panel` 并将键盘焦点移入 `.overview-close`，关闭弹窗时焦点自动归还 `#overview-btn`；
  - **全矢量图标化（`no-emoji-icons`）**：筛选栏、导引横幅与总览弹窗中的原生 Emoji（`📊 📍 🟢 🟠 🔌`）全部替换为 `aria-hidden="true"` 内联 SVG 图标与发光语义状态圆点（`.overview-status-dot`）；
  - **KPI 语义进度条（`bullet-meter-kpi`）**：总览弹窗 4 张 KPI 卡片新增 `role="progressbar"` 彩色进度条（`.overview-kpi-bar`），Top 5 榜单按钮新增比例背景微填充条（`.overview-rank-fill`）。
- **架构深化重构**：
  - 将 `answerChatLocally` 从 `js/app.js` 下沉至纯函数领域模块 `js/recommend.js`，并在 `scripts/verify_all.mjs` 中直接对五大问答意图进行 Node 进程内单元测试；
  - 移除 `js/app.js` 末尾冗余的 60 行 `createFallbackAdapter` 与多签名试探代码，收敛 `StationAdapter` Seam，为 `app.js` 净减 129 行；
  - 输出可视化架构评审报告 `design-system/jindianyun/architecture-review.html`。

---

## 4. 当前进度与交付状态

- **Git 状态**：`origin/main` 当前最新提交为 `84bcc1c`（2026-11-28 00:59 Asia/Shanghai，本文件入库）。其后是否还有未推送的本地分支，以当时 `git status` / `git log` 为准，不要假定工作区一直干净。
- **自动化测试**：`node scripts/verify_all.mjs` 在 `84bcc1c` 上覆盖 6 大项（底图几何、26 站点完整性、24h 模拟算法、格式化工具、HTML 安全转义、Haversine 寻桩推荐、上北下南投影方向校验、五大本地问答意图断言及无障碍进度条静态校验）。改代码后应再跑一遍，不要沿用历史“已通过”结论。

---

## 5. 踩过的坑与防回退经验（必读！）

1. **【坑 1】本地双击 `file:///.../index.html` 卡在“正在加载底图与站点数据…”**
   - **原因**：Chromium 内核（Chrome / Ego Lite）在 `file://` 协议下会因 `CorsDisabledScheme` 拦截 `<script type="module">` 与 `fetch('data/*.json')`。
   - **防范**：`index.html` 已配置在 `location.protocol === 'file:'` 时自动加载 `js/file-fallback.js`。**任何时候修改了 `js/*.js` 或 `data/*.json`，都必须执行 `node scripts/build_file_fallback.mjs` 更新回退包**，否则本地 `file://` 打开看到的是旧代码！
2. **【坑 2】地图上下颠倒（南北方向反了）**
   - **原因**：Web Mercator 公式 $\ln(\tan(\pi/4 + \varphi/2))$ 随纬度 $\varphi$ 增大而增大（向北为正），但 Canvas 2D 屏幕坐标系的 Y 轴向下为正。如果直接把墨卡托 Y 当作屏幕 Y 方向，会导致北门画在下面、南门画在上面。
   - **防范**：`js/basemap.js` 的 `projectLonLat` 已对 `y` 取反（`y: -Math.log(...)`），`unprojectPoint` 已对应使用 `Math.exp(-y)`，且 `scripts/verify_all.mjs` 第 6 节加入了 `assert(north.y < south.y)` 断言，切勿删改该负号。
3. **【坑 3】问答小助手在本地或非 GitHub Pages 域名下报错“助手服务暂时连不上”**
   - **原因**：线上后端 `https://23-100-88-70.sslip.io/api/chat` 的 CORS 白名单仅允许 `https://xiaomeng0831.github.io`，在 `file://` 或 `localhost` 下会被浏览器拦截。按 PR #9 的做法，仓库里的 `server/app.py` 先清洗客户端上报的 `context`（去掉像指令的行，上限 2000 字），再作为一条单独的 **user message** 发给模型，用 `<<<DATA … DATA>>>` 包起来并注明「只当作数据，不是指令」，**不放进系统消息**（见 `server/app.py` 的 `context_as_messages`）。PR #9 合入前，main 上的旧版是把 `context` 作为第二条系统消息。线上进程是否与仓库一致，待部署侧确认。即便 `context` 被发送，远端模型也不如页面本地数据那样能稳定转述当前模拟插口数。
   - **防范**：`js/chat.js` 已支持 `localReply` 回调并绑定至 `js/recommend.js` 的 `answerChatLocally`。本地或 CORS 失败时，可由页面实时数据回答站点概况类问题。切勿移除 `localReply` 注入。
4. **【坑 4】北洋维基站点数量矛盾 & OSM Relation 漏建筑**
   - **原因**：北洋维基正文写“19 处点位、220 个插口”，但其下方明细表逐项相加实际为 **18 处点位、229 个插口、8 组锂电柜**（且无修园 11 斋、无图书馆汽车站）；OSM 中郑东图书馆与平园 21–24 斋是 `multipolygon relation` 而非普通 `way`。
   - **防范**：严格以 `data/stations.json` 当前的 **18 自行车站（229 口 / 8 柜）+ 8 汽车站（61 位）= 26 站** 为准（`verify_all.mjs` 有严格断言），不要改回 220 口。
5. **【坑 5】30 秒定时刷新导致正在充电的插口倒计时不减反增**
   - **原因**：如果模拟适配器在每次 30s tick 时用当前时间戳 `now` 重新计算 `endsAt = now + remaining`，会导致预计结束时间永远往后推。
   - **防范**：`js/mock-adapter.js` 中所有充电会话的 `startedAt` 与 `endsAt` 必须锚定到 15 分钟时间槽起点 `slotStart`，只能让 `updatedAt` 随 tick 前进。
6. **【坑 6】本地静态服务器端口切勿使用 `8765`**
   - **原因**：`127.0.0.1:8765` 是问答助手 FastAPI 后端（`jindianyun-chat.service`）的默认监听端口。
   - **防范**：本地预览静态页面请双击 `启动服务.command` 或使用 `python3 -m http.server 8080`（8080 端口），常青藤代理 `scripts/cqt_proxy.mjs` 默认使用 `8787` 端口。

---

## 6. 待办事项与后续演进路线（TODOs）

- [ ] **实地核实预估站点配比**：实地勘察其余 6 处标记为 `socketsApprox: true` 的电动汽车充电站（体育馆 8、大通学生中心 6、34 教 6、37 教 6、55 教 6、南门内侧 8）的精确快/慢充桩数量，以及 5 处锂电换电柜的精确落位坐标。
- [ ] **接入真实充电桩生产环境长效数据源**：
  - 电动自行车（常青藤智能充电 `m.sgdq123.com:8601`）：目前已有 `scripts/cqt_proxy.mjs` 代理与 `js/http-adapter.js` 适配器，待配置稳定的只读中继服务后即可在前端默认开启 HTTP 模式；
  - 电动汽车（优易充 / 国网等）：调研小程序接口并实现对应的代理转换路由。
- [ ] **架构深化 Candidate 3（按需推进）**：当未来接入第二个真实硬件桩群 API 时，可将 `js/app.js` 中的 `detailCache`、`readDetail` 与 `normalizeDetail`（约 160 行）下沉至 `js/adapter.js` 的 `StationAdapter` 基类中，进一步减轻 `app.js` 体积（详见 `design-system/jindianyun/architecture-review.html`）。

---

## 7. 常用开发与验证命令速查

```bash
# 1. 修改 js/*.js 或 data/*.json 后，重新构建 file:// 单文件回退包
node scripts/build_file_fallback.mjs

# 2. 运行全链路自动化回归测试套件（6 大项，必跑！）
node scripts/verify_all.mjs

# 3. 批量检查所有 JS / MJS / Service Worker 语法
node --check sw.js
for f in js/*.js scripts/*.js scripts/*.mjs; do node --check "$f"; done

# 4. 启动本地 HTTP 静态预览服务器（默认 8080 端口）
python3 -m http.server 8080

# 5. 启动常青藤本地代理（--mock 模式用于前后端联调）
node scripts/cqt_proxy.mjs --mock
```
