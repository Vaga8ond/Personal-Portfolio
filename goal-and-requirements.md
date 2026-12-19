---
id: portfolio-goal
type: goal-and-requirements
status: draft
title: Portfolio — goal and requirements
---

## Goal

Spike（@Vaga8ond）的摄影作品集。站只有一个东西：一面向下无尽滚动的 WebGL 照片墙。
它存在的理由是让照片以**真实宽高比、无裁切、无变形**铺满视口，并用 richardprescott.com（RP）
的动效语法呈现——开场弹出、传送带滚动、overview↔list 空间变形、点击穿墙进项目页。
RP 语法是产品定义的一部分，不是装饰；对它的复刻精度是衡量这个站"对不对"的第一标准。

## Audience

- **访客 / 潜在客户**——看片的人。只在乎照片清楚、滚动顺、三档视图之间不迷路。
- **站长（唯一开发者）**——改照片集、调动效。只在乎"改一处、全站一致"，以及每次改动可被真机验证。

## Capabilities

代码已经做到的：

- **传送带墙**：固定 92 个平面的池（`SLOT_COUNT = 4 × 23`，桌面最多 90 个进格）。照片按真实
  宽高比落进拼贴格；滚出视口的平面回卷并绑定"本圈下一张"，一圈无重复，下一圈用 `WALL_SEED`
  确定性重洗——同一设备每次刷新看到同一面墙。
- **三档视图 + INFO**：总览墙 → 系列封面条（list）→ 单系列项目页（100vh 一张、滚动刷 index、
  hash 同步），外加 INFO 覆盖层。全部走 hash 路由（`#/`、`#/list`、`#/:cat[/list]`、
  `#/p/:series[/:n]`，任一可加 `/info`），任何静态托管都能跑。
- **分类筛选**：street / scenery / live 三条轴。按照片 key（不是槽位）分类，中途连点也收敛到目标。
- **点击穿墙**：被选平面飞到项目页 hero 的精确盒（1.2s power4.inOut），其余侧飞；CLOSE 时
  时间线 yoyo 反转，墙自己复原。
- **开场**：真实字节进度驱动里程表；预载列表与墙的第一圈共用同一次洗牌，零双重请求；幕布
  揭开时墙已经活着。
- **降级**：无 WebGL 或 `prefers-reduced-motion` → DOM masonry；引擎崩溃 → ErrorBoundary 落到
  **同一份** masonry。触屏设备照常跑 WebGL 墙，只是没有 hover。
- **照片管线**：`pnpm photos` 从 web full 派生缩略图、生成 manifest、清孤儿；文件名含 8 位内容
  hash，可不可变缓存。
- **CI**：`tsc --noEmit` + `vitest` + `vite build` 三道门。

## Non-goals

- **不做后端 / CMS / 站内选片**。站是纯静态的（Vercel + hash 路由，不依赖 SPA 回退重写）；
  照片集只能通过改 `public/photos/` 的文件再跑 `pnpm photos` 来变更。
  （从静态托管 + 生成式 manifest 推断，待 review 确认）
- **不做可复用的画廊库 / 模板**。引擎只服务这一个站、这一套 RP 语法；不抽公共 API、不发包。
  （推断，待 review 确认）

## Principles

- **语法以反编译源码为准。** RP 的时序常量全部来自反编译文件（`.scratch/lazy816.js` 等），
  录屏与肉眼分析多次误判（RULES R4）。唯一记录处是 `docs/animation-spec.md`（`animation-grammar`）。
- **确定性。** 墙的布局与洗牌是 `(vw, vh, seed, pool)` 的纯函数，没有随机性。
- **full 永不重编码。** `public/photos/*-f-*` 是照片的不可变真相关于清晰度；只有缩略图可派生。
- **性能纪律写在它咬人的地方。** 每个非显然的权衡（DPR 上限 2、`antialias: false`、
  `lagSmoothing(1000, 16)`、Safari 合成层）在代码注释里都带出处；决策本体归 spec。
- **纯数学进测试，编舞进真机。** layout / roster / router 有单测；动效、着色器、引擎没有自动化
  测试，靠真机 + 肉眼，且结论必须能回溯到反编译源码。
- **照片集真相源 = `public/photos/` 的 web full**（2026-12-19 确认）。`photo/` 原图只是归档，
  没有任何脚本读它；删照片 = 删它的 `-f-` 文件再 `pnpm photos`。
