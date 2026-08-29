import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  useCallback,
  lazy,
  Suspense,
  Component,
  type CSSProperties,
} from "react"
import Lenis from "lenis"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import { WALL_SEED, INTRO_EXPLODE, WALL_FLY, bootFlags } from "./gallery-flags"
import type { GalleryHandle } from "./WebGLGallery"

// The WebGL engine (three ≈ 500KB raw) rides in its OWN async chunk,
// fetched only when the device will actually mount it — DOM-fallback
// devices (mobile/reduced-motion) never download it. The intro beat's
// existing isBootReady poll (60ms retry, 4s cap) absorbs the chunk's
// parallel load; the curtain covers the gap.
const WebGLGallery = lazy(() => import("./WebGLGallery"))
import Cursor from "./Cursor"
import Transition from "./Transition"
import ErrorBoundary from "./ErrorBoundary"
import { useRoute, nav, navReplace, type Mode } from "./router"
import {
  WALL,
  wallForCat,
  seriesBySlug,
  shuffled,
  type WallPhoto,
  type CatFilter,
} from "./shared"
import {
  REDUCED_MOTION,
  fadeExit,
  MONO,
  DISPLAY,
  NOISE,
  FINE_POINTER,
  type View,
} from "./ui"
import { Chars } from "./components/Chars"
import {
  Odometer,
  IntroOdometer,
  type OdometerHandle,
  type IntroOdometerHandle,
} from "./components/Odometer"
import NavBar, { mainHref } from "./components/NavBar"
import HoverPanel from "./components/HoverPanel"
import FilterWords from "./components/FilterWords"
import InfoOverlay from "./views/InfoOverlay"
import ProjectView from "./views/ProjectView"

gsap.registerPlugin(ScrollTrigger)

// App shell after the module split: intro orchestration, main view
// (overview/list, gallery mount, footer, intro curtain), routing effects
// and view-transition wiring. Chrome components live in ./components,
// the INFO/project views in ./views, shared primitives in ./ui.

// WebGL + reduced-motion capability check (decides gallery vs DOM
// fallback) — module scope: one probe per page, no throwaway canvas
// per mount (StrictMode mounts twice).
const WEBGL_OK = (() => {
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
const LAP0 = shuffled(WALL, WALL_SEED)
const HERO_CHIP = LAP0[0].photo.thumb

// Full-photo warm cache (user request 2026-09: entry 抽一下 fix) — fetch +
// decode a full webp exactly once; repeat callers share the pending
// promise, and the DOM <img> later hits the HTTP/decode cache for free.
const fullWarms = new Map<string, Promise<void>>()
const warmFull = (src: string): Promise<void> => {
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
const INTRO_SUB_START = 0.5
const INTRO_SUB_STEP = 0.15
const INTRO_SUB_DUR = 0.6
const INTRO_ROLL_END =
  INTRO_SUB_START + INTRO_SUB_STEP + INTRO_SUB_DUR + 0.2

// DOM masonry fallback: cards stagger in shortly after the beat
const masonryEnter = (el: HTMLElement) => {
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
const masonryExit = fadeExit(0.25)

export default function App() {
  const route = useRoute()
  const [introDone, setIntroDone] = useState(false)
  const [hoveredWP, setHoveredWP] = useState<WallPhoto | null>(null)
  // Hover is a fine-pointer concept. On touch, dragging the wall fires
  // pointermove → raycast → this "hover" pops the 292px card over the
  // viewport mid-drag — pure obstruction; taps already open projects
  // and the mobile footer counter gives position feedback.
  const hoverWP = (w: WallPhoto | null) => {
    if (FINE_POINTER) setHoveredWP(w)
  }
  // panel content lingers after hover clears → no mount/unmount blink
  const [panelWP, setPanelWP] = useState<WallPhoto | null>(null)
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    (() => {
      try {
        return localStorage.getItem("theme") as "light" | "dark" || "light"
      } catch {
        return "light"
      }
    })(),
  )
  const [projectIndex, setProjectIndex] = useState(0)

  const lenisRef = useRef<Lenis | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const introRef = useRef<HTMLDivElement>(null)
  const introOdomRef = useRef<IntroOdometerHandle>(null)
  const mobileCounterRef = useRef<HTMLDivElement>(null)
  const chipRef = useRef<HTMLImageElement>(null)
  const projectRef = useRef<HTMLDivElement>(null)
  const footerOdomRef = useRef<OdometerHandle>(null)
  const projectOdomRef = useRef<OdometerHandle>(null)
  const projectIdxRef = useRef(0)
  // entry-time landing section (0-based) — the photo the RP reverse
  // flight references. route.photo canNOT be used for the close glide:
  // dot-nav clicks are real navigations and move it, which skipped the
  // glide-back and hard-cut the exit (user request 2026-09).
  const landingIdxRef = useRef(0)
  // decode promise of the photo the flight is landing on — heroIn's
  // visibility flip holds until it resolves (capped) so the canvas thumb
  // hands over to the DOM original in a single beat, no mid-swap pop
  const landingFullRef = useRef<Promise<void> | null>(null)
  // RP persistent-canvas seam (2026-08): the project overlay mounts OVER
  // the never-unmounted wall — pvHeroIn gates the 1.93s hero reveal +
  // lenis unlock, canvasRetired flips the canvas visibility:hidden on
  // the FIRST scroll (RP retires webglWrapper the same way)
  const [pvHeroIn, setPvHeroIn] = useState(false)
  const [canvasRetired, setCanvasRetired] = useState(false)
  const closingRef = useRef(false)
  const routePhotoRef = useRef(route.photo)
  const lastMainModeRef = useRef<Mode>("overview")
  const webglOk = WEBGL_OK

  // RP info transition: refs to the hard-cut chrome elements (nav, footer;
  // the canvas lives inside WebGLGallery and hides via its infoOpen prop)
  const navRef = useRef<HTMLElement | null>(null)
  const footerRef = useRef<HTMLElement | null>(null)
  const wordsRef = useRef<HTMLDivElement>(null)
  const galleryRef = useRef<GalleryHandle>(null)
  const wasInfoOpenRef = useRef(false)
  const infoLayerRef = useRef<HTMLDivElement | null>(null)

  // ── Route → view state ─────────────────────────────────────────────
  // The hash is the single source of truth from t=0 — the intro is a pure
  // overlay curtain; the view beneath it (wall included) lives from mount,
  // exactly like RP where the WebGL canvas renders behind the loader.
  const projectSeries =
    route.view === "project" ? seriesBySlug(route.series ?? "") : null
  const view: View =
    route.view === "project" && projectSeries ? "project" : "main"
  const mode: Mode = view === "project" ? "overview" : route.mode
  const infoOpen = view === "main" && route.info
  const pool = useMemo(() => wallForCat(route.cat), [route.cat])
  useEffect(() => {
    routePhotoRef.current = route.photo
  }, [route.photo])

  const isDark = theme === "dark"
  const bg = "var(--bg)"
  const fg = "var(--fg)"

  // intro sub-stack: one shared char style for the three small uppercase
  // lines (name / categories / tagline) above the big title
  const subChar: CSSProperties = {
    ...DISPLAY,
    fontSize: "clamp(11px, 1.1vw, 14px)",
    letterSpacing: "0.14em",
    lineHeight: 1.4,
    color: fg,
  }

  function toggleTheme() {
    const next: "light" | "dark" = isDark ? "light" : "dark"
    try {
      localStorage.setItem("theme", next)
    } catch {
      /* private mode — theme just won't persist */
    }
    const apply = () => {
      document.documentElement.dataset.theme = next
      setTheme(next)
    }
    if (document.startViewTransition) {
      document.startViewTransition(apply)
    } else {
      apply()
    }
  }

  const projectImages = projectSeries ? projectSeries.photos : []
  const currentProjectPhoto = projectImages[projectIndex]

  // ── Lenis + GSAP/ScrollTrigger wiring (once) ─────────────────────────
  useEffect(() => {
    const lenis = new Lenis()
    lenisRef.current = lenis
    lenis.on("scroll", ScrollTrigger.update)
    const tickerFn = (t: number) => lenis.raf(t * 1000)
    gsap.ticker.add(tickerFn)
    // RP (716.js): lagSmoothing(1000, 16) — frame spikes up to 1s are
    // absorbed (elapsed folds to 16ms), so the explode/morph timelines
    // glide through main-thread spikes instead of JUMPING. (0) passed
    // every spike straight into gsap time — the 爆开卡顿's primary cause.
    gsap.ticker.lagSmoothing(1000, 16)
    return () => {
      gsap.ticker.remove(tickerFn)
      lenis.destroy()
      lenisRef.current = null
    }
  }, [])

  useEffect(() => {
    const lenis = lenisRef.current
    if (!lenis) return
    // overview owns input (RP stack inside WebGLGallery): lock page scroll;
    // the list filmstrip is equally input-driven, and info is a DOM overlay
    // page — all three lock. Project scrolls — but RP locks it until the
    // hero reveal lands (lenis enabled in the same beat as the cover
    // becoming visible at +1.93s), so the pre-reveal overlay locks too.
    const lock =
      infoOpen || view === "main" || (view === "project" && !pvHeroIn)
    document.documentElement.style.overflow = lock ? "hidden" : ""
    if (lock) lenis.stop()
    else lenis.start()
  }, [infoOpen, view, pvHeroIn])

  // ── RP [slug] entry beat ────────────────────────────────────────────
  // +1.93s: the hero (cover) section flips visibility:visible and lenis
  // unlocks in the same beat (decompiled: set f visible delay 1.93,
  // onComplete → lenisEnabled(true)). Before that, the transparent
  // overlay shows the LIVING WALL with only chrome rising in (0.4/0.6s,
  // inside ProjectView). Leaving the project resets both gates; the
  // retired canvas comes back visible at the close swap (closeProject).
  useEffect(() => {
    if (view !== "project") {
      setPvHeroIn(false)
      setCanvasRetired(false)
      return
    }
    // +1.93s beat, decode-gated (user request 2026-09: entry 抽一下) —
    // if the landing full hasn't decoded by the beat, hold the flip
    // (max +2.5s) so canvas thumb → DOM original swaps in ONE beat;
    // the cap keeps slow networks revealing instead of holding forever.
    let revealed = false
    const t0 = performance.now()
    const reveal = () => {
      if (!revealed) {
        revealed = true
        setPvHeroIn(true)
      }
    }
    const timers = [
      window.setTimeout(reveal, 1930),
      window.setTimeout(reveal, 1930 + 2500),
    ]
    landingFullRef.current?.then(() => {
      if (revealed) return
      timers.push(
        window.setTimeout(reveal, Math.max(0, 1930 - (performance.now() - t0))),
      )
    })
    return () => {
      timers.forEach((id) => window.clearTimeout(id))
      revealed = true
    }
  }, [view])

  // first scroll inside the project retires the wall (RP scroll handler:
  // webglWrapper visibility hidden the moment it scrolls) — listen only
  // after the unlock, so the deep-link landing jump can never trip it
  useEffect(() => {
    if (view !== "project" || !pvHeroIn || canvasRetired) return
    const retire = () => setCanvasRetired(true)
    window.addEventListener("scroll", retire, { once: true, passive: true })
    return () => window.removeEventListener("scroll", retire)
  }, [view, pvHeroIn, canvasRetired])

  // Reset scroll + odometer whenever the (WebGL) overview is entered.
  // (Hash category changes reset the wall's own virtual position inside
  // WebGLGallery — instantly — and call onResetScroll synchronously; the
  // 1.4s glide tween is the info-exit path only.)
  useEffect(() => {
    if (view === "main" && mode === "overview") {
      lenisRef.current?.scrollTo(0, { immediate: true, force: true })
      footerOdomRef.current?.to(1)
    }
  }, [view, mode])

  // remember the last main mode so closing a project returns to it
  useEffect(() => {
    if (view === "main" && (mode === "overview" || mode === "list"))
      lastMainModeRef.current = mode
  }, [view, mode])

  // leaving the overview must drop any lingering hover
  useEffect(() => {
    if (view !== "main" || mode !== "overview") setHoveredWP(null)
  }, [view, mode])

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

  // ── Hover panel: stays mounted through its fade-out ─────────────────
  useEffect(() => {
    if (hoveredWP) {
      setPanelWP(hoveredWP)
      return
    }
    const t = window.setTimeout(() => setPanelWP(null), 320)
    return () => window.clearTimeout(t)
  }, [hoveredWP])

  // cascade state: first show vs in-card replay (B)
  const panelShownRef = useRef(false)

  useLayoutEffect(() => {
    const el = panelRef.current
    if (!el) return
    gsap.killTweensOf(el)
    if (!hoveredWP) {
      panelShownRef.current = false
      gsap.to(el, { opacity: 0, y: 10, duration: 0.18, ease: "power2.inOut" })
      return
    }
    // stale commit (hover already moved on, panelWP lags one commit
    // behind): the card stays put — the latch's commit re-runs this
    // with the new content and replays the cascade there
    if (panelWP !== hoveredWP) return
    const lines = el.querySelectorAll<HTMLElement>('[data-hp="line"]')
    const rows = el.querySelectorAll<HTMLElement>('[data-hp="row"]')
    const fins = el.querySelectorAll<HTMLElement>('[data-hp="fin"]')
    gsap.killTweensOf([...lines, ...rows, ...fins])
    if (REDUCED_MOTION) {
      gsap.set([lines, rows, fins], { clearProps: "all" })
      gsap.set(el, { opacity: 1, y: 0 })
      panelShownRef.current = true
      return
    }
    const firstShow = !panelShownRef.current
    panelShownRef.current = true
    // children hidden states (React already rendered the NEW text)
    gsap.set(lines, { yPercent: 110, rotate: 4 })
    gsap.set(rows, { y: 8, opacity: 0 })
    gsap.set(fins, { opacity: 0 })
    const tl = gsap.timeline()
    if (firstShow) {
      gsap.set(el, { y: 14 })
      tl.to(el, { opacity: 1, y: 0, duration: 0.3, ease: "power2.out" }, 0)
    } // replay (B): the card is already on screen — children only
    tl.to(
      lines,
      {
        yPercent: 0,
        rotate: 0,
        duration: 0.5,
        ease: "power2.out",
        stagger: 0.05,
      },
      0.05,
    )
    tl.to(
      rows,
      { y: 0, opacity: 1, duration: 0.3, ease: "power2.out", stagger: 0.03 },
      0.18,
    )
    tl.to(fins, { opacity: 1, duration: 0.25, ease: "power2.out" }, 0.42)
  }, [hoveredWP, panelWP])

  // ── Intro: RP-style loading curtain ──────────────────────────────
    // Real progress (every wall thumb — full-site warm-up, user request
    // 2026-08) drives a mechanical odometer. When every byte is in AND the
    // 2s legibility wait has elapsed: odometer holds the true 100 →
    // 0.45s curtain fade — off an ALREADY-LIVING wall (the gallery mounts
  // at t=0 behind the opaque layer; this preload list shares the browser
  // cache with its texture loads, zero double-fetching).
  // LAYOUT effect on purpose: the chars' hidden initial state and the
  // odometer's 000 position land before the first paint (zero flash), and
  // gsap fully owns the transforms (no inline % to fight with).
  useLayoutEffect(() => {
    if (introDone) return

    const reduced = REDUCED_MOTION
    const t0 = performance.now()
    // 2s floor (user request): the counter stays legible even when the
    // full-thumb fetch completes instantly (cached / dev). On a cold
    // network the 74-thumb progress itself stretches the wait instead.
    const MIN_WAIT = 2000

    // StrictMode double-run / unmount latch: image onloads keep firing
    // after cleanup — without this, an orphaned milestone() would re-arm
    // tweens+timers and fight the successor instance for the DOM.
    let dead = false

    let finishTimer = 0
    let syncTimer = 0
    let chipShown = false

    // Presented readout (user request 2026-08): wheels + mobile text show
    // min(truth, envelope) — strict tracking while loading is slower than
    // the text choreography, briddled by the envelope when the network
    // outruns it (see tick below). raw() is a synchronous DOM write; the
    // wheels' own 280ms CSS transition glides between ticker steps.
    const setV = (v: number) => {
      if (dead) return
      introOdomRef.current?.raw(v)
      if (mobileCounterRef.current)
        mobileCounterRef.current.textContent = `[${String(
          Math.round(Math.min(100, Math.max(0, v))),
        ).padStart(3, "0")}%]`
    }

    // curtain choreography (pre-paint: chars rise from below their line
    // mask — SplitText hand-rolled, GSAP core only)
    const ctx = gsap.context(() => {
      if (reduced) {
        gsap.set(".intro-logo", { opacity: 1 })
        return
      }
      gsap.fromTo(".intro-title .intro-char", { yPercent: 100, rotate: 7 }, {
        yPercent: 0,
        rotate: 0,
        duration: 0.8,
        ease: "power2.out",
        stagger: 0.04,
      })
      // sub-stack reveal (user mock 2026-08): the title's mask-rise
      // grammar on the two small lines — per-char rise + 6° unwind,
      // lines cascading top-down. Clock: the shared INTRO_SUB_* consts
      // (the counter envelope is bridled to the same window). Timing
      // ceiling: done ≈ 1.25s, strictly below the earliest reveal
      // (MIN_WAIT 2s + hold 0.4s) — the inequality holds on every path.
      gsap.utils
        .toArray<HTMLElement>(".intro-sub .intro-line")
        .forEach((line, i) => {
          gsap.fromTo(
            line.querySelectorAll(".intro-char"),
            { yPercent: 110, rotate: 6 },
            {
              yPercent: 0,
              rotate: 0,
              duration: INTRO_SUB_DUR,
              ease: "power3.out",
              stagger: 0.03,
              delay: INTRO_SUB_START + i * INTRO_SUB_STEP,
            },
          )
        })
      gsap.fromTo(".intro-logo", { opacity: 0 }, {
        opacity: 1,
        duration: 0.4,
        ease: "power2.inOut",
      })
    }, introRef)

    // RP's beat (layout.js `f` timeline, decompiled): counter locks at
    // 100 → loader TEXTS fade (delay .15, 0.7s power2.out) while the CHIP
    // GLIDES to screen center (position:fixed, 0.7s power2.out, landing
    // as a 150×150 square exactly where the WebGL stack is parked) —
    // then the explode fires at the beat's end: introFlyIn + curtain
    // unmount in the SAME frame (RP: setStarted(1) + loader.remove();
    // the stack's top photo replaces the chip at the same spot).
    let beatTimer = 0
    let beatRaf = 0
    let readyTimer = 0
    const reveal = () => {
      if (dead) return
      // hand the engine the decoded bitmaps FIRST — pending wants are
      // satisfied synchronously from them, so isBootReady() converges
      // without a single network round trip
      galleryRef.current?.setDecodedImages(imgMap)
      // plan B (INTRO_EXPLODE=false): no beat, no explode — the wall has
      // been laid out behind the curtain all along; just reveal it
      if (!INTRO_EXPLODE) {
        gsap.set(introRef.current, { display: "none" })
        setIntroDone(true)
        return
      }
      // RP <Suspense> parity: the beat must not launch until EVERY boot
      // plane has its texture bound. The curtain's P≥1 only waited on
      // Image() preloads — Safari's three-side TextureLoader loads can
      // lag behind (Chrome shares the HTTP cache instantly, hiding the
      // gap): straggler planes then flew the explode as empty quads and
      // rebound mid-flight = the post-explode flicker. Poll briefly;
      // 4s cap so a stuck texture can never hang the intro.
      if (!galleryRef.current?.isBootReady()) {
        if (performance.now() - t0 < 4000 + MIN_WAIT) {
          readyTimer = window.setTimeout(reveal, 60)
          return
        } // else fall through — degrade rather than hang
      }
      const el = introRef.current
      if (!el || reduced) {
        setIntroDone(true)
        return
      }
      // finish every pending GPU texture upload NOW — the cost lands
      // inside the 1.3s still beat, so the explode flight never races a
      // multi-ms texImage2D+mipmap stall (the curtain's P≥1 only waited
      // on Image decodes; the THREE uploads were uncoordinated)
      galleryRef.current?.flushTextures()
      // targeted text fade (NOT the root — the chip must stay visible
      // for its flight; the opaque curtain itself never fades)
      gsap.to(
        el.querySelectorAll(
          ".intro-title, .intro-sub, .intro-odometer-wrap, .intro-mobile",
        ),
        { opacity: 0, duration: 0.7, ease: "power2.out", delay: 0.15 },
      )
      // chip → screen center (RP: `.to(j.children, {position:"fixed",
      // height:"150px", x:"+="…, y:"+="…, .7s power2.out})` — gsap x/y
      // are TRANSFORMS. The previous version animated left/top/width/
      // height — LAYOUT properties: Safari re-runs layout+paint every
      // frame of the flight (Chrome hides this cost). Size is set once
      // at take-off (RP sets height inside the tween the same way);
      // only x/y animate per frame.
      const chip = chipRef.current
      if (chip) {
        const r = chip.getBoundingClientRect()
        gsap.killTweensOf(chip)
        gsap.set(chip, {
          position: "fixed",
          left: 0,
          top: 0,
          x: r.left,
          y: r.top,
          width: 150,
          height: 150,
          margin: 0,
          marginBottom: 0,
          opacity: 1, // even if its P≥.8 fade-in never fired
        })
        gsap.to(chip, {
          x: window.innerWidth / 2 - 75,
          y: window.innerHeight / 2 - 75,
          duration: 0.7,
          ease: "power2.out",
          delay: 0.15,
        })
      }
      // the explode fires at the beat's end: introFlyIn + curtain
      // removal in the same frame
      beatTimer = window.setTimeout(() => {
        if (dead) return
        // the curtain has flown — later gallery remounts (project close)
        // must take the RETURN-VISIT path, never the first-load stack
        bootFlags.curtainFlown = true
        // tween creation FIRST — the morph's take-off frame stays clean
        galleryRef.current?.introFlyIn()
        // Hide the curtain with ONE style write (display:none = RP's
        // instant `loader.remove()` semantics; zero React work on the
        // take-off frame — Safari stays smooth). The node itself stays
        // React-owned: natively stealing it made React's commit crash
        // with NotFoundError on removeChild (the 白屏 regression — RP
        // can remove() because ITS loader is refs+vanilla, never React).
        gsap.set(introRef.current, { display: "none" })
        // React unmount deferred until the explode (1.4s) has fully
        // landed — the commit's teardown cost lands when nobody is
        // animating (imperceptible), not mid-flight (Safari stall)
        beatRaf = window.setTimeout(() => {
          if (!dead) setIntroDone(true)
        }, 1600)
      }, 1300)
    }

    // truth = the real load fraction — drives the chip milestone and the
    // reveal schedule; only the PRESENTED value goes through the envelope.
    const truth = { v: 0 }
    const milestone = () => {
      if (dead) return
      const P = Math.min(1, loadState.loaded / firstLap.length)
      truth.v = Math.round(P * 100)
      if (!chipShown && P >= 0.8) {
        chipShown = true
        if (chipRef.current)
          gsap.to(chipRef.current, {
            opacity: 1,
            duration: reduced ? 0 : 0.4,
            ease: "power2.inOut",
          })
      }
      if (P >= 1) {
        // 0.4s hold at the TRUE 100 → fade, never sooner than the
        // minimum legibility wait. 400 > wheel-settle (280ms, see
        // IntroOdometer.position) — the wheels always rest before the
        // beat starts (explicit timing inequality).
        const minLeft = Math.max(0, MIN_WAIT - (performance.now() - t0))
        finishTimer = window.setTimeout(reveal, minLeft + 400)
      }
    }

    // Full warm-up (user request 2026-08): preload EVERY thumb on the
    // wall — not just the boot lap — so the curtain never lifts before
    // the whole site's gallery images are cached. Same seed as
    // WebGLGallery lap 0 → shared cache, zero double-loading; the
    // engine's boot-lap texture build simply ignores the extra entries.
    const firstLap = LAP0
    const loadState = { loaded: 0 }
    // decoded intro images, handed to the engine so boot-lap textures are
    // built from the SAME bitmaps the counter waited on (no second fetch;
    // Safari's three side can never lag the preloader again)
    const imgMap = new Map<string, HTMLImageElement>()
    firstLap.forEach((wp) => {
      const img = new Image()
      const done = () => {
        imgMap.set(wp.photo.thumb, img)
        loadState.loaded++
        milestone()
      }
      img.onload = done
      img.onerror = done
      img.src = wp.photo.thumb
    })
    // Choreography envelope + ticker (user request 2026-08): presented =
    // min(truth, env(t)) — the counter holds 000 until the text entrance
    // begins (INTRO_SUB_START), rolls with an easeOutQuad ramp, and lands
    // at INTRO_ROLL_END just after the text settles; beyond the window
    // (slow networks) truth shows through untouched. Reduced motion skips
    // the bridle entirely. The 50ms timer loop is setTimeout-driven on
    // purpose — it keeps running where rAF is suspended (occluded
    // windows), and the wheels' CSS transition smooths each step.
    const envAt = (t: number) => {
      if (t <= INTRO_SUB_START) return 0
      if (t >= INTRO_ROLL_END) return 100
      const p = (t - INTRO_SUB_START) / (INTRO_ROLL_END - INTRO_SUB_START)
      return 100 * (1 - (1 - p) ** 2)
    }
    const tick = () => {
      if (dead) return
      setV(
        reduced
          ? truth.v
          : Math.min(truth.v, envAt((performance.now() - t0) / 1000)),
      )
      syncTimer = window.setTimeout(tick, 50)
    }
    tick()

    return () => {
      dead = true
      window.clearTimeout(finishTimer)
      window.clearTimeout(syncTimer)
      window.clearTimeout(beatTimer)
      window.clearTimeout(readyTimer)
      window.clearTimeout(beatRaf) // (now a timeout — defers the React unmount)
      ctx.revert()
    }
  }, [introDone])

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
  function goToProjectImage(i: number) {
    if (projectSeries) nav(`#/p/${projectSeries.slug}/${i + 1}`)
  }
  function pickCat(c: CatFilter) {
    nav(mainHref(c, mode))
  }

  // DOM masonry — rendered for no-WebGL devices AND as the gallery's
  // error-boundary fallback (one definition, two consumers)
  const masonry = (
    <Transition
      show={(mode === "overview" || mode === "list") && !infoOpen}
      enter={masonryEnter}
      exit={masonryExit}
    >
      <section
        style={{
          paddingTop: 80,
          paddingBottom: 260,
          paddingLeft: "clamp(16px, 4vw, 40px)",
          paddingRight: "clamp(16px, 4vw, 40px)",
        }}
        onMouseLeave={() => hoverWP(null)}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns:
              "repeat(auto-fill, minmax(min(240px, 44vw), 1fr))",
            gap: 28,
            alignItems: "start",
          }}
        >
          {pool.map((wp) => (
            <button
              data-cursor
              className="masonry-card"
              key={`${wp.series.slug}-${wp.index}`}
              style={{
                aspectRatio: `${wp.photo.w} / ${wp.photo.h}`,
                overflow: "hidden",
                cursor: "pointer",
                background: "var(--bg-soft)",
                position: "relative",
                // button reset: the card must not look like a form control
                padding: 0,
                border: "none",
                display: "block",
                width: "100%",
                textAlign: "inherit",
                font: "inherit",
              }}
              onMouseEnter={() => hoverWP(wp)}
              onClick={() => openProject(wp)}
            >
              <img
                src={wp.photo.thumb}
                alt={`${wp.series.name} ${wp.index + 1}`}
                loading="lazy"
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  display: "block",
                }}
              />
            </button>
          ))}
        </div>
      </section>
    </Transition>
  )

  return (
    <div
      style={{
        background: bg,
        color: fg,
        minHeight: "100vh",
      }}
    >
      <div
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 9999,
          pointerEvents: "none",
          backgroundImage: NOISE,
          backgroundRepeat: "repeat",
          backgroundSize: "200px 200px",
          opacity: 0.05,
        }}
      />

      <Cursor />

      {/* ── PERSISTENT WALL (RP webglWrapper grammar, 2026-08) ────────
          Mounted at the ROOT for the whole session — project routes NEVER
          unmount it: the project overlay rises over the living wall, the
          first scroll flips `retired` (visibility:hidden, duration 0) and
          the close swap flips it back. `active` is false on project/info,
          so the engine idles at near-zero cost behind the overlay.
          Boundary: a gallery crash with no WebGL fallback degrades to a
          transparent overlay — the masonry (its fallback here) is only
          rendered for no-WebGL devices in the main view. */}
      {webglOk && (
        <ErrorBoundary fallback={null}>
          <Suspense fallback={null}>
            <WebGLGallery
              ref={galleryRef}
              active={view === "main" && !infoOpen}
              infoOpen={infoOpen}
              retired={view === "project" && canvasRetired}
              listMode={mode === "list"}
              pool={pool}
              isDark={isDark}
              onHover={hoverWP}
              onSeq={(n) => footerOdomRef.current?.to(n)}
              onResetScroll={() => {
                // the wall already reset its own virtual position to top
                // (instant, at re-seed) — sync the window scroll to match
                // (page is locked; zero visual impact) + odometer back to 1
                lenisRef.current?.scrollTo(0, { immediate: true, force: true })
                footerOdomRef.current?.to(1)
              }}
              onPick={openProject}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* ── INTRO · RP loading curtain ─────────────────────────────── */}
      {!introDone && (
        <div
          ref={introRef}
          className="intro-curtain"
          style={{
            position: "fixed",
            inset: 0,
            // OPAQUE (reverted): RP's introWrapper has a solid bg — the
            // nav/footer text must NOT bleed through during load (the
            // transparent experiment showed them static and uninvited).
            // The center photo during the beat is the DOM chip's flight,
            // not the WebGL stack peeking through (RP: same — the WebGL
            // stack only appears at the explode frame).
            background: bg,
            zIndex: 99999999999,
            pointerEvents: "none",
            overflow: "hidden",
          }}
        >
          {/* desktop ≥601px — title bottom-left, odometer bottom-right */}
          <div
            className="intro-desktop"
            style={{
              position: "absolute",
              inset: 0,
              alignItems: "flex-end",
              justifyContent: "space-between",
              gap: 24,
              padding: "0 20px 36px",
            }}
          >
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "flex-start",
                gap: 14,
                minWidth: 0,
              }}
            >
              {/* Intro sub-stack (user mock 2026-08): two small uppercase
                lines above the title — categories / tagline, muted. The
                mock's third line ("SPIKE HU") was dropped: it duplicated
                the big title right below (user request). Chars rise out
                of Chars' own overflow mask with the title's grammar. */}
              <div
                className="intro-sub"
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-start",
                  gap: 12,
                }}
              >
                <div className="intro-line" style={{ opacity: 0.45 }}>
                  <Chars text="STREET / SCENERY / LIVE" charStyle={subChar} />
                </div>
                <div className="intro-line" style={{ opacity: 0.45 }}>
                  <Chars text="PHOTOGRAPHY PORTFOLIO 2026" charStyle={subChar} />
                </div>
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-end",
                  gap: 18,
                }}
              >
                <div className="intro-title" style={{ overflow: "hidden" }}>
                  <Chars
                    text="SPIKE HU /"
                    charStyle={{
                      ...DISPLAY,
                      fontSize: "clamp(40px, 6.4vw, 96px)",
                      lineHeight: 0.9,
                      color: fg,
                    }}
                  />
                </div>
                {/* RP photo chip — first BEIJING thumb, wakes up late; the
                  beat flies it to screen center (RP's intro_richard.jpeg
                  position:fixed glide — the 顿感's focus point) */}
                <img
                  ref={chipRef}
                  src={HERO_CHIP}
                  alt=""
                  style={{
                    width: 150,
                    height: 45,
                    objectFit: "cover",
                    display: "block",
                    opacity: 0.009,
                    marginBottom: 8,
                  }}
                />
              </div>
            </div>
            <div className="intro-odometer-wrap">
              <IntroOdometer
                ref={introOdomRef}
                digitStyle={{
                  ...DISPLAY,
                  fontSize: "clamp(56px, 6.6vw, 92px)",
                  color: fg,
                  fontVariantNumeric: "tabular-nums",
                }}
              />
            </div>
          </div>

          {/* mobile ≤600px — centered logo mark, text counter */}
          <div
            className="intro-mobile"
            style={{
              position: "absolute",
              inset: 0,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <div
              className="intro-logo"
              style={{
                ...DISPLAY,
                fontSize: 18,
                letterSpacing: "0.3em",
                color: fg,
                opacity: 0,
              }}
            >
              SPIKE HU
            </div>
            <div
              ref={mobileCounterRef}
              style={{
                position: "absolute",
                bottom: 36,
                right: 20,
                ...MONO,
                fontSize: 12,
                color: fg,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              [000%]
            </div>
          </div>
        </div>
      )}

      {/* ── MAIN ─────────────────────────────────────────────────────── */}
      {view === "main" && (
        <>
          <NavBar
            headerRef={navRef}
            isDark={isDark}
            fg={fg}
            mode={mode}
            cat={route.cat}
            infoOpen={infoOpen}
            projectSeries={null}
            onToggleTheme={toggleTheme}
            onOpenInfo={openInfo}
          />
          {webglOk && // keyboard / screen reader (cards reveal on focus, see // pointer event — this keeps every series reachable by // sr-only project index: the wall's only opener is a canvas
          // .sr-only-card in index.css).
          (
            <nav aria-label="Projects" className="sr-only">
              {pool
                .filter(
                  (w, i, arr) =>
                    arr.findIndex((x) => x.series === w.series) === i,
                )
                .map((wp) => (
                  <button
                    key={wp.series.slug}
                    className="sr-only-card"
                    onClick={() => openProject(wp)}
                  >
                    Open {wp.series.name}
                  </button>
                ))}
            </nav>
          )}
          {panelWP && (
            <HoverPanel
              wp={panelWP}
              panelRef={panelRef}
              fg={fg}
              isDark={isDark}
            />
          )}

          <div
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              right: 0,
              height: 70,
              zIndex: 350,
              pointerEvents: "none",
              background: "linear-gradient(to bottom, var(--bg), transparent)",
            }}
          />
          <div
            style={{
              position: "fixed",
              bottom: 0,
              left: 0,
              right: 0,
              height: 220,
              zIndex: 350,
              pointerEvents: "none",
              background: "linear-gradient(to top, var(--bg) 45%, transparent)",
            }}
          />

          {/* DOM masonry fallback (no WebGL / reduced motion) — the WebGL
              gallery itself lives at the ROOT now (persistent, RP
              webglWrapper grammar) and survives project routes */}
          {!webglOk && masonry}

          {/* ── Footer ───────────────────────────────────────────────── */}
          <footer
            ref={footerRef}
            style={{
              position: "fixed",
              bottom: 0,
              left: 0,
              right: 0,
              zIndex: 400,
              padding: "0 20px calc(18px + env(safe-area-inset-bottom, 0px))",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "flex-end",
                justifyContent: "space-between",
                position: "relative",
                minHeight: 64,
              }}
            >
              <span
                style={{
                  ...MONO,
                  fontSize: 12,
                  color: fg,
                  opacity: 0.38,
                  paddingBottom: 6,
                }}
              >
                ©2026
              </span>
              {/* RP: the giant filter words live in LIST only — fade in
                  at the overview→list transition midpoint, out on exit */}
              <div
                ref={wordsRef}
                style={{
                  position: "absolute",
                  left: "50%",
                  transform: "translateX(-50%)",
                  bottom: 6,
                  opacity: 0,
                  pointerEvents: "none",
                }}
              >
                <FilterWords cat={route.cat} fg={fg} onPick={pickCat} />
              </div>
              <span
                style={{
                  ...MONO,
                  fontSize: 12,
                  color: fg,
                  opacity: 0.38,
                  paddingBottom: 6,
                  display: "inline-flex",
                  alignItems: "flex-end",
                }}
              >
                [
                <Odometer
                  ref={footerOdomRef}
                  digits={2}
                  digitStyle={{ ...MONO, fontSize: 12, color: fg, opacity: 1 }}
                />
                ]
              </span>
            </div>
          </footer>

          {/* ── INFO overlay ──────────────────────────────────────────── */}
          <InfoOverlay
            infoOpen={infoOpen}
            infoLayerRef={infoLayerRef}
            isDark={isDark}
            fg={fg}
            cat={route.cat}
            mode={mode}
          />
        </>
      )}

      {/* ── PROJECT ──────────────────────────────────────────── */}
      {view === "project" && projectSeries && (
        <ProjectView
          projectSeries={projectSeries}
          projectIndex={projectIndex}
          projectRef={projectRef}
          projectOdomRef={projectOdomRef}
          heroIn={pvHeroIn}
          landingPhoto={route.photo}
          fg={fg}
          isDark={isDark}
          cat={route.cat}
          mode={mode}
          infoOpen={infoOpen}
          onClose={closeProject}
          onGoToImage={goToProjectImage}
          onToggleTheme={toggleTheme}
        />
      )}
    </div>
  )
}
