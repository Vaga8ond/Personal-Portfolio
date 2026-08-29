import * as THREE from "three"
import gsap from "gsap"
import type { WallPhoto } from "../../shared"
import { WALL_FLY } from "../../gallery-flags"
import { unisOf } from "../shaders"
import type { EngineDeps, EngineState } from "./types"
import type { SceneSystem } from "./scene"
import type { ChoreoSystem } from "./choreo"

export interface FlightSystem {
  flyTo: (wp: WallPhoto) => Promise<void>
  unfly: () => void
  dispose: () => void
}

/** RP click-through flight + yoyo return (project open/close seam). */
export function createFlight(
  deps: EngineDeps,
  S: EngineState,
  sc: SceneSystem,
  choreo: ChoreoSystem,
): FlightSystem {
  const { layoutRef, flyingRef } = deps
  const { planes } = sc
  const { absorbPendingPool } = choreo
  let flightTls: gsap.core.Timeline[] = []
  let flightHero: THREE.Mesh | null = null

    // ── RP click-through flight + yoyo return ─────────────────────────
    // Decompiled lazy816 per-mesh `active` effect (2026-08-29 — the
    // engine half of the pick seam; the route push is instant). ENTER:
    // the picked plane's position → CENTER (.65s power4.inOut) with the
    // liquid wobble (uAnim →.3, .5s power4.inOut) while it GROWS to the
    // DOM hero's exact box — X = .7×vh tall (≤600px: .9×vw/ar), J =
    // min(X·ar, .85×vw) — over 1.2s power4.inOut (uResolution mirrors:
    // the cover-fit invariant). Every OTHER plane exits sideways: x → ±vw
    // (sign = current side) 1.4s power4.inOut, then teleports to 2×vw.
    // No fades, no stagger, no camera move — RP has none. The timelines
    // are YOYO: unfly() reverses them on CLOSE and the wall re-forms
    // itself (hero shrinks back into its slot, the others fly home).
    const flyTo = (wp: WallPhoto) =>
      new Promise<void>((resolve) => {
        if (!WALL_FLY || S.flying || S.viewTrans || S.requeuing) {
          resolve()
          return
        }
        const hero = planes.find((m) => m.visible && m.userData.wp === wp)
        if (!hero) {
          // the picked photo is not currently on the wall (a11y index /
          // stale hover) — the hard-cut fallback IS the resolve
          resolve()
          return
        }
        S.flying = true
        flyingRef.current = true
        S.dirty = true // the flight must render even though active just went false
        const vw = window.innerWidth
        const ar = hero.userData.ar as number
        // the DOM hero's box (page-slug sizing rule, world units)
        const X = vw > 600 ? 0.7 * window.innerHeight : (0.9 * vw) / ar
        const J = vw > 600 ? Math.min(X * ar, 0.85 * vw) : 0.9 * vw
        // draw order: hero on top while it flies (RP renderOrder=1); the
        // transparent-pass swap keeps it above the opaque others
        const heroMat = hero.material as THREE.MeshBasicMaterial
        heroMat.transparent = true
        heroMat.opacity = 1
        hero.renderOrder = 1
        flightHero = hero
        const hu = unisOf(hero).uAnim
        gsap.killTweensOf(hu)
        // scale beat starts where the position beat ends (RP sequence);
        // ≤600px overlaps it by .32s (RP's negative delay)
        const scaleAt = vw > 600 ? 0.65 : 0.33
        const heroTl = gsap.timeline()
        heroTl.to(
          hero.position,
          { x: 0, y: 0, duration: 0.65, ease: "power4.inOut" },
          0,
        )
        heroTl.to(hu, { value: 0.3, duration: 0.5, ease: "power4.inOut" }, 0)
        heroTl.to(
          hero.scale,
          { x: J, y: X, duration: 1.2, ease: "power4.inOut" },
          scaleAt,
        )
        heroTl.to(
          unisOf(hero).uResolution.value,
          { x: J, y: X, duration: 1.2, ease: "power4.inOut" },
          scaleAt,
        )
        heroTl.to(hu, { value: 0, duration: 1.2, ease: "power4.inOut" }, scaleAt)
        flightTls = [heroTl]
        planes.forEach((m, i) => {
          if (m === hero || !m.visible || i >= layoutRef.current.count)
            return
          const tl = gsap.timeline()
          tl.to(
            m.position,
            {
              x: m.position.x <= 0 ? -vw : vw,
              duration: 1.4,
              ease: "power4.inOut",
            },
            0,
          )
          tl.to(m.position, { x: 2 * vw, duration: 0 }) // hide far out
          flightTls.push(tl)
        })
        resolve()
      })
    // CLOSE half of the yoyo pair (RP effect cleanup: `e.reverse()` —
    // with a 750ms stagger for the non-selected meshes). Reversing snaps
    // the far-out planes back to ±vw then glides everyone home; on
    // completion the hero sheds its draw-order boost and a pool deferred
    // by the project-route cat flip is absorbed.
    const unfly = () => {
      if (!flightTls.length) {
        S.returnedFromProject = false
        return
      }
      S.returnedFromProject = true
      const tls = flightTls
      flightTls = []
      let pending = tls.length
      const done = () => {
        if (--pending > 0) return
        if (flightHero) {
          flightHero.renderOrder = 0
          ;(flightHero.material as THREE.MeshBasicMaterial).transparent =
            false
          flightHero = null
        }
        absorbPendingPool()
        S.dirty = true
        S.flying = false
        flyingRef.current = false
      }
      tls.forEach((tl) => {
        tl.eventCallback("onReverseComplete", done)
        tl.reverse()
      })
    }
  return { flyTo, unfly, dispose: () => {
    flightTls.forEach((tl) => tl.kill())
    flightTls = []
  } }
}
