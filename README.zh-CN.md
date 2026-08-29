# SPIKE HU — 摄影作品集

[English](README.md) | [简体中文](README.zh-CN.md)

[![React](https://img.shields.io/badge/React_19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev)
[![Vite](https://img.shields.io/badge/Vite_8-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS_4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![Three.js](https://img.shields.io/badge/Three.js-000000?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org)
[![GSAP](https://img.shields.io/badge/GSAP_3-88CE02?style=for-the-badge&logo=greensock&logoColor=white)](https://gsap.com)

## 这是什么

一个无限滚动驱动的摄影作品集。画廊是一条沿柔和圆柱面弯曲的 Three.js 平面传送带——永远滚下去，每个绕回的平面绑定随机洗牌圈序列中的下一张照片；一圈 = 每张恰好一次，下一圈重新洗牌。Lenis 负责平滑滚动，GSAP 负责动效编排，所有动画时序均按参考站点的反编译结果 1:1 复刻。线上地址 **[portfolio.vagab0nd.site](https://portfolio.vagab0nd.site)**。

| 总览墙 | 列表 · 胶片条 |
| --- | --- |
| ![总览墙](docs/02-wall.png) | ![列表视图](docs/03-list.png) |
| **项目 · 系列页** | **悬停 · 系列卡片** |
| ![项目视图](docs/04-project.png) | ![悬停卡片](docs/06-hover.png) |
| **预加载 · 真实进度** | **INFO 覆盖层** |
| ![预加载器](docs/01-preloader.png) | ![INFO 覆盖层](docs/05-info.png) |

## 特性

- **传送带画廊** — 36 个平面按 4 列弧形排布，保持真实宽高比（不拉伸、不重叠）；滚出画面的平面重新入场时自动绑定圈序列的下一张照片。
- **RP 级还原动效** — intro 芯片 → 顺序堆叠弹出、总览/列表空间变形、筛选切换共用一把 1.4s 时钟（时序全部反编译自参考站，规格见 `docs/animation-spec.md`）。
- **真实进度预加载器** — 计数永远不会虚报：进度被钳制在墙自身将要绑定的首圈缩略图的真实字节上。
- **射线拾取交互** — 悬停浮出系列卡片；点击直链进入该系列的对应照片。
- **视图过渡** — WebGL 画廊在模式切换间常驻不卸载；每次过渡都踩参考站的节奏。
- **细节** — 翻页里程表、差值混合自定义光标、`startViewTransition` 内的 GPU 主题切换、胶片颗粒、实时时钟、WebGL 不可用时的 DOM 瀑布流兜底。

## 照片：一条命令

`public/photos/` 里的 web 图即事实源（2026-09：`photo/` 原图管线已退役——精选后的 web 全图同时定义照片集合与清晰度标准）。`pnpm photos` → 缺失的 thumb 从对应 full 派生 + 重新生成清单——墙、路由、项目页全部读清单，无需改动其他。

- **full** — `<slug>-<NN>-f-<hash>.webp`，长边 ≤2560px → 项目页（永不重编码）
- **thumb** — 长边 960px · q78，从对应 full 派生 → 画廊墙
- 加照片：往 `public/photos/` 放一张 `<slug>-<NN>-f-<8位十六进制>.webp` 的 full，然后 `pnpm photos`
- 孤儿 thumb（对应 full 已删）会被清理——960px thumb 无法不放大地还原 full

## 快速开始

```bash
pnpm install
pnpm dev      # http://localhost:8443（遵循 $PORT）
pnpm build    # 生产构建 → dist/
pnpm photos   # 派生缺失的 thumb + 重新生成清单
```

需要 Node ≥ 22.12 / pnpm（`.mise.toml`）。

## 结构

```
src/
  App.tsx           # 视图：预加载 / 主视图 / 项目页，过渡与页面框架
  WebGLGallery.tsx  # Three.js 传送带：弯曲、绕回重绑、射线拾取、波形
  gallery/
    layout.ts       # 纯布局数学（不依赖 three.js）——已测
    roster.ts       # 纯波形花名册分类——已测
    shaders.ts      # onBeforeCompile GLSL 注入（RP 着色器通道）
  gallery-flags.ts  # 模块级旗标（墙种子、开场开关）
  router.ts         # hash 路由（分类筛选、系列深链）
  shared.ts         # 由清单派生的墙模型
  photo-manifest.ts # 自动生成——请勿手改
  components/       # NavBar、Odometer、HoverPanel、FilterWords、Chars
  views/            # ProjectView、InfoOverlay
scripts/photos.mjs  # 照片管线（sharp）
docs/
  animation-spec.md # 动画规格与反编译语法记录
```

核心旋钮：`src/gallery/layout.ts`（`CURVE`、`PHOTO_SCALE`、`ROW_PITCH`、`GAP`、`SLOT_COUNT`）、`src/gallery-flags.ts`（`WALL_SEED`、`INTRO_EXPLODE`、`WALL_FLY`）、`src/WebGLGallery.tsx`（波形时钟 `RP_DUR`/`RP_EASE`、纹理缓存 `MAX_TEX`）。

## 部署

推送到 `main` → Vercel 构建 → 自定义域名。hash 路由零服务端配置——深链（`#/p/david-tao/9`）在导航与分享中可用；按设计，刷新页面总是回到 overview 主墙（见 `router.ts` 的 `forceOverviewOnLoad`）。

## 许可

所有摄影作品为摄影师本人创作 — © 2026 Spike Hu，保留所有权利。代码未附开源许可。
