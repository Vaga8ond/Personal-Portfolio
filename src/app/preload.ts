import gsap from "gsap"
import { WALL_SEED } from "../gallery-flags"
import { WALL, shuffled } from "../shared"
import { REDUCED_MOTION, fadeExit } from "../ui"

// WebGL + reduced-motion capability check (decides gallery vs DOM
// fallback) — module scope: one probe per page, no throwaway canvas
// per mount (StrictMode mounts twice).
export const WEBGL_OK = (() => {
  try {
    if (REDUCED_MOTION) return false
    const c = document.createElement("canvas")
    return !!(
      window.WebGLRenderingContext &&
      (c.getContext("webgl") || c.getContext("experimental-webgl"))
    )
  } catch {
    return false
  }
})()

// ── RP intro photo chip: the WALL'S HERO (lap-0 first photo) ──────────
// Same photo as the stack top the WebGL handoff reveals — the chip
// vanishes at the beat's end exactly where the hero plane already sits
// (150px, same spot): a seamless swap. (RP's chip is a separate portrait
// that visibly changes photo at handoff — ours swaps identities for free
// by being the SAME image; user-confirmed intent.)
// LAP0 is the module-level first lap of the wall — one shuffle shared by
// the hero chip and the preloader so both agree on photo order.
export const LAP0 = shuffled(WALL, WALL_SEED)
export const HERO_CHIP = LAP0[0].photo.thumb

// Full-photo warm cache (user request 2026-09: entry 抽一下 fix) — fetch +
// decode a full webp exactly once; repeat callers share the pending
// promise, and the DOM <img> later hits the HTTP/decode cache for free.
const fullWarms = new Map<string, Promise<void>>()
export const warmFull = (src: string): Promise<void> => {
  let p = fullWarms.get(src)
  if (!p) {
    p = new Promise<void>((resolve) => {
      const img = new Image()
      img.onload = () => img.decode().then(resolve, resolve)
      img.onerror = () => resolve
      img.src = src
    })
    fullWarms.set(src, p)
  }
  return p
}

// Intro choreography clock — single source for BOTH the text grammar and
// the counter envelope: sub lines rise from SUB_START, the last one lands
// at SUB_START + SUB_STEP + SUB_DUR = 1.25s; the counter roll-up is
// bridled to the same window (+0.2s breath) so neither outruns the other.
export const INTRO_SUB_START = 0.5
export const INTRO_SUB_STEP = 0.15
export const INTRO_SUB_DUR = 0.6
export const INTRO_ROLL_END =
  INTRO_SUB_START + INTRO_SUB_STEP + INTRO_SUB_DUR + 0.2

// DOM masonry fallback: cards stagger in shortly after the beat
export const masonryEnter = (el: HTMLElement) => {
  const cards = el.querySelectorAll(".masonry-card")
  gsap.killTweensOf([el, ...cards])
  gsap.set(el, { opacity: 1 })
  gsap.fromTo(cards, { opacity: 0, y: 20 }, {
    opacity: 1,
    y: 0,
    duration: 0.5,
    ease: "power2.inOut",
    stagger: 0.03,
    delay: 0.15,
  })
}
export const masonryExit = fadeExit(0.25)
