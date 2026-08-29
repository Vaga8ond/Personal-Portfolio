import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  lazy,
  Suspense,
} from "react"
import Lenis from "lenis"
import gsap from "gsap"
import { ScrollTrigger } from "gsap/ScrollTrigger"
import type { GalleryHandle } from "./WebGLGallery"

// The WebGL engine (three ≈ 500KB raw) rides in its OWN async chunk,
// fetched only when the device will actually mount it — DOM-fallback
// devices (mobile/reduced-motion) never download it. The intro beat's
// existing isBootReady poll (60ms retry, 4s cap) absorbs the chunk's
// parallel load; the curtain covers the gap.
const WebGLGallery = lazy(() => import("./WebGLGallery"))
import Cursor from "./Cursor"
import ErrorBoundary from "./ErrorBoundary"
import { useRoute, nav, type Mode } from "./router"
import {
  wallForCat,
  seriesBySlug,
  type WallPhoto,
  type CatFilter,
} from "./shared"
import {
  REDUCED_MOTION,
  MONO,
  NOISE,
  FINE_POINTER,
  type View,
} from "./ui"
import {
  Odometer,
  type OdometerHandle,
  type IntroOdometerHandle,
} from "./components/Odometer"
import NavBar, { mainHref } from "./components/NavBar"
import HoverPanel from "./components/HoverPanel"
import FilterWords from "./components/FilterWords"
import InfoOverlay from "./views/InfoOverlay"
import ProjectView from "./views/ProjectView"
import { WEBGL_OK } from "./app/preload"
import { useIntroCurtain } from "./app/useIntroCurtain"
import IntroCurtain from "./app/IntroCurtain"
import { useProjectFlow } from "./app/useProjectFlow"
import { useInfoTransition } from "./app/useInfoTransition"
import MasonryGrid from "./app/MasonryGrid"

gsap.registerPlugin(ScrollTrigger)

// App shell after the module split (2026-09): view/route state, lenis +
// ScrollTrigger wiring, the project hero gates and the chrome JSX.
// Intro curtain: ./app/useIntroCurtain + ./app/IntroCurtain; project
// flow: ./app/useProjectFlow; info transition: ./app/useInfoTransition;
// DOM fallback grid: ./app/MasonryGrid; module consts (preload list,
// warm cache, masonry tweens): ./app/preload. Chrome components live in
// ./components, the INFO/project views in ./views, engine in ./gallery.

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
  const introOdomRef = useRef<IntroOdometerHandle | null>(null)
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

  const { openInfo } = useInfoTransition({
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
  })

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

  useIntroCurtain({
    introDone,
    setIntroDone,
    introRef,
    introOdomRef,
    mobileCounterRef,
    chipRef,
    galleryRef,
  })

  const { openProject, closeProject } = useProjectFlow({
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
  })

  function goToProjectImage(i: number) {
    if (projectSeries) nav(`#/p/${projectSeries.slug}/${i + 1}`)
  }
  function pickCat(c: CatFilter) {
    nav(mainHref(c, mode))
  }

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

      {!introDone && (
        <IntroCurtain
          bg={bg}
          fg={fg}
          introRef={introRef}
          introOdomRef={introOdomRef}
          mobileCounterRef={mobileCounterRef}
          chipRef={chipRef}
        />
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
          {!webglOk && (
            <MasonryGrid
              show={(mode === "overview" || mode === "list") && !infoOpen}
              pool={pool}
              onHover={hoverWP}
              onPick={openProject}
            />
          )}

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
