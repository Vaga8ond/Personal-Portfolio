---
id: frontend-app
type: module-design
status: draft
title: Frontend app shell
parent: portfolio-architecture
depends-on:
  - photo-pipeline
references:
  - animation-grammar
---

## Responsibility

React 壳：把 hash 翻译成视图状态，把三条流程（开场、进/出项目页、INFO）编排成 GSAP 时间线，
持有 chrome（NavBar / Cursor / HoverPanel / FilterWords / Odometer）、两个视图
（ProjectView / InfoOverlay）和降级用的 MasonryGrid。它是 `GalleryHandle` 的**唯一调用方**。
时序与曲线按 `animation-grammar`，本 spec 不复述。

## Boundary

- 允许依赖：react、gsap、lenis、`router.ts`、`shared.ts`、`gallery-flags.ts`、`app/preload.ts`，
  以及 `WebGLGallery` 的 `Props` / `GalleryHandle`。
- 禁止：直接 import `three`（画廊是唯一消费者）；读 manifest 以外的数据源；在壳里做平面变换
  （编舞归 `webgl-engine`）。

## Route → view

`Route { view: main|project, mode: overview|list, cat, info, series, photo }`，由 `parseHash` 按
`SERIES` / `CATEGORIES` 校验，未知一律回落到 all-overview。`nav()` 压历史，`navReplace()` 不压
（滚动刷 index 用）。`forceOverviewOnLoad` 让每次刷新都落到 `#/`——**深链只在会话内有效**，
这是 router.ts 注释里记录的用户决定（代价：分享出去的 `#/p/...` 链接在新标签页会变成总览）。

壳维护的视图状态（App.tsx:127 起）：route、theme、hoveredWP、canvasRetired，以及各流程的 ref
镜像（`routePhotoRef` 等）——CLOSE 滑行不能读 `route.photo`，那时它已经翻回去了。

## Flows（`app/`）

| 钩子 | 职责 | 关键决定 |
|---|---|---|
| `useIntroCurtain` | 里程表 + 幕布 + `[slug]` 入场拍 | `layoutEffect`：字符隐藏态与 000 位在首帧前落地。进度 = 每张墙缩略图的真实字节，且钳在 2s 可读等待之内；`LAP0` 与墙第一圈同一次洗牌 |
| `useProjectFlow` | odometer + hash→滚动落点 + ScrollTrigger 刷 index | 项目页首次滚动把画布翻成 `visibility:hidden`（RP 同款）；CLOSE 的落点读 `landingIdxRef`，不读 route |
| `useInfoTransition` | INFO 进（`fadeOutForInfo` → nav）出（层自淡 → `restoreFromInfo`） | 画布透明度由 INFO 编舞独占，通用 active 渐变让路 |

## Chrome & views

- `NavBar`：品牌、筛选词、时钟、INFO 入口；hover 乱序仅限 fine pointer。
- `HoverPanel`：跟随 hover 的照片信息卡，theme-aware 表面（dark 实心 + 重投影，light 去投影）。
- `Odometer`：两只里程表（预载、项目页计数）共用机构：`measure()` + ResizeObserver 锁格高、遮罩列。
- `ProjectView`：一张一屏；每屏 memo 化、`decoding="async"`，滚动只重渲染点/计数，不重渲染重 section。
- `InfoOverlay`：焦平面快门揭示——裁的是 fixed 层本身，不是 `Transition` 包装层（包装层
  height:0，在那里裁会白屏）。
- `Transition`：延迟卸载直到退场动画结束；generation counter 防竞态。
- `MasonryGrid`：无 WebGL / reduced-motion / 崩溃三种情况共用的**一份**定义。

## Known limitations

- 本模块只有 `router.test.ts` 有自动化测试；流程钩子、chrome、视图靠真机验证。
