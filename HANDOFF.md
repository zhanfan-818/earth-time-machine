# HANDOFF | earth-timemachine 地球时光机

Updated: 2026-11-21T07:16:18+00:00 | Status: **done** | Owner: Qoder

## Goal
在不增删功能/贴图/地图数据的前提下完成千问 agent 与六轮 UX 升级并保持参赛合规

## Current truth
工作副本=C:/Users/RAHUYU/Documents/Qoder/2026-11-20/d458e3a6/earth-timemachine。第1-6轮已实现并验证。本轮：深时球体放大（桌面 zoom 1.35→~2.13、直径~365→~563px）＋自适应构图：侧栏收展/讲解卡开合/视口变化时球体平滑重新居中并填满自由画布（freeRect+deepFit 反解相机中心，offset 恒0；refit 等相机停稳+收敛终止）；首帧黑球问题修复（paleo 源 512px 瓦片+maxzoom2、初始化预热母图并分片预裁 z0-2、自有 ease 期间允许纹理提交），进入深时~1.5s 出图。9套件全绿零pageerror：t30=14、t29=30、agent41(复跑2次)、handler11、t20=17、t22=10、t23=8、t27=18、t28=20；notebook 18 pass。preview 4173 服务 dist index-DS8INwhR.js。**未部署：用户明确选择暂不部署**；本账号无Site、原参赛站属他账号。旧runbook见 .handoff/legacy-deployed-baseline.md。

## Last work unit
- 深时自适应构图：freeRect/deepFit/scheduleRefit（收敛链+err<8px终止），侧栏/卡片/resize 触发平滑重构图
- 球体放大：GLOBE_FILL 0.9 填满自由画布，桌面直径~563px（原~365）
- 首帧性能：paleo 512px瓦片+maxzoom2、preloadMaster 分片预裁 z0-2、deepEaseActive 放宽提交稳定条件；首帧~1.5s
- cameraEase padding 归零修复 intro padding 残值；app.deepCamera 调试钩子
- 新增 test30-deep-fit 14断言；agent-test 空闲搭话等待 2500→3300 覆盖轮询相位最坏2700ms
- rebuild index-DS8INwhR.js + 重启 preview 校验 hash；桌面/移动截图复核 r6-*.png

## Changed files
- `src/deeptime.js`: 自适应构图 freeRect/deepFit/scheduleRefit；cameraEase anchor/padding/deepEaseActive；deepCamera 钩子；paleo 源 tileSize512/maxzoom2；初始化预热首幅母图
- `src/paleo-tiles.js`: preloadMaster 母图解码后分片预裁 z0-2（warmed 去重、hidden 停链）
- `.verify/test30-deep-fit.mjs`: 第六轮14断言：放大/居中/收展重构图/resize/移动抽屉/重复收展稳定
- `.verify/agent-test.mjs`: 空闲搭话断言等待覆盖 1500ms 轮询相位最坏触发点（原2500ms有1/3概率漏测）

## Verification (actual observation only)
- `pass` `node .verify/test30-deep-fit.mjs`: 14/14 零pageerror
- `pass` `node .verify/test29-round5.mjs`: 30/30
- `pass` `node .verify/agent-test.mjs`: 41/41 连续两次；修复前失败为测试相位缺口非产品缺陷
- `pass` `for t in agent-handler-test test20-tools-drag test22-card-drag test23-compare-drag test27-card-edges test28-round4; do node .verify/$t.mjs; done`: 11/17/10/8/18/20 全过
- `pass` `node .verify/notebook.test.mjs`: 18 pass 0 fail
- `pass` `node node_modules/vite/bin/vite.js build .`: dist index-DS8INwhR.js；preview 重启后 curl 同 hash
- `pass` `node .verify/tmp-probe6.mjs（已删）`: 首帧 ready 于进入后~1.5s（修复前~4.4s）；512/maxzoom2 生效

## Durable constraints / invariants
- 冻结：不许增删功能/贴图/地图数据只改代码；页脚合规逐字保留；不画国界；AI内容标AI生成
- DASHSCOPE_API_KEY 值只经 Sites Settings/Deno.env.get；仅用户明确要求才部署
- 不手写 .地球时光机.qoder.site
- vite preview(sirv) 启动缓存 dist 清单：每次 rebuild 后必须重启 preview 并校验 served hash==dist hash
- 工作副本 C:/Users/RAHUYU/Documents/Qoder/2026-11-20/d458e3a6/earth-timemachine 为唯一施工地
- MapLibre v6 无 default export(import * as)；Vite8 manualChunks 必须函数；tile 用区域 wayback-usw2
- 无 GUI 环境（agent 软件）里的 git↔GitHub 走 `node scripts/gh-git.mjs <push|fetch|ls-remote|status|doctor>`：它注入 `http.sslBackend=schannel`（本机 git 默认 openssl 到 github.com 被 RST）并在 URL 里钉住账号（凭据管理器存了多账号，否则弹选择框永久挂起）；token 只运行时读取，不回显不落盘，且不产生任何 git config 变更

## Decisions in last work unit
- 构图不用 easeTo offset，改反解相机中心（offset 恒0） (reason: MapLibre v6 下 offset 像素语义随视口缩放（移动端实测×2.4），反解中心在所有视口语义一致)
- refit 等相机停稳再执行＋收敛终止条件 (reason: 打断进行中的 ease 会使球心地理坐标失准、k 标定发散（曾出现 zoom runaway）)
- paleo 源 512px 瓦片 + maxzoom 2 (reason: 首帧理想层少一级、单块裁切缩放比减半；深zoom清晰度不低于原256/z3)
- agent-test 空闲等待 3300ms (reason: 1500ms 轮询+1200ms 阈值最坏触发2700ms，原2500ms有1/3概率假失败)

## Risks / unknowns
- 未部署(用户暂缓)；本账号无Site、原参赛站属他账号，本会话无权更新原站
- k 标定为实测+不动点补偿，极端俯仰/球心偏出视口时构图或有残差（收敛链会复核）
- headless 无 backdrop-filter 合成(真浏览器正常)；agent-overlay 开气泡按设计隐卡片

## Next actions (priority order)
- 用户若要部署：先定目标(本账号新建需明确意图/回原账号工作区)，再以项目目录为工作区执行 legacy runbook
- 回归跑9套件(含test29/test30)；rebuild 后重启 preview
- 保持范围冻结与合规不变量

## Resume pointers (read selectively)
- `src/deeptime.js`
- `src/paleo-tiles.js`
- `.verify/test30-deep-fit.mjs`
- `src/compare.js`
- `.verify/harness.mjs`
- `.handoff/legacy-deployed-baseline.md`

Archive for last work unit: `.handoff/history/20261121T071618Z-session-74f8cb6b.md`. Do not read all historical notes by default.
