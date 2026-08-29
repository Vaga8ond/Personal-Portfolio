// One-off helper: convert raw photos from photo/<DIR>/ into canonical web
// fulls in public/photos/ (<slug>-<NN>-f-<hash>.webp), the format the
// manifest pipeline (`pnpm photos`) consumes. Fulls are the source of truth
// after this point — originals are never re-read.
//
// Usage: node scripts/raw-to-full.mjs ANHUI:anhui ZHEJIANG:zhejiang ...
//   DIR:SLUG  — photo/<DIR> (jpg/jpeg/png) → public/photos/<slug>-NN-f-*.webp
//
// Spec matches the existing web set: ≤2560px long edge, webp q82,
// EXIF orientation baked in (.rotate()), content-hash filename.

import sharp from "sharp"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const SRC = path.join(ROOT, "photo")
const OUT = path.join(ROOT, "public", "photos")

const jobs = process.argv.slice(2)
if (!jobs.length) {
  console.error("usage: node scripts/raw-to-full.mjs DIR:SLUG [DIR:SLUG ...]")
  process.exit(1)
}

for (const job of jobs) {
  const [dir, slug] = job.split(":")
  const files = fs
    .readdirSync(path.join(SRC, dir))
    .filter((f) => /\.(jpe?g|png)$/i.test(f))
    .sort()
  if (!files.length) throw new Error(`no raw images in photo/${dir}/`)

  let n = 0
  for (const f of files) {
    n++
    const buf = await sharp(path.join(SRC, dir, f))
      .rotate()
      .resize({ width: 2560, height: 2560, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 })
      .toBuffer()
    const hash = createHash("sha256").update(buf).digest("hex").slice(0, 8)
    const name = `${slug}-${String(n).padStart(2, "0")}-f-${hash}.webp`
    fs.writeFileSync(path.join(OUT, name), buf)
    console.log(`  ${name}  ${(buf.length / 1024).toFixed(0)}KB  ← photo/${dir}/${f}`)
  }
  console.log(`${dir} → ${slug}: ${n} fulls`)
}
