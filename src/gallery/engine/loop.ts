import * as THREE from "three"
import { shuffled, type WallPhoto } from "../../shared"
import { WALL_SEED } from "../../gallery-flags"
import { boundW, HOVER_HOLD, wrapCoordOf } from "../layout"
import { killResetTween, type EngineDeps, type EngineState } from "./types"
import type { SceneSystem } from "./scene"
import type { TextureSystem } from "./textures"
import type { ChoreoSystem } from "./choreo"

export interface LoopSystem {
  start: () => void
  stop: () => void
}

/** Input (wheel/drag/click/hover raycast) + the rAF tick — the only
 *  code that runs every frame. */
export function createLoop(
  deps: EngineDeps,
  S: EngineState,
  sc: SceneSystem,
  tex: TextureSystem,
  choreo: ChoreoSystem,
): LoopSystem {
  const { activeRef, listModeRef, cbRef, layoutRef, hiddenGlideRef, hoveredKeyRef, isCoarse, canvas } = deps
  const { renderer, scene, camera, planes, shared, setCam, setSize } = sc
  const { bindPlane, drainUploads, prefetch, setHover } = tex
  const { applyLayout, startViewTransition } = choreo
  const wrapCoord = wrapCoordOf
  let raf = 0
  let firstFrames = 3 // texture fades need a few frames even if static
  let lastPrefetch = 0
  let lastScrollActivity = performance.now()
  // ── RP direct-input scroll stack ──────────────────────────────
  // 1:1 replication of RP's model — the wall does NOT read page scroll.
  //   input (wheel/drag) → jRaw (units, ±~0.5/notch)  --debounce 150ms→ 0
  //   per frame: A ← damp(A, jRaw, .05)  (~330ms attack/release)
  //   wallY += A×UNIT px · uSpeed = 2.5×A×UNIT px · breathing always on
  // Displacement and curvature share A → the glide and the drum-wrap
  // decay on the SAME curve (the signature "butter" feel).
  const UNIT = () => layoutRef.current.colW / 1.2 // px per RP unit
  let jRaw = 0
  let A = 0 // damped velocity in RP units
  let jTimer = 0 // 150ms quiet → jRaw = 0
  let lastT = performance.now()

    const raycaster = new THREE.Raycaster()
    const ndc = new THREE.Vector2()
    const pointerNdc = new THREE.Vector2(-2, -2)
    let pointerInside = false
    let pointerMoved = false // hover raycast only runs on pointer movement
    let pendingKey: string | null = null
    let pendingMesh: THREE.Mesh | null = null
    let pendingCount = 0

    const pickPlane = (ndcVec: THREE.Vector2) => {
      raycaster.setFromCamera(ndcVec, camera)
      const hits = raycaster.intersectObjects(planes, false)
      const hit = hits.find(
        (h) =>
          (h.object as THREE.Mesh).visible &&
          ((h.object as THREE.Mesh).material as THREE.MeshBasicMaterial)
            .opacity > 0.5,
      )
      if (!hit) return null
      const wp = hit.object.userData.wp as WallPhoto ?? null
      return wp ? { wp, mesh: hit.object as THREE.Mesh } : null
    }

    const hitAt = (clientX: number, clientY: number) => {
      ndc.x = (clientX / window.innerWidth) * 2 - 1
      ndc.y = -(clientY / window.innerHeight) * 2 + 1
      return pickPlane(ndc)
    }

    const onMove = (e: PointerEvent) => {
      pointerInside = true
      pointerMoved = true // raycast only when the pointer actually moved
      pointerNdc.set(
        (e.clientX / window.innerWidth) * 2 - 1,
        -(e.clientY / window.innerHeight) * 2 + 1,
      )
    }
    const onLeave = () => {
      pointerInside = false
    }
    const onClick = (e: PointerEvent) => {
      if (!activeRef.current || hiddenGlideRef.current || S.flying) return
      const hit = hitAt(e.clientX, e.clientY)
      if (!hit) {
        if (isCoarse) setHover(null, null)
        return
      }
      if (isCoarse) {
        // first tap → melt + panel (the melt is the tap feedback);
        // second tap on the same photo → open the series deep-linked to it
        if (hit.wp.photo.thumb === hoveredKeyRef.current)
          cbRef.current.onPick(hit.wp)
        else setHover(hit.mesh, hit.wp.photo.thumb)
      } else {
        cbRef.current.onPick(hit.wp)
      }
    }
    canvas.addEventListener("pointermove", onMove)
    canvas.addEventListener("pointerleave", onLeave)
    canvas.addEventListener("click", onClick)
    const onResize = () => {
      const w = window.innerWidth
      const h = window.innerHeight
      renderer.setSize(w, h)
      setCam(w, h)
      applyLayout(w, h)
    }
    window.addEventListener("resize", onResize)

    // ── render loop ───────────────────────────────────────────────────
    // photo at a conveyor cursor (forward or negative/backward): reshuffles
    // the lap deterministically when the cursor crosses into a new one —
    // the one shared shape behind every wrap rebind (was triplicated)
    const photoAt = (idx: number) => {
      const lap = Math.floor(idx / S.N)
      if (lap !== S.lastLap) {
        S.lastLap = lap
        S.seq = shuffled(S.poolArr, WALL_SEED + lap * 7919)
      }
      return S.seq[((idx % S.N) + S.N) % S.N]
    }

    // conveyor ADVANCE (shared by the list + overview wrap paths): the
    // plane that scrolled off re-enters carrying the NEXT photo, and the
    // odometer reads the new conveyor head
    const advance = (mesh: THREE.Mesh) => {
      bindPlane(mesh, photoAt(S.nextIdx))
      S.nextIdx++
      S.dirty = true
      cbRef.current.onSeq((((S.nextIdx % S.N) + S.N) % S.N) + 1)
    }

    const feed = (j: number) => {
      S.introLocked = false // user input = live conveyor, lock's job is done
      // a hidden info-exit glide must never be cancelled by input — the
      // chrome restore depends on its onComplete (input is dead while the
      // wall is invisible anyway)
      if (hiddenGlideRef.current) return
      // view transitions / requeues own the choreography — input waits
      if (S.viewTrans || S.requeuing) return
      killResetTween(S) // user input cancels any reset glide
      jRaw = j
      if (jTimer) window.clearTimeout(jTimer)
      // RP: 150ms without input → velocity source is zero (A then decays)
      jTimer = window.setTimeout(() => {
        jRaw = 0
        jTimer = 0
      }, 150)
    }
    const onWheel = (e: WheelEvent) => {
      if (!activeRef.current) return
      // normalize-wheel semantics: pixelY; line mode ≈ ×16, page ≈ viewport
      const px =
        e.deltaMode === 1
          ? e.deltaY * 16
          : e.deltaMode === 2
            ? e.deltaY * window.innerHeight
            : e.deltaY
      feed(0.005 * px)
    }
    // touch drag: sustained velocity ∝ drag offset (RP onDrag ×1.7, mobile
    // clamp ±0.15). Natural direction: drag up → view photos below.
    let dragId: number | null = null
    let dragY0 = 0
    const onDragDown = (e: PointerEvent) => {
      if (!activeRef.current || e.pointerType === "mouse") return
      dragId = e.pointerId
      dragY0 = e.clientY
    }
    const onDragMove = (e: PointerEvent) => {
      if (dragId !== e.pointerId) return
      const dy = e.clientY - dragY0
      feed(Math.max(-0.15, Math.min(0.15, (-dy / window.innerHeight) * 1.7)))
    }
    const onDragUp = () => {
      dragId = null
    }
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const now = performance.now()
      const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000))
      lastT = now
      const L = layoutRef.current
      const lm = listModeRef.current
      // activation edge (re-entering from hidden: project/info). The
      // virtual position resets; entering straight INTO list replays the
      // shortened fly-in (skip the overview pass — RP activation).
      // Skipped while an info-exit glide owns the position.
      // Activation + mode edges are DEFERRED while a flight (or its yoyo
      // reverse) owns the planes — the close swap flips active/mode while
      // unfly is still S.flying home; the edge re-fires the tick after
      // `S.flying` releases and consumes `S.returnedFromProject`.
      if (!S.flying) {
        if (activeRef.current && !S.wasActive && !hiddenGlideRef.current) {
          A = 0
          jRaw = 0
          S.suppressWrap = 3
          if (S.returnedFromProject) {
            // the wall just re-formed AS-WAS (RP yoyo) — keep the conveyor
            // position (RP's shared scroll was glided to 0 during close; our
            // as-was return is the same "back where you left it" read) and
            // resync the footer odometer to the live lap position
            S.returnedFromProject = false
            cbRef.current.onSeq((((S.nextIdx % S.N) + S.N) % S.N) + 1)
          } else if (lm && !S.viewTrans) {
            S.wallX = 0
            startViewTransition(true, true)
          } else if (!lm) {
            S.wallY = 0
          }
        }
        S.wasActive = activeRef.current
        // layout-mode edge while live (overview ↔ list route change) → the
        // full RP one-clock choreography (nearest-edge exits → right-park
        // revival fly-in). No !S.viewTrans
        // guard: an edge DURING a transition supersedes it (startView-
        // Transition kills the in-flight one first and absorbs any pending
        // pool) — the old guard swallowed the edge but still flipped
        // S.wasListMode, stranding the wall in the wrong content.
        if (lm !== S.wasListMode && activeRef.current) startViewTransition(lm)
        S.wasListMode = lm
      }
      // bend axis follows the layout (transitions set it at fly-in; deep
      // links / seeded mounts never run one, so sync it here too)
      if (!S.viewTrans) shared.uAxis.value = lm ? 1 : 0
      // mount-into-list fly-in (gallery remounts on project visits, so the
      // activation edge cannot cover it — seedRow flagged it)
      if (
        S.pendingListEnter &&
        lm &&
        S.listSlots.length &&
        activeRef.current &&
        !S.viewTrans
      ) {
        S.pendingListEnter = false
        startViewTransition(true, true)
      }
      // remount-into-overview fly-in (project close: the gallery unmounted
      // and re-seeded — the curtain is long gone, seedPool parked the
      // lattice at +1.2vw for RP's return-visit activation entrance)
      if (S.pendingOverviewEnter && !lm && activeRef.current && !S.viewTrans) {
        S.pendingOverviewEnter = false
        S.wallY = 0
        startViewTransition(false, true)
      }
      // damp per RP: per-frame 1-exp(-0.05) at 60fps → rate 3/s
      A += (jRaw - A) * (1 - Math.exp(-3 * dt))
      const unit = UNIT()
      // axis swap: list drives S.wallX (scroll-down pushes the strip LEFT,
      // natural), overview keeps S.wallY — same damped velocity field A,
      // same input pipeline. Frozen during view transitions (GSAP owns
      // the transforms; input is dead at feed()).
      if (!S.viewTrans && !S.requeuing) {
        if (lm) S.wallX -= A * unit * dt * 60
        else S.wallY += A * unit * dt * 60
      }
      const s = ((S.wallY % L.cycleH) + L.cycleH) % L.cycleH
      // shared uniforms — bend & breathing (1:1 constants from RP source)
      shared.uTime.value = now / 1000
      shared.uSpeed.value = 2.5 * A * unit
      shared.uBreath.value = activeRef.current
        ? 0.027 * unit * S.breathState.v
        : 0
      if (S.suppressWrap > 0) S.suppressWrap--
      const scrolling = Math.abs(A) > 0.003 || jRaw !== 0
      if (scrolling) lastScrollActivity = now
      const recentlyScrolled = now - lastScrollActivity < 250 || firstFrames > 0
      // GPU uploads: throttled to 1/frame while scrolling, 2/frame at rest
      drainUploads(recentlyScrolled)
      // RP: |velocity| > 0.1 auto-cancels hover selection — the photo
      // un-melts while the wall glides (RP: b(-1))
      if (Math.abs(A) > 0.1 && hoveredKeyRef.current !== null)
        setHover(null, null)

      // idle early-out (perf): when the gallery is INACTIVE, nothing
      // changed since the last render (S.dirty), the boot fades are done
      // (firstFrames/S.transitioning) and no wave owns the planes — the
      // whole SLOT_COUNT-plane math loop is skipped, not just the render.
      // Everything that must keep draining while hidden stays OUTSIDE
      // this gate: upload-queue drain, hover reset, prefetch, the
      // activation/mode-edge checks above (they all require active /
      // S.dirty anyway). A decaying A (post-deactivation glide) keeps the
      // loop alive: moving planes re-S.dirty every frame until the
      // damped velocity settles; S.bootParked forces the loop (it sets
      // S.dirty) so the parked stack never freezes mid-intro.
      const idleHidden =
        !activeRef.current &&
        !S.dirty &&
        firstFrames === 0 &&
        S.transitioning === 0 &&
        !S.viewTrans &&
        !S.requeuing &&
        !S.flying // the flight/reverse must render even with active=false
      if (!idleHidden) {
        for (const mesh of planes) {
          const i = mesh.userData.slot as number
          if (S.viewTrans || S.requeuing || S.bootParked || S.flying) {
            // transition/requeue tweens own transforms AND visibility (the
            // membership flags below only settle at completion — checking
            // them mid-transition hid every plane through an overview→list
            // switch and nothing re-showed them: the "list has no images"
            // bug). NaN sentinels force the wrap detection to re-capture
            // cleanly when layout resumes (NaN never compares true → no
            // phantom rebind)
            mesh.userData.lastX = NaN
            mesh.userData.lastY = NaN
            S.dirty = true
            continue
          }
          // responsive: overview hides planes beyond the lattice count;
          // list membership is the roster flag (requeue swaps carriers in)
          if (lm ? !mesh.userData.inRow : i >= L.count) {
            if (mesh.visible) mesh.visible = false
            continue
          }
          if (lm) {
            // ── LIST: horizontal filmstrip row (y=0, z=0, slot sizes) ──
            const slot = S.listSlots[mesh.userData.rowIdx as number ?? i]
            if (!slot) continue
            const x = wrapCoord(slot.x + S.wallX, S.listTW / 2, S.listTW)
            const lastX = mesh.userData.lastX as number
            // horizontal conveyor: a plane that jumped right→entered from
            // the right edge carries the NEXT photo; jumped left→entered
            // from the left edge pulls the PREVIOUS photo (bidirectional)
            if (
              activeRef.current &&
              S.suppressWrap === 0 &&
              x - lastX > S.listTW * 0.5
            ) {
              advance(mesh)
            } else if (
              activeRef.current &&
              S.suppressWrap === 0 &&
              x - lastX < -S.listTW * 0.5
            ) {
              const k = S.prevIdx
              bindPlane(mesh, photoAt(k))
              S.prevIdx--
              S.dirty = true
              cbRef.current.onSeq((((k % S.N) + S.N) % S.N) + 1)
            }
            mesh.userData.lastX = x
            if (
              mesh.position.x !== x ||
              mesh.position.y !== 0 ||
              mesh.position.z !== 0 ||
              mesh.scale.x !== slot.w ||
              mesh.scale.y !== slot.h
            ) {
              mesh.position.set(x, 0, 0)
              setSize(mesh, slot.w, slot.h)
              S.dirty = true
            }
            continue
          }

          // ── OVERVIEW: vertical conveyor (collage lattice) ──
          const sl = L.slots[i]
          // y0/depth precomputed by computeLayout (row baseline + stagger /
          // curve + z-jitter) — no per-frame lattice math here
          let y = sl.y0 - s
          y = wrapCoord(y, L.cycleH / 2, L.cycleH)

          // conveyor rebind: plane scrolled off the top re-enters at the
          // bottom carrying the NEXT photo from the lap sequence.
          // Skipped while hidden (list/info).
          const lastY = mesh.userData.lastY as number
          if (
            activeRef.current &&
            S.suppressWrap === 0 &&
            y - lastY > L.cycleH * 0.5
          ) {
            advance(mesh)
          }
          mesh.userData.lastY = y

          const py = sl.x
          const arv = mesh.userData.ar as number
          // boundW is pure per-slot math — cached at bind time (invalidated
          // on relayout / slot reassignment); compute lazily as a fallback
          let psx = mesh.userData.bw as number | undefined
          if (psx === undefined) {
            psx = mesh.userData.bw = boundW(sl.w, arv, L.pitch)
          }
          const psy = psx / arv
          const pz = sl.depth
          if (
            mesh.position.x !== py ||
            mesh.position.y !== y ||
            mesh.position.z !== pz ||
            mesh.scale.x !== psx ||
            mesh.scale.y !== psy
          ) {
            mesh.position.set(py, y, pz)
            setSize(mesh, psx, psy)
            S.dirty = true
          }
        }
      }

      // breathing keeps the live wall rendering every frame; when the
      // wall is hidden (list/info) we only render on real changes
      // (S.dirty was never cleared before — the gate's documented intent
      // only holds if the render CONSUMES the flag)
      if (activeRef.current || S.dirty || firstFrames > 0 || S.transitioning > 0) {
        if (firstFrames > 0) firstFrames--
        renderer.render(scene, camera)
        S.dirty = false
      }

      // hover: card stays while the cursor is on the canvas; null hits
      // (seams) are ignored — only leaving the canvas clears it.
      // Raycast only when the pointer moved (planes also move under a
      // still cursor while scrolling — covered by `S.dirty` below)
      interface HoverCand {
        key: string
        mesh: THREE.Mesh
      }
      let candidate: HoverCand | null = null
      if (!activeRef.current || S.viewTrans || S.requeuing || S.flying) {
        setHover(null, null, true) // view transitions reset presentation
      } else if (pointerInside && pointerMoved) {
        pointerMoved = false
        const hit = pickPlane(pointerNdc)
        if (hit) candidate = { key: hit.wp.photo.thumb, mesh: hit.mesh }
      }
      if (!pointerInside && !isCoarse) {
        setHover(null, null)
      } else if (candidate !== null) {
        if (candidate.key === pendingKey) pendingCount++
        else {
          pendingKey = candidate.key
          pendingCount = 1
        }
        pendingMesh = candidate.mesh
        if (pendingCount >= HOVER_HOLD) setHover(pendingMesh, pendingKey)
      }

      // prefetch check once per second of runtime (cheap; keeps the wrap
      // window warm without doing map lookups every frame)
      if (performance.now() - lastPrefetch > 1000) {
        lastPrefetch = performance.now()
        prefetch()
      }
    }
  return {
    start: () => {
      canvas.addEventListener("pointermove", onMove)
      canvas.addEventListener("pointerleave", onLeave)
      canvas.addEventListener("click", onClick)
      window.addEventListener("resize", onResize)
      window.addEventListener("wheel", onWheel, { passive: true })
      window.addEventListener("pointerdown", onDragDown, { passive: true })
      window.addEventListener("pointermove", onDragMove, { passive: true })
      window.addEventListener("pointerup", onDragUp, { passive: true })
      window.addEventListener("pointercancel", onDragUp, { passive: true })
      raf = requestAnimationFrame(tick)
    },
    stop: () => {
      cancelAnimationFrame(raf)
      window.removeEventListener("resize", onResize)
      window.removeEventListener("wheel", onWheel)
      window.removeEventListener("pointerdown", onDragDown)
      window.removeEventListener("pointermove", onDragMove)
      window.removeEventListener("pointerup", onDragUp)
      window.removeEventListener("pointercancel", onDragUp)
      canvas.removeEventListener("pointermove", onMove)
      canvas.removeEventListener("pointerleave", onLeave)
      canvas.removeEventListener("click", onClick)
      if (jTimer) window.clearTimeout(jTimer)
    },
  }
}
