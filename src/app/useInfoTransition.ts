import {
  useCallback,
  useLayoutEffect,
  type RefObject,
} from "react"
import type Lenis from "lenis"
import gsap from "gsap"
import { mainHref } from "../components/NavBar"
import type { OdometerHandle } from "../components/Odometer"
import { nav, type Mode, type Route } from "../router"
import { REDUCED_MOTION } from "../ui"
import type { GalleryHandle } from "../WebGLGallery"

interface Deps {
  infoOpen: boolean
  view: "main" | "project"
  mode: Mode
  route: Route
  webglOk: boolean
  wordsRef: RefObject<HTMLDivElement | null>
  navRef: RefObject<HTMLElement | null>
  footerRef: RefObject<HTMLElement | null>
  galleryRef: RefObject<GalleryHandle | null>
  wasInfoOpenRef: RefObject<boolean>
  lenisRef: RefObject<Lenis | null>
  footerOdomRef: RefObject<OdometerHandle | null>
}

// ── RP filter-words relocation + info transition (hard cut in ·
// fade-then-fly out). Extracted from App verbatim (2026-09 module
// split) — behavior-identical.
export function useInfoTransition({
  infoOpen,
  view,
  mode,
  route,
  webglOk,
  wordsRef,
  navRef,
  footerRef,
  galleryRef,
  wasInfoOpenRef,
  lenisRef,
  footerOdomRef,
}: Deps) {
  // ── RP filter-words relocation: list-only footer chrome ────────────
  // Overview is a pure wall (no words). They fade IN at the overview→list
  // transition midpoint (~0.7s in, matching the fly-in) and fade OUT the
  // instant list exits.
  useLayoutEffect(() => {
    const el = wordsRef.current
    if (!el) return
    gsap.killTweensOf(el)
    el.style.pointerEvents = mode === "list" ? "auto" : "none"
    if (mode === "list") {
      gsap.to(el, {
        opacity: 1,
        duration: 0.4,
        ease: "power2.inOut",
        delay: 0.7,
      })
      // per-word mask rise on the same clock start (the hover-card
      // reveal grammar); skip under reduced motion
      const inners = el.querySelectorAll("[data-fw]")
      if (!REDUCED_MOTION) {
        gsap.set(inners, { yPercent: 110 })
        gsap.to(inners, {
          yPercent: 0,
          duration: 0.5,
          ease: "power2.out",
          stagger: 0.045,
          delay: 0.7,
        })
      }
    } else {
      gsap.to(el, { opacity: 0, duration: 0.25, ease: "power2.inOut" })
    }
  }, [mode])

  // ── RP info transition (hard cut in · fade-then-fly out) ───────
  // Enter #/info: canvas (gallery, via its infoOpen prop), nav and footer
  // all go opacity:0 in the same instant — RP gsap.set(..., { opacity: 0,
  // duration: 0 }): a hard cut, not a fade. Layout effect → lands in the
  // route change's first paint. Exit: the [CLOSE] button first fades the
  // info layer itself (RP layout.js @29048: contact 1s power4.out, 0.5s
  // <800px — the route pops in the fade's onComplete), THEN this effect
  // runs restoreFromInfo: the wall re-enters from the return park
  // (+1.2vw → enter-only fly-in, RP home-remount) with canvas/nav/footer
  // popping the instant the flight begins.
  // ── RP info entry (layout.js @29048): canvas fades out 0.5s
  // power4.in BEFORE the route flips — replaces the old hard cut.
  // The info layer's own entrance runs after the flip; exit stays the
  // verified 1s power4.out close → restoreFromInfo path.
  const openInfo = useCallback(() => {
    if (infoOpen) return
    const base = mainHref(route.cat, mode)
    const go = () => nav(`${base}/info`)
    if (galleryRef.current) galleryRef.current.fadeOutForInfo().then(go)
    else go() // DOM fallback / gallery not mounted — flip immediately
  }, [infoOpen, route.cat, mode])

  const restoreChrome = useCallback(() => {
    const els = [navRef.current, footerRef.current].filter(
      (el): el is HTMLElement => !!el,
    )
    if (els.length) {
      gsap.killTweensOf(els)
      gsap.set(els, { opacity: 1, pointerEvents: "auto" })
    }
    // back-at-top state, same as onResetScroll (page is locked in
    // overview — instant, zero visual impact; odometer reads 01)
    lenisRef.current?.scrollTo(0, { immediate: true, force: true })
    footerOdomRef.current?.to(1)
  }, [])

  useLayoutEffect(() => {
    if (infoOpen) {
      const els = [navRef.current, footerRef.current].filter(
        (el): el is HTMLElement => !!el,
      )
      if (els.length) {
        gsap.killTweensOf(els)
        gsap.set(els, { opacity: 0, pointerEvents: "none" })
      }
    } else if (wasInfoOpenRef.current) {
      if (view === "main") {
        // re-enter the wall from the return park — BOTH modes now (the
        // info layer has already faded itself out on the click path; on
        // a hash-back close the layer's own exit fade runs concurrently)
        if (webglOk && galleryRef.current)
          galleryRef.current.restoreFromInfo(restoreChrome)
        else restoreChrome() // DOM fallback / missing ref — instant
      }
      // leaving to a project route: the main nav/footer unmounted with
      // the view — a fresh pair renders there, nothing to restore
    }
    wasInfoOpenRef.current = infoOpen
  }, [infoOpen])

  return { openInfo }
}
