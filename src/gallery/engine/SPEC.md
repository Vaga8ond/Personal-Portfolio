---
id: webgl-engine
type: submodule-design
status: draft
title: Wall engine
parent: webgl-gallery
references:
  - animation-grammar
---

## Responsibility

墙引擎：`createEngine(deps)` 装配五个子系统，返回 `EngineHandle`（`setPool` / `restoreFromInfo` /
`setDecodedImages` / `introFlyIn` / `flushTextures` / `isBootReady` / `flyTo` / `unfly` /
`cancelReset` / `setClearColor` / `dispose`）。2026-08-29 之前这是 WebGLGallery.tsx 里一条
~2000 行的 mount effect；拆分是机械搬运（见 git 历史 `7abf486`）。

## Subsystems（谁拥有什么）

| 子系统 | 拥有 | 成员 |
|---|---|---|
| `scene` | renderer、camera、固定平面池、几何、位移纹理、所有 park 助手——**纯装配，没有帧逻辑** | `setCam` `setSize` `nanXY` `planeKey` `parkOne` `parkStack` `parkReturnMount` |
| `textures` | 每个平面的**材质状态**：纹理缓存（LRU + 空闲 GPU 上传）、绑定/淡入、hover 熔化 | `ensureTex` `bindPlane` `prefetch` `drainUploads` `setHover` `snapMelt` `flushTextures` `isBootReady` `setDecodedImages` |
| `choreo` | 所有 GSAP 拥有的平面变换：落格、种子/公园、共享波形语法、requeue、overview↔list | `applyLayout` `seedPool` `seedRow` `requeue` `setPool` `startViewTransition` `killRequeue` `killTransition` `absorbPendingPool` |
| `flight` | 点击穿墙的 `flyTo` / `unfly`（yoyo 时间线，CLOSE 反转回巢） | `flyTo` `unfly` |
| `loop` | 输入（wheel / drag / click / hover raycast）+ rAF tick——**唯一每帧运行的代码** | `start` `stop` |

## Contracts

- `EngineDeps`：canvas、`isDark`、`isCoarse`、ref 镜像（active / listMode / hiddenGlide / infoCanvas /
  flying / hoveredKey / layout）和 `cbRef`（onHover / onSeq / onPick / onResetScroll）。
- `EngineState`（`createState(deps)`）：池、圈序号、`wallY` / `wallX`、各过渡标志、`listSlots`、
  `flying` 等；`killResetTween` 是复位补间的唯一杀点。
- `Clock { dur, delay, ease }`：波形语法共用的一只时钟配置，overview↔list 与 requeue 都挂在它上面。
- `ListSlot` / `WaveTarget`：list 波省略 y/z（条带中心线，公园预设 y=z=0）；overview 变形飞完整三元组。

## Rules

- 渲染：`setPixelRatio(min(dpr, 2))`；`antialias: false`——DPR 2 下对纹理照片无益，且移动端预算
  过不去（scene.ts:33-36）。
- 开场：`parkStack` 把全部照片停在屏幕正中 150px 栈，`introFlyIn` 在一只时钟上炸开落格。
  `isBootReady` 为真（首圈纹理全部绑定）前不得起飞——否则会有空四边形飞行（Safari 的 three 侧
  加载会落后于 `<img>` 预载）。
- `setDecodedImages`：首圈纹理直接用预载器已解码的 `<img>` 建，不走第二次网络。
- 退役：`active=false` 时墙停在公园位，不销毁；`restoreFromInfo` 传回顶部、重新公园、跑
  enter-only 变形。
