import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ForwardedRef,
} from "react"
import gsap from "gsap"
import { NUM_CYCLES, computeLayout, type Layout } from "./gallery/layout"
import { createEngine, type EngineHandle } from "./gallery/engine"

/** Deterministic wall seed + intro flags live in ./gallery-flags
 *  (kept free of three imports so App can read them without pulling
 *  this chunk — it is dynamically imported only when webglOk). */

export interface GalleryHandle {
  /** RP info-exit re-enter (invoked by App when #/info closes): the
   *  info layer has already faded itself out (1s power4.out — RP's
   *  contact close). Teleport the hidden wall to top, park every plane
   *  at the return park (+1.2vw overview / +vw list), run the
   *  enter-only one-clock morph, and pop the canvas + chrome the
   *  instant the flight begins (RP home-remount semantics). */
  restoreFromInfo: (onRestored?: () => void) => void
  /** Feed the engine the ALREADY-DECODED intro images (thumb → <img>).
   *  Textures for the boot lap are built from THESE elements — no second
   *  network round trip, so the three side can never lag the curtain's
   *  preloader (Safari straggler class eliminated at the root). */
  setDecodedImages: (imgs: Map<string, HTMLImageElement>) => void
  /** RP info ENTRY (decompiled layout.js @29048, onClick "/contact"):
   *  fade the canvas out 0.5s power4.in BEFORE the route flips — App
   *  chains nav(`${base}/info`) in the promise's resolve. Takes canvas
   *  ownership up-front so the active-prop effect can't fight the fade
   *  when the route lands. (The hard-cut mount-window path in RP is a
   *  first-load special case, not the interaction path.) */
  fadeOutForInfo: () => Promise<void>
  /** RP intro entrance (decompiled lazy816.js boot + `l` timeline):
   *  the boot parked every photo dead-center as a 150px stack (parkStack)
   *  — the stack now EXPLODES outward into the lattice on RP's one clock
   *  (position 1.4s power3.inOut, sequential pop hero-first, 0.05s
   *  stagger, chained scale/uResolution), with the hero photo's liquid
   *  wobble (uAnim 0→.9→0, .45s sine.inOut ramps). Invoked by App when
   *  the loading curtain starts to clear — flight and curtain-fade run
   *  concurrently, exactly like richardprescott.com's load. */
  introFlyIn: () => void
  /** Synchronously finish every pending GPU texture upload (initTexture)
   *  — the intro beat calls this on entry so the explode flight never
   *  races a texImage2D+mipmap stall. Cost (a few ms) lands inside the
   *  1.3s still beat where nobody can see it. */
  flushTextures: () => void
  /** True when every boot-lap plane has its texture BOUND (no pending
   *  `want`). RP's equivalent is <Suspense> — a photo never mounts
   *  before its texture exists; the intro beat must not launch while
   *  any plane would fly as an empty quad (Safari: three-side loads can
   *  lag the Image preloads — stragglers rebounding mid-flight was the
   *  post-explode flicker). */
  isBootReady: () => boolean
  /** Click-through flight (user request 2026-08, plan 2): the picked
   *  plane flies to the ProjectView hero's EXACT on-screen box (85vw×
   *  82vh contain at the post-dolly camera distance) while the camera
   *  dollies in and the rest of the wall scatters outward, near planes
   *  first, fading under the hero — the intro explode played backwards,
   *  on ONE clock (0.7s power3.inOut) with the same uAnim liquid wobble
   *  at takeoff. Resolves via onComplete OR a timer fallback, so a
   *  suspended rAF (occluded window) can never strand the route — the
   *  nav then simply loses its flight (current hard-cut behavior). */
  flyTo: (wp: WallPhoto) => Promise<void>
  /** CLOSE half of the yoyo pair: reverse the flight timelines — the
   *  hero shrinks back into its slot, the others fly home (RP effect
   *  cleanup `e.reverse()`). No-op when nothing is in flight. */
  unfly: () => void
}

interface Props {
  // view activity: false → canvas fades out + spacer collapses (scroll
  // dies) while staying MOUNTED. Live in BOTH overview and list (the
  // filmstrip is in-canvas too); false only for project/info.
  // (The INFO route is the exception — see infoOpen below: hard cut.)
  active: boolean
  // #/info is active — the canvas is hard-hidden (RP opacity:0/duration:0)
  // instead of fading, and the exit restore is glide-then-hard-pop.
  infoOpen: boolean
  // layout mode: false = vertical conveyor (overview), true = horizontal
  // filmstrip row (list). Mode flips while active trigger the RP view
  // transition (ONE clock: exits fly to the nearest edge immediately,
  // entrants revive at the right-edge park and fly in — see
  // startViewTransition).
  listMode: boolean
  // filtered photo pool for the current category (identity changes on cat
  // switch → the conveyor re-seeds without touching the WebGL context)
  pool: WallPhoto[]
  isDark: boolean
  onHover: (w: WallPhoto | null) => void
  /** position inside the current lap (1-based) → footer odometer */
  onSeq: (n: number) => void
  /** fired when an overview re-seed resets the virtual wall to top
   *  (hash cat change / re-seed) — App syncs page scroll + odometer */
  onResetScroll?: () => void
  onPick: (w: WallPhoto) => void
  /** Persistent-canvas retire (RP webglWrapper grammar, 2026-08): the
   *  gallery mounts for the whole session; while a project overlay is
   *  scrolled App flips this to visibility:hidden (duration 0 — RP sets
   *  it on the first scroll) and back to visible on the close swap. The
   *  canvas keeps its last painted frame; zero unmount, zero dispose. */
  retired?: boolean
}

// WallPhoto re-export keeps the GalleryHandle/Props contract importable
// from this module without touching App.
import type { WallPhoto } from "./shared"

function WebGLGallery(
  {
    active,
    infoOpen,
    listMode,
    pool,
    isDark,
    onHover,
    onSeq,
    onResetScroll,
    onPick,
    retired = false,
  }: Props,
  ref: ForwardedRef<GalleryHandle>,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const spacerRef = useRef<HTMLDivElement>(null)
  const activeRef = useRef(active)
  activeRef.current = active
  const listModeRef = useRef(listMode)
  listModeRef.current = listMode
  const layoutRef = useRef<Layout>(
    computeLayout(window.innerWidth, window.innerHeight, pool.length),
  )
  const [cycleH, setCycleH] = useState(() => layoutRef.current.cycleH)
  const engineRef = useRef<EngineHandle | null>(null)

  // stable callback refs (so the engine never re-inits)
  const cbRef = useRef({ onHover, onSeq, onPick, onResetScroll })
  cbRef.current = { onHover, onSeq, onPick, onResetScroll }

  // ── info transition state (RP replication) ──────────────────────────
  // infoCanvas: the info choreography owns the canvas opacity (hard cut
  //   in, glide-then-pop out) — the generic active fade stands aside.
  // hiddenGlide: an info-exit wallY glide is in flight (canvas hidden);
  //   user input is dead and the activation-edge reset must not stomp it.
  const infoCanvasRef = useRef(false)
  const hiddenGlideRef = useRef(false)

  useImperativeHandle(
    ref,
    () => ({
      restoreFromInfo: (onRestored) => {
        const impl = engineRef.current
        if (impl) impl.restoreFromInfo(onRestored)
        else onRestored?.() // engine not up yet — nothing to glide
      },
      fadeOutForInfo: () =>
        new Promise<void>((resolve) => {
          const c = canvasRef.current
          if (!c || !activeRef.current) {
            resolve() // engine not up / canvas already hidden — flip now
            return
          }
          infoCanvasRef.current = true
          gsap.killTweensOf(c)
          gsap.to(c, {
            opacity: 0,
            duration: 0.5,
            ease: "power4.in",
            onComplete: () => resolve(),
          })
        }),
      introFlyIn: () => {
        // engine not up yet → the wall is still blank; App's curtain fade
        // alone reveals it (photos then bind with their own first-load
        // fades — the pre-engine fallback)
        engineRef.current?.introFlyIn()
      },
      flyTo: (wp) =>
        // engine not up / plane not bound → resolve instantly: the nav
        // proceeds with the current hard-cut (pre-engine fallback)
        engineRef.current ? engineRef.current.flyTo(wp) : Promise.resolve(),
      unfly: () => {
        engineRef.current?.unfly()
      },
      flushTextures: () => {
        engineRef.current?.flushTextures()
      },
      isBootReady: () =>
        // engine not up / masonry fallback → nothing to wait for
        engineRef.current?.isBootReady() ?? true,
      setDecodedImages: (imgs) => {
        engineRef.current?.setDecodedImages(imgs)
      },
    }),
    [],
  )

  const hoveredKeyRef = useRef<string | null>(null)
  // render-scope mirror of the engine's `flying` gate — the active-toggle
  // effect reads it to stay off the canvas while a flight (or its yoyo
  // reverse) owns the seam
  const flyingRef = useRef(false)

  // ── Mount: assemble the engine (scene/textures/choreo/flight/loop) ──
  // Everything below used to be ONE ~2000-line effect; the subsystem
  // modules live in ./gallery/engine/* — see the split commit there.
  useEffect(() => {
    const engine = createEngine({
      canvas: canvasRef.current!,
      isDark,
      isCoarse: window.matchMedia("(pointer: coarse)").matches,
      onCycleH: setCycleH,
      activeRef,
      listModeRef,
      hiddenGlideRef,
      infoCanvasRef,
      flyingRef,
      hoveredKeyRef,
      layoutRef,
      cbRef,
    })
    engineRef.current = engine
    return () => {
      engineRef.current = null
      engine.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // pool / category switch → dispatch inside the gallery:
  // list = spatial requeue (Phase 4), overview = instant re-seed.
  useEffect(() => {
    engineRef.current?.setPool(pool)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pool])

  // persistent-canvas retire (RP webglWrapper grammar): visibility flips
  // are duration-0 style writes in the FIRST paint of the state change —
  // layout effect on purpose. Independent of the info fade (opacity).
  useLayoutEffect(() => {
    const c = canvasRef.current
    if (!c) return
    gsap.killTweensOf(c)
    gsap.set(c, { visibility: retired ? "hidden" : "visible" })
  }, [retired])

  useEffect(() => {
    engineRef.current?.setClearColor(isDark ? 0x080808 : 0xfefefe)
  }, [isDark])

  // ── info enter: RP hard cut (opacity 0, duration 0 — no fade) ────────
  // Layout effect so the canvas is hidden in the FIRST paint of the
  // #/info route change, together with App hiding nav/footer. Exit is
  // NOT handled here: App → restoreFromInfo re-enters the wall (return
  // park + enter-only fly-in); info→list releases ownership so the next
  // list→overview falls back to the generic fade-in.
  useLayoutEffect(() => {
    const c = canvasRef.current
    if (infoOpen) {
      // rapid re-open cancels a pending exit glide: wallY freezes where
      // it is and the next exit glides from there (the restore callback
      // dies with the tween — App's chrome simply stays hidden, correct)
      hiddenGlideRef.current = false
      engineRef.current?.cancelReset()
      infoCanvasRef.current = true
      if (c) {
        gsap.killTweensOf(c)
        gsap.set(c, { opacity: 0, pointerEvents: "none" })
      }
    } else if (listModeRef.current || !activeRef.current) {
      // info→list (or unmount): no restoreFromInfo will run — release the
      // canvas so the generic active fade-in takes over. Runs as a LAYOUT
      // effect, before the passive active-toggle effect → ordering safe.
      // info→overview keeps ownership until App's restoreFromInfo pops it.
      infoCanvasRef.current = false
    }
  }, [infoOpen])

  // ── active toggle → fade canvas + grow/collapse the scroll spacer ────
  // The canvas fade is skipped while the info choreography owns the
  // canvas (hard cut on enter; glide-then-hard-pop on exit). The spacer
  // always follows `active`.
  const firstRunRef = useRef(true)
  useEffect(() => {
    const c = canvasRef.current
    const s = spacerRef.current
    if (!c || !s) return
    if (firstRunRef.current) {
      firstRunRef.current = false
      gsap.set(c, { opacity: active ? 1 : 0 })
      gsap.set(s, { height: active ? cycleH * NUM_CYCLES : 0 })
      return
    }
    // canvas fade + spacer grow/collapse always tween together on one
    // clock (canvas skips the tween while the info choreography owns it)
    const chromeTo = (
      t: gsap.TweenTarget,
      vars: gsap.TweenVars,
      dur: number,
      delay = 0,
    ) =>
      gsap.to(t, {
        duration: dur,
        ease: "power2.inOut",
        overwrite: "auto",
        delay,
        ...vars,
      })
    const infoOwnsCanvas = infoCanvasRef.current
    // the click-through flight owns the seam while `flyingRef` is set —
    // the canvas must stay fully visible (enter: the plane flies to
    // center BEHIND the rising overlay; close: the yoyo reverse plays on
    // a visible wall). The old active-fade blanked the canvas 0.35s into
    // the enter flight — the "入场衔接没做" bug.
    if (active) {
      if (!infoOwnsCanvas && !flyingRef.current)
        chromeTo(c, { opacity: 1 }, 0.5, 0.15)
      chromeTo(s, { height: cycleH * NUM_CYCLES }, 0.5, 0.15)
    } else {
      if (!infoOwnsCanvas && !flyingRef.current)
        chromeTo(c, { opacity: 0 }, 0.35)
      chromeTo(s, { height: 0 }, 0.35)
    }
  }, [active, cycleH])

  return (
    <>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Interactive photo collage wall — browse series via the Projects links"
        style={{
          position: "fixed",
          inset: 0,
          width: "100vw",
          height: "100vh",
          zIndex: 1,
          display: "block",
          pointerEvents: active ? "auto" : "none",
        }}
      />
      {/* transparent spacer creates the scrollable document height */}
      <div ref={spacerRef} style={{ width: "100%", pointerEvents: "none" }} />
    </>
  )
}

export default forwardRef(WebGLGallery)
