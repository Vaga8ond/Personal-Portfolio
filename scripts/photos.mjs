// Photo manifest builder — public/photos/ web fulls are the source of
// truth for the photo SET + clarity standard (see scripts/SPEC.md);
// raw-to-full.mjs is a retired one-off importer and nothing re-reads
// photo/. This script derives thumbs + manifest and never re-encodes fulls.
//
// Usage: pnpm photos
//   - full:  <slug>-<NN>-f-<hash>.webp  = canonical photo (NEVER touched)
//   - thumb: 960px long edge, webp q78, derived from its full when missing
//   - thumb-only orphans (their full was deleted) are pruned — a full can
//     never be rebuilt from a 960px thumb without upscaling
//   - manifest w/h are read from the actual thumb files
//   - adding photos later: drop a webp into public/photos as
//     <slug>-<NN>-f-<8-hex-chars>.webp (≤2560px long edge) and run pnpm photos

import sharp from "sharp"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, "..")
const OUT = path.join(ROOT, "public", "photos")
const MANIFEST = path.join(ROOT, "src", "photo-manifest.ts")

// ── Series configuration ────────────────────────────────────────────────
// slug:     URL identity (#/p/<slug>/n) — stable forever
// category: filter axis (#/street …)
const SERIES = [
  { slug: "beijing",   name: "BEIJING",   category: "street",  year: 2025 },
  { slug: "shanghai",  name: "SHANGHAI",  category: "street",  year: 2026 },
  { slug: "sichuan",   name: "SICHUAN",   category: "scenery", year: 2026 },
  { slug: "yunnan",    name: "YUNNAN",    category: "scenery", year: 2026 },
  { slug: "david-tao", name: "DAVID TAO", category: "live",    year: 2026 },
  { slug: "anhui",     name: "ANHUI",     category: "scenery", year: 2026 },
  { slug: "stars",     name: "STARS",     category: "scenery", year: 2026 },
]

// reserved URL words that series/category slugs must never collide with
const RESERVED = new Set(["p", "list", "index", "info"])

const THUMB_EDGE = 960
const THUMB_QUALITY = 78

// ── helpers ─────────────────────────────────────────────────────────────
const fileHash = (buf) => createHash("sha256").update(buf).digest("hex").slice(0, 8)
const kb = (b) => `${(b / 1024).toFixed(0)}KB`

// ── scan the existing web set ───────────────────────────────────────────
const fulls = new Map() // "slug/NN" -> filename
const thumbs = new Map()
let avatarFile = null
for (const f of fs.readdirSync(OUT)) {
  const full = f.match(/^([a-z][a-z-]*)-(\d{2,})-f-([0-9a-f]{8})\.webp$/)
  if (full) fulls.set(`${full[1]}/${full[2]}`, f)
  const thumb = f.match(/^([a-z][a-z-]*)-(\d{2,})-t-([0-9a-f]{8})\.webp$/)
  if (thumb) thumbs.set(`${thumb[1]}/${thumb[2]}`, f)
  if (/^portrait-[0-9a-f]{8}\.webp$/.test(f)) avatarFile = f
}

// ── build series + derive missing thumbs ────────────────────────────────
const out = []

for (const s of SERIES) {
  if (RESERVED.has(s.slug) || RESERVED.has(s.category))
    throw new Error(`slug/category "${s.slug}" collides with a reserved word`)

  const idxs = [...fulls.keys()]
    .filter((k) => k.startsWith(s.slug + "/"))
    .map((k) => k.split("/")[1])
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
  if (!idxs.length) throw new Error(`no fulls found for ${s.slug} in public/photos/`)

  const photos = []
  for (const idx of idxs) {
    const fullFile = fulls.get(`${s.slug}/${idx}`)

    let thumbFile = thumbs.get(`${s.slug}/${idx}`)
    if (!thumbFile) {
      // derive from the existing web full — same 960/q78 wall standard,
      // sourced from the full's clarity (no originals, no upscaling)
      const t = await sharp(path.join(OUT, fullFile))
        .rotate()
        .resize({ width: THUMB_EDGE, withoutEnlargement: true })
        .webp({ quality: THUMB_QUALITY, effort: 4 })
        .toBuffer({ resolveWithObject: true })
      thumbFile = `${s.slug}-${idx}-t-${fileHash(t.data)}.webp`
      fs.writeFileSync(path.join(OUT, thumbFile), t.data)
      console.log(`  ${s.slug}/${idx}  thumb derived ${kb(t.data.length)} (from ${fullFile})`)
    }

    const meta = await sharp(path.join(OUT, thumbFile)).metadata()
    photos.push({
      thumb: `/photos/${thumbFile}`,
      full: `/photos/${fullFile}`,
      w: meta.width,
      h: meta.height,
    })
  }
  out.push({ ...s, photos })
}

// ── avatar (INFO page portrait) — kept as-is, dims read back ───────────
let avatarOut = null
if (avatarFile) {
  const meta = await sharp(path.join(OUT, avatarFile)).metadata()
  avatarOut = { src: `/photos/${avatarFile}`, w: meta.width, h: meta.height }
}

// ── prune orphans (thumb whose full is gone, stray junk) ───────────────
const keep = new Set(
  out
    .flatMap((s) => s.photos.flatMap((p) => [p.thumb, p.full]))
    .concat(avatarOut ? [avatarOut.src] : [])
    .map((p) => p.split("/").pop()),
)
for (const f of fs.readdirSync(OUT)) {
  if (/\.(webp|jpe?g|png)$/i.test(f) && !keep.has(f)) {
    fs.unlinkSync(path.join(OUT, f))
    console.log(`  pruned ${f} (no matching full)`)
  }
}

// ── manifest ────────────────────────────────────────────────────────────
const cats = [...new Set(out.map((s) => s.category))]
const header = `// AUTO-GENERATED by scripts/photos.mjs — do not edit by hand.
// Regenerate with: pnpm photos
// Series order = display order (footer words / hover panel numbering).

export interface Photo {
  thumb: string
  full: string
  w: number // thumb pixel size (aspect = w/h, true for the shot)
  h: number
}

export interface Series {
  slug: string
  name: string
  category: Category
  year: number
  photos: Photo[]
}

export type Category = ${cats.map((c) => `"${c}"`).join(" | ")}

export const CATEGORIES: { slug: Category; label: string }[] = [
${cats.map((c) => `  { slug: "${c}", label: "${c.toUpperCase()}" },`).join("\n")}
]

export const SERIES: Series[] = [
${out
  .map(
    (s) => `  { slug: "${s.slug}", name: "${s.name}", category: "${s.category}", year: ${s.year}, photos: [
${s.photos.map((p) => `    { thumb: "${p.thumb}", full: "${p.full}", w: ${p.w}, h: ${p.h} },`).join("\n")}
  ] },`,
  )
  .join("\n")}
]

export const AVATAR: { src: string; w: number; h: number }${avatarOut ? "" : " | null"} = ${avatarOut ? `{ src: "${avatarOut.src}", w: ${avatarOut.w}, h: ${avatarOut.h} }` : "null"}
`

fs.writeFileSync(MANIFEST, header)
console.log(`\nmanifest → src/photo-manifest.ts`)
console.log(`photo set: ${out.reduce((n, s) => n + s.photos.length, 0)} photos across ${out.length} series`)
