import {
  useEffect,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react"
import type Lenis from "lenis"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { WALL_FLY } from "../gallery-flags"
import { mainHref } from "../components/NavBar"
import type { OdometerHandle } from "../components/Odometer"
import { nav, navReplace, type Mode, type Route } from "../router"
import type { Photo, Series, WallPhoto } from "../shared"
import type { GalleryHandle } from "../WebGLGallery"
import { warmFull } from "./preload"

interface Deps {
  view: "main" | "project"
  mode: Mode
  route: Route
  projectSeries: Series | null
  projectImages: Photo[]
  webglOk: boolean
  lenisRef: RefObject<Lenis | null>
  galleryRef: RefObject<GalleryHandle | null>
  projectRef: RefObject<HTMLDivElement | null>
  projectOdomRef: RefObject<OdometerHandle | null>
  projectIdxRef: RefObject<number>
  landingIdxRef: RefObject<number>
  landingFullRef: RefObject<Promise<void> | null>
  closingRef: RefObject<boolean>
  lastMainModeRef: RefObject<Mode>
  routePhotoRef: RefObject<number>
  setProjectIndex: Dispatch<SetStateAction<number>>
  setCanvasRetired: Dispatch<SetStateAction<boolean>>
  setHoveredWP: Dispatch<SetStateAction<WallPhoto | null>>
}

// ── Project flow: open/close glue + per-image fade/scale + scrubbed
// odometer + hash→scroll landing. Extracted from App verbatim (2026-09
// module split) — behavior-identical.
export function useProjectFlow({
  view,
  mode,
  route,
  projectSeries,
  projectImages,
  webglOk,
  lenisRef,
  galleryRef,
  projectRef,
  projectOdomRef,
  projectIdxRef,
  landingIdxRef,
  landingFullRef,
  closingRef,
  lastMainModeRef,
  routePhotoRef,
  setProjectIndex,
  setCanvasRetired,
  setHoveredWP,
}: Deps) {
  // ── Project: per-image fade/scale + scrubbed odometer ────────────────
  useEffect(() => {
    if (view !== "project" || !projectSeries) return
    const lenis = lenisRef.current
    const imgs = projectImages
    const slug = projectSeries.slug
    // deep link (#/p/:series/:n) → land on the routed photo, clamped.
    // force: the entry beat has lenis STOPPED until the hero gate (1.93s)
    // — without it lenis silently refuses the landing scroll and the view
    // opens at photo 1 (the "落到第一章" bug, lenis.mjs:755).
    const startIdx = Math.min(
      Math.max(0, routePhotoRef.current - 1),
      imgs.length - 1,
    )
    lenis?.scrollTo(startIdx * window.innerHeight, {
      immediate: true,
      force: true,
    })
    projectIdxRef.current = startIdx
    landingIdxRef.current = startIdx
    setProjectIndex(startIdx)
    projectOdomRef.current?.raw(startIdx + 1)

    const ctx = gsap.context(() => {
      gsap.utils.toArray<HTMLElement>(".project-img").forEach((img, i) => {
        // the LANDED photo is the RP hero: it appears at rest inside the
        // +1.93s visibility gate (heroIn prop → ProjectView) — the flight
        // there is chrome's, not the image's; every other photo keeps the
        // generic scroll-in
        if (i === startIdx) {
          gsap.set(img, { opacity: 1, scale: 1 })
          return
        }
        gsap.fromTo(img, { opacity: 0, scale: 1.08 }, {
          opacity: 1,
          scale: 1,
          duration: 0.9,
          ease: "power2.inOut",
          scrollTrigger: {
            trigger: img,
            start: "top 80%",
            // play/reverse on BOTH edges (user request 2026-09: 上滑也要有
            // 动画) — photos fade in entering from either direction and
            // fade out leaving either way; the single-direction default
            // left up-scroll entries statically revealed.
            toggleActions: "play reverse play reverse",
          },
        })
      })
      ScrollTrigger.create({
        trigger: projectRef.current,
        start: "top top",
        end: "bottom bottom",
        onUpdate: (self) => {
          const intIdx = Math.round(self.progress * (imgs.length - 1))
          if (intIdx !== projectIdxRef.current) {
            projectIdxRef.current = intIdx
            setProjectIndex(intIdx)
            // ±1 neighborhood prefetch (user request 2026-09) — scrolling
            // never lands on an undecoded photo
            ;[intIdx - 1, intIdx + 1].forEach((i) => {
              const p = projectImages[i]
              if (p) warmFull(p.full)
            })
            // RP scroll grammar: each crossing tweens the digits toward
            // the target (0.8s power2.out inside Odometer.to) — not a
            // per-frame raw write
            projectOdomRef.current?.to(intIdx + 1)
            // keep the address in sync without spamming history
            navReplace(`#/p/${slug}/${intIdx + 1}`)
          }
        },
      })
      const id = window.setTimeout(() => ScrollTrigger.refresh(), 350)
      return () => window.clearTimeout(id)
    }, projectRef)
    return () => ctx.revert()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, projectSeries, projectImages.length])

  // hash → scroll: tick clicks / back / forward land on the routed photo
  useEffect(() => {
    if (view !== "project" || !projectSeries || !projectImages.length) return
    const idx = Math.min(Math.max(0, route.photo - 1), projectImages.length - 1)
    if (idx !== projectIdxRef.current) {
      // duration scales with hop distance (user request 2026-09: fixed
      // 1.6s made multi-photo jumps a blur — perceived speed is
      // distance/time, so long hops buy time: ≈0.45s per photo + 0.5s
      // base, capped at 3s so a cross-gallery leap never drags).
      const dist = Math.abs(idx - projectIdxRef.current)
      projectIdxRef.current = idx
      setProjectIndex(idx)
      ;[idx - 1, idx + 1].forEach((i) => {
        const p = projectImages[i]
        if (p) warmFull(p.full)
      })
      lenisRef.current?.scrollTo(idx * window.innerHeight, {
        duration: Math.min(0.5 + dist * 0.45, 3),
        easing: (t) =>
          t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2,
      })
    }
  }, [route.photo, view, projectSeries, projectImages.length])

  function openProject(wp: WallPhoto) {
    setHoveredWP(null)
    // decode-warm the landing neighborhood (hero ±1): the hero's full is
    // decode-GATED for the heroIn swap (landingFullRef — no mid-swap pop,
    // user request 2026-09); neighbors just warm the cache so the entry
    // scroll never shows a gray decode placeholder
    landingFullRef.current = warmFull(wp.series.photos[wp.index].full)
    ;[wp.index - 1, wp.index + 1].forEach((i) => {
      const p = wp.series.photos[i]
      if (p) warmFull(p.full)
    })
    // RP decompiled grammar (lazy816 onClick): the route push and the
    // engine's selection are the SAME TICK — start the flight and flip
    // the route in one beat. The overlay's chrome beats (0.4/0.6s) run
    // while the plane flies; the 1.93s hero pop lands on the fully
    // grown plane (flight done ≈1.85s).
    if (WALL_FLY && webglOk && galleryRef.current)
      galleryRef.current.flyTo(wp)
    nav(`#/p/${wp.series.slug}/${wp.index + 1}`)
  }
  function closeProject() {
    // Connective glide (user request 2026-08-29): browsing away from the
    // landed photo, CLOSE first animates BACK to the landed section — the
    // photo the reverse references — then the duration-0 swap hands over
    // to the unfly reverse. RP glides to scroll 0 because its cover IS
    // the landing photo; ours targets landingIdx*vh (deep links land
    // anywhere). Already there → swap immediately.
    if (closingRef.current) return
    closingRef.current = true
    const target = landingIdxRef.current * window.innerHeight
    const swap = () => {
      setCanvasRetired(false)
      galleryRef.current?.unfly()
      nav(mainHref(route.cat, lastMainModeRef.current))
      closingRef.current = false
    }
    if (Math.abs(window.scrollY - target) < 2) {
      swap()
      return
    }
    lenisRef.current?.scrollTo(target, {
      duration: 1.13,
      easing: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
    })
    window.setTimeout(swap, 1150) // glide + ε — the hard-cut landing beat
  }

  return { openProject, closeProject }
}
