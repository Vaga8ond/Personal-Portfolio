---
id: photo-pipeline
type: module-design
status: draft
title: Photo pipeline
parent: portfolio-architecture
---

## Responsibility

把 `public/photos/` 里人工整理好的 web full 变成墙上能用的东西：派生缺失的缩略图、清孤儿、
生成 `src/photo-manifest.ts`。它是全站唯一的数据入口——墙、路由、项目页全部只读 manifest。

## Source of truth（2026-12-19 确认）

- **`public/photos/*-f-*.webp` 是照片集的唯一真相源**：哪些照片存在、清晰度标准、顺序（按 NN）
  都由它定义。
- `photo/` 原图目录只是归档（gitignored）。`raw-to-full.mjs` 是一次性导入器（≤2560px 长边、
  webp q82、烘 EXIF 方向、内容 hash 文件名），不在常规流程里；没有任何脚本再读原图。
- **删照片**：删掉它的 `-f-` 文件（`-t-` 会被自动清掉）→ `pnpm photos`。
  **加照片**：按命名放进一个 ≤2560px 的 webp → `pnpm photos`。NN 允许空号。

## Contract

- 命名：`<slug>-<NN>-f-<sha256[:8]>.webp`（full，不可变）、`<slug>-<NN>-t-<sha256[:8]>.webp`
  （thumb：960px 长边、q78、effort 4，从 full 派生，不放大）。`NN` 是排序键（`\d{2,}`），
  不要求连续。hash 是文件内容的 sha256 前 8 位 → 改内容即改名 → 不可变缓存。
- 注册表：`SERIES` 表（slug / name / category / year）是系列的唯一登记处；slug 是 URL 身份，
  **永远稳定**。slug 与 category 不得撞 `RESERVED = {p, list, index, info}`。系列顺序 = 展示顺序。
- 缩略图 w/h 从实际文件读回写进 manifest：`Photo { thumb, full, w, h }`、
  `Series { slug, name, category, year, photos }`；`CATEGORIES` 固定三条 street / scenery / live。
- 肖像：`portrait-<hash>.webp` → `AVATAR { src, w, h }`（INFO 页用）。
- 孤儿清理：目录下任何不在 manifest 引用集合里的 webp/jpg/png 都会被删——**full 没了，thumb 就删**
  （960px 无法还原 full）。

## Boundary

构建期 Node 脚本，运行时零依赖；CI 不重跑（manifest 入库）。`src/photo-manifest.ts` 头部写明
AUTO-GENERATED，不手改。
