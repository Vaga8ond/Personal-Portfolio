import * as THREE from "three"
import gsap from "gsap"
import type { WallPhoto } from "../../shared"
import { INTRO_EXPLODE } from "../../gallery-flags"
import { bootFlags } from "../../gallery-flags"
import { unisOf } from "../shaders"
import { killResetTween, createState, type EngineDeps, type EngineHandle } from "./types"
import { createScene } from "./scene"
import { createTextures } from "./textures"
import { createChoreo } from "./choreo"
import { createFlight } from "./flight"
import { createLoop } from "./loop"

/** createEngine — assemble the wall engine from its subsystems.
 *  Everything below ran as ONE ~2000-line mount effect in
 *  WebGLGallery.tsx before the 2026-09 split; subsystem code moved
 *  verbatim (see git history for the mechanical split). */
export function createEngine(deps: EngineDeps): EngineHandle {
  const S = createState(deps)
  const sc = createScene(deps, S)
  const tex = createTextures(deps, S, sc)
  const choreo = createChoreo(deps, S, sc, tex)
  const flight = createFlight(deps, S, sc, choreo)
  const loop = createLoop(deps, S, sc, tex, choreo)
  const { canvas, layoutRef, listModeRef, hiddenGlideRef, infoCanvasRef, hoveredKeyRef } = deps
  const { renderer, planes, geo, dispTex, shared, parkReturnMount } = sc
  const { startViewTransition } = choreo
  const cancelReset = () => {
    killResetTween(S)
  }
    // ── info-exit re-enter (App-invoked via the imperative handle) ────
    // RP contact close (layout.js @29048, decompiled): the contact page
    // itself fades 1s power4.out (0.5s <800px) and ONLY THEN the route
    // pops — home remounts FRESH: scroll resets instantly (no glide) and
    // every plane, parked at the return park, flies back into the wall
    // (the return-visit activation entrance). Overlay parity: the canvas
    // is still hidden, so teleport S.wallY/S.wallX to top, park every visible
    // plane at the return park, run the enter-only morph, and pop the
    // canvas the instant the flight begins (RP's fresh home renders the
    // canvas+nav+footer at full opacity with the wall still offscreen).
    const restoreFromInfo = (onRestored?: () => void) => {
      gsap.killTweensOf(canvas)
      gsap.set(canvas, { opacity: 0, pointerEvents: "none" })
      hiddenGlideRef.current = false
      infoCanvasRef.current = false
      S.wallY = 0
      S.wallX = 0
      killResetTween(S)
      const lm = listModeRef.current
      if (lm) {
        // strip: park the row at +vw (the list entrant park)
        for (const m of planes) {
          if (m.userData.inRow) m.position.set(window.innerWidth, 0, 0)
        }
      } else {
        parkReturnMount()
      }
      startViewTransition(lm, true)
      gsap.set(canvas, { opacity: 1, pointerEvents: "auto" })
      onRestored?.()
    }

    // ── RP intro entrance (App-invoked at the beat's end) ─────
    // Decompuled boot + `l` timeline. The branch is WHERE the planes
    // are parked, not the viewport width:
    //   OVERVIEW boot (any width — parkStack parked everyone dead-center
    //   as 150px squares): startViewTransition(false, true, intro) —
    //   the stack EXPLODES outward into the lattice on RP's one clock
    //   (position 1.4s power3.inOut @0, chained scale/uResolution, hero
    //   on its own grow clocks .6s sine.inOut @.1). The hero runs the
    //   liquid wobble (uAnim 0→.9→0, .45s sine.inOut, return at +.7)
    //   and every other photo a micro-ripple (uAnim 0→.15→0).
    //   LIST boot (deep link — seedRow laid the strip out at its slots,
    //   visible through the transparent curtain all along): NO flight —
    //   an enter-only morph with no repositioning (the curtain fade is
    //   the whole reveal, RP's non-home route is a plain fade too).
    //   (The former +1.2vw teleport branch is GONE: it hard-teleported
    //   the VISIBLE deep-linked strip offscreen — a onscreen snap.)
    const introFlyIn = () => {
      bootFlags.curtainFlown = true // remounts after this take the return path
      if (!INTRO_EXPLODE) return // plan B: no explode — the fade reveals
      if (S.viewTrans || S.requeuing) return // never fight a live wave
      const listBoot = S.wasListMode
      startViewTransition(S.wasListMode, true, !listBoot)
      if (listBoot) return
      planes.forEach((m, i) => {
        if (!m.visible || i >= layoutRef.current.count) return
        const u = unisOf(m).uAnim
        gsap.killTweensOf(u)
        // ripple rides EACH photo's own pop moment (sequential emergence)
        gsap.to(u, {
          value: i === 0 ? 0.9 : 0.15,
          duration: 0.45,
          ease: "sine.inOut",
          delay: i * 0.05,
        })
        gsap.to(u, {
          value: 0,
          duration: 0.45,
          delay: i * 0.05 + 0.7,
          ease: "sine.inOut",
        })
      })
    }


  loop.start()

    // DEV-only introspection for local verification (layout math, wrap
    // cursors) — never present in production builds.
    if (import.meta.env.DEV) {
      ;(window as unknown as Record<string, unknown>).__rpWall = {
        list: () => listModeRef.current,
        uAxis: () => shared.uAxis.value,
        wallX: () => S.wallX,
        wallY: () => S.wallY,
        nextIdx: () => S.nextIdx,
        prevIdx: () => S.prevIdx,
        tw: () => S.listTW,
        slots: () => S.listSlots.map((sl) => ({ ...sl })),
        planes: () =>
          planes.map((m) => ({
            slot: m.userData.slot,
            x: m.position.x,
            y: m.position.y,
            z: m.position.z,
            w: m.scale.x,
            h: m.scale.y,
            ar: m.userData.ar,
          })),
        busy: () => S.requeuing,
        transitioning: () => S.transitioning,
        hover: () => ({
          key: hoveredKeyRef.current,
          melts: planes.map((m) => unisOf(m).uHover.value),
          colors: planes.map((m) =>
            (m.material as THREE.MeshBasicMaterial).color.getHexString(),
          ),
        }),
        roster: () =>
          S.rowPlanes.map((m) => ({
            rowIdx: m.userData.rowIdx,
            key:
              ((m.userData.want ?? m.userData.wp) as WallPhoto | null)?.photo
                .thumb ?? null,
            x: m.position.x,
            visible: m.visible,
          })),
      }
    }

  return {
    setPool: choreo.setPool,
    restoreFromInfo,
    setDecodedImages: tex.setDecodedImages,
    introFlyIn,
    flushTextures: tex.flushTextures,
    isBootReady: tex.isBootReady,
    flyTo: flight.flyTo,
    unfly: flight.unfly,
    cancelReset,
    setClearColor: (color: number) => renderer.setClearColor(color, 1),
    dispose: () => {
      S.disposed = true
      loop.stop()
      killResetTween(S)
      // a mid-flight unmount must not orphan the bundle — kill the
      // flight/reverse timelines outright (the wall is going away)
      flight.dispose()
      S.viewTrans?.kill() // kill view-transition tweens/timers, reset counter
      choreo.killRequeue() // + any requeue wave (timer + transform tweens)
      planes.forEach((m) => {
        gsap.killTweensOf(m.position)
        gsap.killTweensOf(m.scale)
        gsap.killTweensOf(m.material as import("three").MeshBasicMaterial)
        gsap.killTweensOf(unisOf(m).uHover)
      })
      geo.dispose()
      // Heavy GL teardown lands ~2s AFTER the unmount (user request
      // 2026-08): React detaches the canvas synchronously — visually
      // correct — but disposing up to 74 GPU textures + the renderer in
      // the SAME commit frame as the ProjectView mount parked a long
      // stall right on the entry frame (the 竖向列表卡顿; RULES
      // "React 大子树卸载" jank class). The deferred dispose touches only
      // THIS engine's closures (a StrictMode remount builds its own), so
      // firing it late is race-free; skipping the cancel keeps disposal
      // guaranteed (no leaked contexts across project↔main cycles).
      window.setTimeout(() => {
        planes.forEach(
          (m) => (m.material as import("three").MeshBasicMaterial).dispose(),
        )
        dispTex.dispose()
        tex.dispose()
        renderer.dispose()
        // NOTE: no renderer.forceContextLoss() here — React StrictMode
        // remounts this effect on the SAME canvas within milliseconds; a
        // force-lost context makes the second WebGLRenderer constructor
        // crash (getShaderPrecisionFormat returns null on a lost context),
        // unmounting the whole tree. Dead canvases release their context
        // via GC anyway; revisit only if profiling shows live-context caps.
      }, 2000)
    },
  }
}

export type { EngineDeps, EngineHandle } from "./types"
