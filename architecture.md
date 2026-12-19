---
id: portfolio-architecture
type: architecture-design
status: draft
title: Portfolio — architecture
parent: portfolio-goal
references:
  - animation-grammar
---

## Topology

数据单向流动；three.js 只在一个可懒加载的 chunk 里出现。

```
photo/                 归档（gitignored）。没有任何脚本读它。
public/photos/         web full（真相源）──pnpm photos──▶ src/photo-manifest.ts（生成物，入库）
                                                                  │ 只被 shared.ts / router.ts 读取
                                   src/shared.ts（WALL）  src/router.ts（hash 语法，按 SERIES 校验）
                                            │                        │
        ┌───────────────────────────────────┴────────────────────────┴────────────────────┐
        │ React 壳  App.tsx + app/ + views/ + components/            （frontend-app）       │
        │        │ GalleryHandle（命令式）                                                     │
        │        ▼                                                                           │
        │ WebGL 画廊  src/gallery/  ── lazy chunk 边界在 App.tsx:20 ──▶  three + engine     │
        │ （webgl-gallery / webgl-engine）                                                     │
        └───────────────────────────────────────────────────────────────────────────────────┘
                                   │ WEBGL_OK=false · reduced-motion · 引擎崩溃
                                   ▼
                        app/MasonryGrid.tsx（一份定义，两个消费者）
```

## Modules

| id | 位置 | 职责一句话 |
|---|---|---|
| `photo-pipeline` | `scripts/SPEC.md` | 把 web full 变成缩略图 + manifest；拥有命名、hash、孤儿清理的契约 |
| `frontend-app` | `src/SPEC.md` | 路由状态机、chrome、视图、三条流程钩子、降级；是 `GalleryHandle` 的唯一调用方 |
| `webgl-gallery` | `src/gallery/SPEC.md` | 照片墙：平面池、拼贴格、波形语法、穿墙；three 的唯一消费者 |
| `webgl-engine` | `src/gallery/engine/SPEC.md` | 帧循环与所有 GSAP 平面变换编舞；scene / textures / choreo / flight / loop |
| `animation-grammar` | `docs/animation-spec.md`（已采纳） | RP 动效语法的逐条记录；时序常量的唯一出处，其它 spec 只引用不复述 |

## Dependency edges（代码实际显示的）

- `three` 只被 `src/gallery/engine/*` 与 `src/gallery/shaders.ts` import；`gallery/layout.ts`、
  `gallery/roster.ts`、`gallery-flags.ts` 完全不碰 three，所以能在 node 下单测。
- `App.tsx` 以 `lazy(() => import("./WebGLGallery"))` 引入画廊；`WebGLGallery.tsx` 静态引入
  engine——整条 three 链在 `WEBGL_OK` 为真时才会被下载。
- `src/photo-manifest.ts` 只被 `shared.ts` 与 `router.ts` 读取；其它模块一律通过 `shared.ts`
  的 `WALL` / `SERIES` / `seriesBySlug` 拿数据。
- `gallery/` 读 `shared.ts`、`gallery-flags.ts`，不读 `router.ts`，不碰 DOM（除 canvas 宿主与
  `setDecodedImages` 传入的 `<img>`）。路由到视图的映射是 React 壳的事。
- `scripts/` 是构建期工具，运行时零依赖；CI 不重跑它（manifest 入库）。

## Invariants（代码已经在执行）

1. **hash 是 t=0 起的唯一真相。** `forceOverviewOnLoad` 让每次刷新都落到 `#/`，开场只是盖在墙上的
   幕布；深链（`#/p/:series/:n`）按决定只在会话内有效。
2. **manifest 是生成物。** 不手改 `src/photo-manifest.ts`；改照片集只能改文件再 `pnpm photos`。
3. **`gallery-flags.ts` 永不 import three。** App 在模块作用域读 `WALL_SEED` / 开关，不能为此拉下
   ~500 kB 的 chunk。
4. **`Transition` 包装层永不被 transform。** 它的子元素是 `position: fixed`，一 transform 包含块就变；
   进出用 generation counter 防竞态，`exit()` 必须最终调用 `done()`。
5. **共享材质在静止时是单位变换。** 每个动画通道 rest 值为 0，渲染与普通材质逐字节一致；
   注入点按 three r185 的 chunk 源码核对过（R4）——**升级 three 必须重新核对 `project_vertex` /
   `map_fragment`**。
6. **确定性跨模块共享。** `WALL_SEED` 同时驱动预载第一圈（`LAP0`）和墙的第一圈；布局是
   `(vw, vh, seed, pool)` 的纯函数。
7. **需要反向的时间线做成 yoyo**（穿墙 `flyTo` / `unfly`），CLOSE 不另写一条反向动画。
8. **组件级常量在模块作用域。** `NavBar` 等依赖 `useClock` 每秒重渲染的组件，常量若在组件内创建
   会被反复重建（git 历史里的 remount bug）。
9. **三种降级走同一份 `MasonryGrid`**：无 WebGL / reduced-motion 直接渲染；引擎崩溃由
   `ErrorBoundary` 渲染——fallback 对本次会话保持，刷新给一次机会。
10. **Lenis 挂在 `gsap.ticker` 上**，`ScrollTrigger.update` 由 Lenis 的 scroll 事件驱动；
    `lagSmoothing(1000, 16)` 是 RP 的值。

## Deployment

Vercel 静态托管，无服务端；hash 路由免去 SPA 回退重写。资产文件名带内容 hash，可不可变缓存。

## Verification

- CI（`.github/workflows/ci.yml`）：`tsc --noEmit` → `vitest run` → `vite build`。
- 单测只钉纯函数的结构不变量（layout 格子在 margin 内、roster 确定性、router 语法）。
- 动效没有自动化测试：真机验证，且结论以反编译源码为准（见 `animation-grammar`）。

## Known drift（文档，不是代码）

- `README.md:25` 仍写 "36 planes on a 4-column curved layout"（实际 `SLOT_COUNT = 92`，桌面 cap 90）；
  Structure 块没列 `app/` 与 `gallery/engine/`。README 不是 spec，另行修正。
- 源码注释多处写 "2026-09 module split"，对应提交 `7abf486` 实际日期是 2026-08-29；注释里的日期
  不能当时间线用。
