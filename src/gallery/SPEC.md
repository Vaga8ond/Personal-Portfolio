---
id: webgl-gallery
type: module-design
status: draft
title: WebGL photo wall
parent: frontend-app
references:
  - animation-grammar
---

## Responsibility

把 `WALL` 渲染成一面无尽滚动的 3D 照片墙。固定的平面池（`SLOT_COUNT = 4 × 23`，桌面最多 90 个
进格）承载**传送带语义**：滚出视口的平面用 `wrapCoordOf` 回卷，绑定"本圈下一张"；一圈无重复，
下一圈用 `WALL_SEED` 重洗。同时提供 list 条形态、分类 requeue、overview↔list 变形、点击穿墙、
hover 熔化。

## Boundary

- 这是仓库里**唯一允许 import `three`** 的目录（`engine/*`、`shaders.ts`）。`layout.ts`、
  `roster.ts` 刻意不碰 three，可在 node 下单测。
- 向上只暴露 `WebGLGallery`（React 壳，`lazy()` 的 chunk 边界在 App.tsx:20）的 `Props` 与
  `GalleryHandle`：`restoreFromInfo` / `setDecodedImages` / `fadeOutForInfo` / `introFlyIn` /
  `flushTextures` / `isBootReady` / `flyTo` / `unfly` / `cancelReset`。命令式、不带状态回传——
  状态经 `onHover` / `onSeq` / `onPick` 回调出去。
- 读 `shared.ts`（`WallPhoto`）、`gallery-flags.ts`（`WALL_SEED`、`INTRO_EXPLODE`、`WALL_FLY`、
  `bootFlags`）；不读 `router.ts`，不碰 React。

## Layout（`layout.ts`，纯函数）

`(vw, vh, seed, pool)` → 确定性拼贴格。常量：`GAP 24`、`SIDE_MARGIN 28`、`FOV 50`、
`HOVER_HOLD 2`（候选 hover 稳定 2 帧才切换）、`NUM_CYCLES 10`（滚动垫高，"无尽"的来源）。
`ncolsFor(vw)` 定列桶，`boundW` / `stripW` 是总览与 list 两种形态的尺寸规则。单测钉的是结构
不变量：格在 margin 内、每行同基线、确定性、池永不空也永不超。

## Roster（`roster.ts`，纯函数）

`classifyRoster` 按**照片 key**（thumb 路径）而非槽位分类：survivors / carriers / rePurposed /
nonSurvivors。中途连点时按目标分类，所以快速点击收敛到正确的墙。

## Shaders（`shaders.ts`）

所有动画通道一次性注入共享 `MeshBasicMaterial`（`patchMaterial`）：vertex 的幕布弯曲
（`uSpeed`）、横向涟漪（`uAnim`）；fragment 的 cover-fit UV + 位移液态 hover（`uHover`，
`makeDispTex` 生成 128² 噪声，无外部资产）。静止时全为 0 → 与普通材质逐字节一致。注入点按
three r185 chunk 源码核对过（R4）——**升级 three 必须重核**。

## React 壳的职责（`WebGLGallery.tsx`）

- 用 `EngineDeps` 把 ref 镜像（`activeRef` / `listModeRef` / `hiddenGlideRef` / `infoCanvasRef` /
  `flyingRef` / `hoveredKeyRef`）和回调注入 `createEngine`；React 侧只改 ref，引擎帧内读。
- 画布透明度所有权：INFO 编舞期间（`infoCanvas`）与隐藏滑行期间（`hiddenGlide`），通用的
  active 渐变让路。
- `dispose` **不调** `renderer.forceContextLoss()`：StrictMode 会在同一 canvas 上毫秒级重挂，
  强制丢上下文会让第二个 `WebGLRenderer` 构造崩溃、整树卸载。GL 资源释放延迟 2s，避开
  ProjectView 挂载帧。

## Known limitations

- 布局有结构单测，编舞没有视觉回归；改动靠真机 + 反编译源码对照。
