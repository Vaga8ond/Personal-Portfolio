import {
  useLayoutEffect,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react"
import gsap from "gsap"
import { INTRO_EXPLODE, bootFlags } from "../gallery-flags"
import type { IntroOdometerHandle } from "../components/Odometer"
import type { GalleryHandle } from "../WebGLGallery"
import { REDUCED_MOTION } from "../ui"
import {
  INTRO_ROLL_END,
  INTRO_SUB_DUR,
  INTRO_SUB_START,
  INTRO_SUB_STEP,
  LAP0,
} from "./preload"

interface Deps {
  introDone: boolean
  setIntroDone: Dispatch<SetStateAction<boolean>>
  introRef: RefObject<HTMLDivElement | null>
  introOdomRef: RefObject<IntroOdometerHandle | null>
  mobileCounterRef: RefObject<HTMLDivElement | null>
  chipRef: RefObject<HTMLImageElement | null>
  galleryRef: RefObject<GalleryHandle | null>
}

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
export function useIntroCurtain({
  introDone,
  setIntroDone,
  introRef,
  introOdomRef,
  mobileCounterRef,
  chipRef,
  galleryRef,
}: Deps) {
  useLayoutEffect(() => {
    if (introDone) return

    const reduced = REDUCED_MOTION
    const t0 = performance.now()
    // 2s floor (user request): the counter stays legible even when the
    // full-thumb fetch completes instantly (cached / dev). On a cold
    // network the every-thumb progress itself stretches the wait instead.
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
}
