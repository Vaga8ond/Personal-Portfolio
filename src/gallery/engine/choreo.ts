import * as THREE from "three"
import gsap from "gsap"
import { shuffled } from "../../shared"
import type { WallPhoto } from "../../shared"
import { WALL_SEED, INTRO_EXPLODE, bootFlags } from "../../gallery-flags"
import { classifyRoster } from "../roster"
import { GAP, SIDE_MARGIN, SLOT_COUNT, boundW, computeLayout, ncolsFor, stripW } from "../layout"
import { unisOf } from "../shaders"
import { killResetTween, type Clock, type EngineDeps, type EngineState, type WaveTarget } from "./types"
import type { SceneSystem } from "./scene"
import type { TextureSystem } from "./textures"

export interface ChoreoSystem {
  applyLayout: (w: number, h: number) => void
  seedPool: () => void
  seedRow: () => void
  requeue: () => void
  setPool: (p: WallPhoto[]) => void
  startViewTransition: (toList: boolean, enterOnly?: boolean, intro?: boolean) => void
  killRequeue: () => void
  killTransition: () => void
  absorbPendingPool: () => void
}

/** Layout application, seeds/parks, the shared wave grammar
 *  (flyTo/flyExits), the filter requeue and the overview↔list view
 *  transition — every GSAP-owned plane-transform choreography. */
export function createChoreo(
  deps: EngineDeps,
  S: EngineState,
  sc: SceneSystem,
  tex: TextureSystem,
): ChoreoSystem {
  const { activeRef, listModeRef, cbRef, layoutRef, onCycleH } = deps
  const { planes, shared, planeKey, nanXY, setSize, parkStack, parkReturnMount } = sc
  const { bindPlane, prefetch, setHover, snapMelt } = tex
  let lastNcols = ncolsFor(window.innerWidth)
  let requeueGen = 0
  let requeueTimer = 0
  let rowSeeded = false // row live once → later pool changes requeue

    const killRequeue = () => {
      if (requeueTimer) {
        window.clearTimeout(requeueTimer)
        requeueTimer = 0
      }
      if (!S.requeuing) return
      S.requeuing = false
      requeueGen++ // stale parks from THIS wave must not fire
      for (const m of planes) {
        gsap.killTweensOf(m.position)
        gsap.killTweensOf(m.scale)
        const mat = m.material as THREE.MeshBasicMaterial
        // opacity fade tweens (RP filter-switch fade-out): kill them too,
        // then restore hygiene — a killed mid-fade leaves a translucent
        // plane forever. ONSCREEN planes keep their partial opacity (a
        // fresh requeue refades from there — continuous, no pop); only
        // parked-invisible planes snap back to opaque 1 so their next
        // reuse renders fully (bindPlane's same-tex path touches nothing)
        gsap.killTweensOf(mat)
        if (!m.visible && mat.opacity !== 1) {
          mat.opacity = 1
          mat.transparent = false
        }
        const unis = unisOf(m)
        gsap.killTweensOf(unis.uResolution.value)
        // ripple breath tween: killed mid-wave it would freeze uAnim at
        // its half-value (planes stuck mid-ripple) — kill AND zero
        gsap.killTweensOf(unis.uAnim)
        unis.uAnim.value = 0
      }
    }
    const killTransition = () => {
      killRequeue()
      for (const m of planes)
        gsap.killTweensOf(m.material as THREE.MeshBasicMaterial)
      S.transitioning = 0
    }

    // ── RP hover liquid-melt (Phase 6) ──────────────────────────
    // uHover ramps 0→1 over 1.2s expo.out on hover, 1→0 on leave — one
    // tween per hovered PLANE (never a broadcast); a kill restarts from
    // the CURRENT mid-value, so re-hovering continues smoothly in either
    // direction. The old hover-dim (0x888888) was removed: the melt IS
    // the hover feedback now.
    // NOTE prefers-reduced-motion: unreachable here in practice — App's
    // useWebGLOk falls back to DOM masonry under reduce — but pinned to 0
    // as belt-and-braces (no melt, panel-only feedback).
    const applyLayout = (w: number, h: number) => {
      // resize mid-requeue: kill the wave and snap to the target layout
      // (spec: never re-fly after a resize)
      if (listModeRef.current && S.requeuing) {
        killRequeue()
        seedRow()
      }
      const changed = ncolsFor(w) !== lastNcols
      lastNcols = ncolsFor(w)
      layoutRef.current = computeLayout(w, h, S.poolArr.length)
      onCycleH(layoutRef.current.cycleH)
      // slot widths / pitch changed → the per-plane boundW cache is stale
      for (const m of planes) m.userData.bw = undefined
      // curtain bend math is normalized by the viewport size in world units
      shared.uViewport.value.x = w
      shared.uViewport.value.y = h
      // crossing a column breakpoint → re-seed (fresh aspect spread + the
      // planes that were hidden beyond the old slot count need binding)
      if (changed) {
        if (listModeRef.current) seedRow()
        else seedPool()
      } else if (listModeRef.current) {
        // resize inside the strip: widths follow the new colW, positions
        // re-place; no wrap-state corruption (re-capture next frames)
        computeListLayout()
        S.suppressWrap = 3
      }
    }

    // (re)bind every active slot from the lap-0 sequence — INSTANT.
    // (The per-cell dissolve was removed in Phase 4: RP's overview has
    // no filter UI, so a cat change here only ever comes from the hash —
    // an instant re-seed is the honest response.)
    // ── RP boot stack (desktop overview intro) ──────────────────
    // During load every photo sits dead-center as a ~150px square
    // (decompiled boot branch: set position (0,0) + scale 150px +
    // uProgress .2, hero renderOrder 1 on top). S.introFlown flips on
    // the first view morph (intro fly-in OR an early route change);
    // S.bootParked gates the tick so it doesn't snap the stack back to
    // the lattice while the loader is up.
    const seedPool = () => {
      killTransition()
      S.viewTrans?.kill()
      S.N = Math.max(1, S.poolArr.length)
      S.seq = shuffled(S.poolArr, WALL_SEED) // lap 0 — matches the preloader's list
      const L = layoutRef.current
      S.nextIdx = L.count
      S.lastLap = 0
      S.suppressWrap = 3 // scroll resets to 0 → ignore the position jump
      S.wallY = 0
      killResetTween(S)
      for (let i = 0; i < SLOT_COUNT; i++) {
        // collage lattice: only `count` slots exist — planes beyond stay
        // hidden (mobile keeps its texture-LRU headroom)
        if (i < L.count) bindPlane(planes[i], S.seq[i % S.N])
        else planes[i].visible = false
      }
      S.rowWp = S.seq.slice(0, L.count)
      planes.forEach((m) => {
        m.userData.inRow = false
        m.userData.rowIdx = undefined
      })
      // desktop overview boot: first load parks the center stack (the
      // intro reveal explodes it); a REMOUNT (project close / reload
      // into #/p/…) takes RP's return-visit branch instead — park at
      // +1.2vw right and let the activation edge fly the wall in. The
      // curtain only fires once per page load (bootFlags, module scope).
      if (INTRO_EXPLODE && !S.introFlown && !listModeRef.current) {
        if (bootFlags.curtainFlown) {
          parkReturnMount()
          S.pendingOverviewEnter = true
        } else {
          parkStack()
        }
      }
      prefetch()
      cbRef.current.onSeq(1)
      cbRef.current.onResetScroll?.()
    }

    // ── list (filmstrip) layout — one horizontal row, same planes ────
    // Slot i's center: leftEdge + w/2 + Σ widths[0..i-1] + GAP·i (RP
    // cumulative). Slot SIZES are layout constants — a wrap rebind swaps
    // the texture and CoverUV crops it into the existing plane size, so
    // the big–small rhythm and spacing never re-place the row.
    // Size rule (RP): landscape (ar ≥ 1.1) → colW×0.96, row-shaped →
    // colW×0.77 (colW = unit, already PHOTO_SCALEd); height = width/ar;
    // every photo shares the y=0 center line.
    // one strip slot: center x + cover-fit w/h on the y=0 center line
    interface ListSlot {
      x: number
      w: number
      h: number
    }
    // the strip geometry itself, from a photo list (shared by the live
    // layout and the requeue's target row — ONE cumulative-widths loop).
    // Sizes come from the photo DEFINING the slot (S.rowWp — set at seed /
    // requeue; frozen through wraps so slot geometry never moves under a
    // conveyor rebind).
    const stripSlots = (photos: (WallPhoto | null)[]): WaveTarget[] => {
      const L = layoutRef.current
      const left = -window.innerWidth / 2 + SIDE_MARGIN
      let sum = 0
      const out: WaveTarget[] = []
      for (let i = 0; i < photos.length; i++) {
        const wpt = photos[i] ?? null
        const ar = wpt ? wpt.photo.w / wpt.photo.h : 1
        const w = stripW(ar, L.colW)
        out.push({
          wp: wpt as WallPhoto,
          x: left + w / 2 + sum + GAP * i,
          w,
          h: w / ar,
        })
        sum += w
      }
      S.listTW = sum + GAP * photos.length
      return out
    }
    const computeListLayout = () => {
      S.listSlots = stripSlots(S.rowWp.slice(0, layoutRef.current.count))
    }
    // list-mode seed: build a fresh strip roster from the lap-0
    // sequence, reset cursors + virtual position. Runs on first mount
    // into list, deep links, resize-snaps and breakpoint changes —
    // NEVER for a filter switch (that is the requeue below).
    const seedRow = () => {
      killTransition()
      S.viewTrans?.kill()
      const firstBuild = !rowSeeded
      S.N = Math.max(1, S.poolArr.length)
      S.seq = shuffled(S.poolArr, WALL_SEED)
      S.lastLap = 0
      S.suppressWrap = 3
      const count = layoutRef.current.count
      S.rowPlanes = planes.slice(0, count)
      S.rowWp = []
      planes.forEach((m) => {
        m.userData.inRow = false
        m.userData.rowIdx = undefined
      })
      for (let i = 0; i < count; i++) {
        const wp = S.seq[i % S.N]
        S.rowWp.push(wp)
        S.rowPlanes[i].userData.inRow = true
        S.rowPlanes[i].userData.rowIdx = i
        bindPlane(S.rowPlanes[i], wp)
      }
      S.nextIdx = count
      S.prevIdx = -1
      S.wallX = 0
      rowSeeded = true
      computeListLayout()
      prefetch()
      cbRef.current.onSeq(1)
      // fresh mount INTO list (deep link / back from project): the gallery
      // remounts, so no activation edge will fire — flag the shortened
      // enter-only fly-in for the tick loop (RP activation behavior)
      if (firstBuild) {
        S.pendingListEnter = true
        // …and PLACE the row where the reveal will find it. Planes are
        // born at position (0,0,0) — screen CENTER — and bindPlane never
        // touches position, so without this the enter morph unfolds the
        // strip out of a centered stack (the #/list-refresh display bug:
        // curtain lifts → ONE stacked photo → planes fan out for 1.4s).
        //   curtain still up (fresh load): park AT the slots — the
        //     curtain fade is the whole reveal (RP non-home boot);
        //   curtain long gone (project-close remount): park at +vw so
        //     the morph flies the strip in (RP return-visit activation,
        //     same entrant park the engine's restoreFromInfo uses for list).
        for (let i = 0; i < count; i++) {
          const m = S.rowPlanes[i]
          const s = S.listSlots[i]
          setSize(m, s.w, s.h)
          m.position.set(bootFlags.curtainFlown ? window.innerWidth : s.x, 0, 0)
          m.userData.lastX = NaN
        }
      }
    }

    // ── shared wave grammar (requeue + view transition) ──────────────
    // Both waves speak RP's ONE-clock grammar (decompiled lazy816.js —
    // full rationale banners at each call site). These helpers are the
    // single implementation of the three blocks the waves used to
    // duplicate: the roster classifier, the position/scale/uResolution
    // flight triple, and the exits + offscreen-probe + entrant-revival
    // block. The waves differ ONLY in parameters (delays, hero clocks,
    // full rationale banners at each call site). These helpers are the
    // single implementation of the three blocks the waves used to
    // duplicate: the roster classifier, the position/scale/uResolution
    // flight triple, and the exits + offscreen-probe + entrant-revival
    // block. The waves differ ONLY in parameters (delays, hero clocks,
    // tracking), never in grammar — parameterize, never erase.
    const RP_DUR = 1.4
    const RP_EASE = "power3.inOut"
    // RP chains scale/uResolution AFTER position (timeline "<" +
    // per-tween delay), each 0.618s = gsap's global 1/φ default — the
    // CoverUV reframe TRAILS the position landing
    const RP_SUB_DUR = 0.618
    const ck = (dur: number, delay: number, ease?: string): Clock => ({
      dur,
      delay,
      ease,
    })
    // (b) flight triple — position on the wave clock, then the chained
    // scale/uResolution clocks. `xOnly` animates x alone (entrant
    // flights start from the y=z=0 right-edge park — position was
    // preset). `track` collects tweens for a wave's kill() (view
    // transition); null = untracked (requeue waves die by generation
    // counter + killTweensOf).
    const flyTo = (
      track: gsap.core.Tween[] | null,
      m: THREE.Mesh,
      t: WaveTarget,
      pos: Clock & { xOnly?: boolean },
      size: Clock,
      res: Clock,
    ) => {
      const posTween = gsap.to(
        m.position,
        pos.xOnly
          ? { x: t.x, duration: pos.dur, ease: RP_EASE, delay: pos.delay }
          : {
              x: t.x,
              y: t.y ?? 0,
              z: t.z ?? 0,
              duration: pos.dur,
              ease: RP_EASE,
              delay: pos.delay,
            },
      )
      const sizeTween = gsap.to(m.scale, {
        x: t.w,
        y: t.h,
        duration: size.dur,
        ease: size.ease ?? RP_EASE,
        delay: size.delay,
      })
      const resTween = gsap.to(unisOf(m).uResolution.value, {
        x: t.w,
        y: t.h,
        duration: res.dur,
        ease: res.ease ?? RP_EASE,
        delay: res.delay,
      })
      if (track) track.push(posTween, sizeTween, resTween)
    }

    // (c) exits + offscreen probe + entrant revival. Leavers AND
    // borrowed carriers share the leaver flight — nearest edge by x
    // sign (RP: `x<=0 ? -I.width : I.width`), immediate, one clock.
    // Borrowed carriers carry an OFFSCREEN PROBE: the moment a carrier
    // passes fully invisible (center beyond the screen edge by half
    // its width), its exit freezes, it teleports to the RIGHT-edge
    // park (+vw — RP's universal entrant start; the teleport happens
    // while invisible, zero artifact risk), rebinds instantly opaque,
    // and flies to its slot with ALL remaining time — same path, same
    // easing, same ~1.9s landing as RP's parked-mesh entrants. `alive`
    // guards stale callbacks (requeue generation counter / VT killed
    // flag). `exitClearsRow`: requeue leavers drop inRow/rowIdx;
    // view-transition ownership was settled at wave start. `enterFull`:
    // view-transition entrants fly the full x/y/z triple (overview
    // morph), requeue entrants x-only (strip center line).
    const flyExits = (o: {
      nonSurvivors: THREE.Mesh[]
      newRoster: (THREE.Mesh | null)[]
      usedT: Set<number>
      targetAt: (ti: number) => WaveTarget
      moveDelay: number
      sDel: number
      rDel: number
      alive: () => boolean
      track: gsap.core.Tween[] | null
      exitClearsRow: boolean
      enterFull: boolean
    }) => {
      const vw = window.innerWidth
      const waveT0 = performance.now() / 1000
      const enterAt = (m: THREE.Mesh, ti: number) => {
        if (!o.alive()) return // superseded — new wave owns m
        const t = o.targetAt(ti)
        m.position.set(vw, 0, 0) // RP's universal entrant park (+I.width)
        bindPlane(m, t.wp, true) // offscreen: instant opaque rebind
        m.visible = true
        const elapsed = performance.now() / 1000 - waveT0
        // land with everyone: moveDelay + RP_DUR from wave start; chained
        // clocks absolute when still in the future, ASAP once passed
        // (the plane was invisible)
        flyTo(
          o.track,
          m,
          t,
          {
            dur: Math.max(0.35, o.moveDelay + RP_DUR - elapsed),
            delay: 0,
            xOnly: !o.enterFull,
          },
          ck(RP_SUB_DUR, Math.max(0.05, o.sDel - elapsed)),
          ck(RP_SUB_DUR, Math.max(0.1, o.rDel - elapsed)),
        )
      }
      for (const m of o.nonSurvivors) {
        const dir = m.position.x <= 0 ? -1 : 1
        const ti = o.newRoster.indexOf(m)
        const borrowedEnterer = ti >= 0 && !o.usedT.has(ti)
        // fully-invisible threshold: near edge past the screen edge
        const offAt = dir * (vw / 2 + Math.abs(m.scale.x) / 2 + 4)
        const state = { crossed: false }
        const tw = gsap.to(m.position, {
          x: dir * vw, // RP: ±I.width (the edge — no 1.5× overshoot)
          duration: RP_DUR,
          ease: RP_EASE,
          onComplete: () => {
            if (!o.alive()) return
            if (borrowedEnterer) {
              // belt: the target lies beyond the threshold, so the
              // probe always fires first — kept for safety only
              if (!state.crossed) enterAt(m, ti)
              return
            }
            if (o.exitClearsRow) {
              m.userData.inRow = false
              m.userData.rowIdx = undefined
            }
            m.visible = false
            snapMelt(m) // never flash a melted edge (spec §5)
            m.position.x = vw // RP parks hidden photos at the right
            // edge — the next wave's entrants all emerge from the right
          },
        })
        tw.eventCallback("onUpdate", () => {
          if (!borrowedEnterer || state.crossed) return
          if (dir * m.position.x < dir * offAt) return // still partly visible
          state.crossed = true
          tw.kill() // freeze the exit at the invisible threshold
          enterAt(m, ti)
        })
        if (o.track) o.track.push(tw)
      }
    }

    // ── Phase 4: filter requeue — RP's DECOMPILED list-switch grammar ──
    // (lazy816.js “function w”, verified 2026-08-18): ONE clock — every
    // flight 1.4s power3.inOut. Leavers fly to the nearest edge
    // (±I.width) immediately, then hide and park at the RIGHT edge;
    // kept photos and entrants move on the same clock +0.5s; entrants
    // revive fully opaque at the right-edge park (all fly in right→
    // left). No ripple, no stagger, no fade, no grow — none in source.
    // Groups are classified by stable photo key (thumb), never by slot
    // index. Plane-pool artifact: the row uses every plane on desktop,
    // so entrants re-purpose ex-leaver planes — their exit carries an
    // offscreen probe: rebind the instant they turn invisible, teleport
    // to the right-edge park, fly the remaining clock (~1.9s landing).
    const requeue = () => {
      killRequeue()
      S.viewTrans?.kill()
      S.wasListMode = true // absorb a simultaneous mode edge (cat+list hash)
      const myGen = ++requeueGen
      const L = layoutRef.current
      const vw = window.innerWidth
      const count = L.count
      S.N = Math.max(1, S.poolArr.length)
      S.seq = shuffled(S.poolArr, WALL_SEED) // the NEW filter's lap-0 order
      S.lastLap = 0
      S.suppressWrap = 3
      // hand any live hover melt back; RP's filter switch has no
      // hover-specific delay — the kept-clock +0.5s is flat
      setHover(null, null)

      // target row: cumulative widths, 0.96/0.77 size rhythm (Phase 3 §2)
      // — same stripSlots math the live layout uses, so wave targets and
      // the tick's exact-slot writes can never diverge
      const targets = stripSlots(
        Array.from({ length: count }, (_, i) => S.seq[i % S.N]),
      )

      // classify the CURRENT roster by photo key (mid-flight states
      // classify against the target — rapid clicks converge); carriers:
      // hidden surplus NON-ROW planes first, then re-purposed ex-leavers
      const { usedT, newRoster, nonSurvivors, rePurposed } = classifyRoster(
        S.rowPlanes,
        planeKey,
        targets.map((t) => t.wp.photo.thumb),
        planes.filter((m) => !S.rowPlanes.includes(m) && !m.visible),
      )

      // ── RP filter-switch grammar (DECOMPILED from richardprescott.com
      // lazy816.js “function w”, 2026-08-18 — supersedes both the earlier
      // crossfire design AND the fade design): ONE clock — every flight
      // is 1.4s power3.inOut, no stagger, no ripple, no grow, no fade.
      // Leavers fly to the nearest horizontal edge (±I.width = ±vw)
      // IMMEDIATELY, then hide and park at the RIGHT edge. Kept photos
      // AND entrants move on the same clock delayed 0.5s (RP:
      // `-1!==v ? .5 : 0`); entrants revive fully opaque at the RIGHT-
      // edge park (RP parks every hidden photo at +I.width) — all of
      // them fly in right→left with the conveyor. Everything lands
      // together at ~1.9s. Plane-pool probe: borrowed carriers rebind
      // the instant they pass fully offscreen (flyExits), so their
      // entry keeps the longest possible flight.
      const MOVE_DELAY = 0.5 // RP: `-1!==v ? .5 : 0`
      const S_DEL = MOVE_DELAY + 0.5 // scale @1.0
      const R_DEL = MOVE_DELAY + 1.0 // uResolution @1.5
      newRoster.forEach((m, ti) => {
        if (!m) return
        const t = targets[ti]
        m.userData.inRow = true
        m.userData.rowIdx = ti
        if (usedT.has(ti)) {
          // survivor: slide to the closing-rank slot on the kept clock
          // (scale/uResolution ride the same clock — CoverUV reframes)
          m.visible = true // parked leavers reclassified as survivors
          flyTo(
            null,
            m,
            t,
            ck(RP_DUR, MOVE_DELAY),
            ck(RP_SUB_DUR, S_DEL),
            ck(RP_SUB_DUR, R_DEL),
          )
        } else {
          // entrant: RP parks EVERY hidden photo at the right edge
          // (+I.width) — entrants always fly in right→left with the
          // conveyor, never alternating sides. Borrowed carriers are
          // ONSCREEN (desktop: the row uses every plane but one): the
          // offscreen probe on their exit flight (flyExits) owns their
          // park+rebind+entry. RP has one mesh per photo, parked and
          // waiting — no borrowing, no probe needed there.
          const borrowed = rePurposed.includes(m)
          if (!borrowed) {
            // idle carrier: park at the right edge NOW (it is invisible),
            // rebind instantly opaque, revive, fly on the kept clock —
            // RP's exact `visible=true, uOpacity=1` + delayed flight.
            // Scale/uResolution keep their OLD values until the chained
            // clocks (RP parks hidden photos with their last size)
            m.position.set(vw, 0, 0)
            bindPlane(m, t.wp, true)
            m.visible = true
            flyTo(
              null,
              m,
              t,
              { ...ck(RP_DUR, MOVE_DELAY), xOnly: true },
              ck(RP_SUB_DUR, S_DEL),
              ck(RP_SUB_DUR, R_DEL),
            )
          }
          // borrowed: nothing to schedule here — the probe below owns it
        }
      })
      // exits + offscreen probe: leavers AND borrowed carriers share the
      // leaver flight (grammar + rationale on flyExits)
      flyExits({
        nonSurvivors,
        newRoster,
        usedT,
        targetAt: (ti) => targets[ti],
        moveDelay: MOVE_DELAY,
        sDel: S_DEL,
        rDel: R_DEL,
        alive: () => requeueGen === myGen,
        track: null,
        exitClearsRow: true,
        enterFull: false,
      })
      S.rowPlanes = newRoster.filter((m): m is THREE.Mesh => !!m)
      S.rowWp = targets.map((t) => t.wp)
      S.requeuing = true
      requeueTimer = window.setTimeout(
        () => {
          requeueTimer = 0
          S.requeuing = false
          // wrap bookkeeping continues from the new row's tail
          S.wallX = 0
          S.nextIdx = count
          S.prevIdx = -1
          S.suppressWrap = 3
          computeListLayout()
          planes.forEach(nanXY)
          cbRef.current.onSeq(1)
        },
        // resume after the trailing uResolution clock too (exact-slot
        // writes would otherwise snap the mid-tween CoverUV reframe)
        (Math.max(MOVE_DELAY + RP_DUR, R_DEL + RP_SUB_DUR) + 0.12) * 1000,
      )
    }
    const setPool = (p: WallPhoto[]) => {
      // a flight (or its reverse) owns the plane transforms — a reseed now
      // would teleport mid-flight planes (the project route's cat=all pool
      // flip lands the same tick as the pick). Park it; unfly's completion
      // absorbs it once the wall has re-formed.
      if (S.flying) {
        S.pendingPool = p
        return
      }
      // cat+mode change in the same hash (e.g. #/street/list → #/): the
      // pool effect fires with listModeRef ALREADY flipped, so seeding
      // here would instantly rebind every plane mid-list — the visible
      // "闪烁" — before the mode-edge view transition even starts next
      // frame. Defer the handoff: the transition's completion callback
      // re-invokes setPool with the new pool (fly-in rebinds anyway),
      // so textures swap exactly once, inside the choreography.
      const modeEdge =
        listModeRef.current !== S.wasListMode && activeRef.current && !S.viewTrans
      if (modeEdge || S.viewTrans) {
        // transition in flight (launched by this same edge, or a later
        // cat change landed mid-choreography): park the newest pool —
        // the completion callback (or kill) hands it over exactly once
        S.pendingPool = p
        return
      }
      S.poolArr = p
      S.pendingPool = null
      // recompute pitch for the new pool's tallest photo (overview z-fight
      // guard — the "sticky flicker" note) BEFORE re-seeding/requeueing
      applyLayout(window.innerWidth, window.innerHeight)
      if (listModeRef.current) {
        if (rowSeeded)
          requeue() // filter switch in list — spatial requeue
        else seedRow() // first build (mount / deep link)
      } else {
        seedPool() // overview: instant re-seed (dissolve retired)
      }
    }

    // absorb a pool deferred across a mode edge (cat+mode same-hash
    // change) into the CURRENT build — rebinds happen offscreen inside
    // the choreography, never on the settled visible wall (残影 class)
    const absorbPendingPool = () => {
      if (!S.pendingPool) return
      S.poolArr = S.pendingPool
      S.pendingPool = null
      applyLayout(window.innerWidth, window.innerHeight)
    }
    // ── overview ↔ list view transition (RP decompiled choreography —
    // same ONE-clock grammar as the requeue banner above): exits fly to
    // the nearest horizontal edge immediately, entrants revive at the
    // right-edge park and fly in, kept photos follow after a 0.5s flat.
    // On completion the tick loop resumes ownership — fly-in targets
    // equal the layout math exactly, so the handoff is seamless.
    const startViewTransition = (
      toList: boolean,
      enterOnly = false,
      intro = false,
    ) => {
      S.viewTrans?.kill() // supersede any in-flight choreography
      killRequeue() // and any in-flight requeue (mutual supersede)
      S.introFlown = true // the boot stack's wait is over — morph from it
      S.bootParked = false
      const L = layoutRef.current
      const vw = window.innerWidth
      const count = L.count
      const row = planes.slice(0, count)
      const tweens: gsap.core.Tween[] = []
      const timers: number[] = []
      let killed = false
      S.transitioning++
      // absorb a pool deferred across this mode edge NOW (cat+mode in
      // the same hash): the fly-in rebinds to the NEW pool's photos
      // offscreen, in BOTH directions. Deferring the handoff to the
      // completion timer (an earlier fix) rebound every plane AFTER they
      // had settled onscreen — a full-wall texture flash (残影 class).
      absorbPendingPool()
      {
        // lap-0 roster for the DESTINATION view — both directions now:
        // list flies in its strip, overview flies in the (possibly new
        // pool's) lap-0 wall. Fly-outs keep the OLD photos until each
        // plane parks offscreen (crossfire preserved).
        S.N = Math.max(1, S.poolArr.length)
        S.seq = shuffled(S.poolArr, WALL_SEED)
        S.lastLap = 0
        S.nextIdx = count // wrap bookkeeping continues from lap-0's tail
        S.rowWp = Array.from({ length: count }, (_, i) => S.seq[i % S.N])
        if (toList) computeListLayout()
      }

      const finishT = (i: number): WaveTarget => {
        const wp = S.rowWp[i] as WallPhoto
        if (toList) {
          const s = S.listSlots[i]
          return { wp, x: s.x, y: 0, z: 0, w: s.w, h: s.h }
        }
        const sl = L.slots[i]
        // target photo's OWN aspect: the plane rebinds to S.rowWp[i] at its
        // offscreen park — sizing by the OLD photo's ar would leave a
        // scale jump when the tick resumes with the new ar
        const ar = wp ? wp.photo.w / wp.photo.h : 1
        const w = boundW(sl.w, ar, L.pitch)
        return {
          wp,
          x: sl.x,
          // y0/depth are computeLayout-precomputed (row baseline + seeded
          // stagger; curve recede + z jitter) — same values the tick reads
          y: sl.y0,
          z: sl.depth,
          w,
          h: w / ar,
        }
      }

      // ── RP view-switch grammar (DECOMPILED, lazy816.js main effect,
      // verified 2026-08-18): DIRECT SPATIAL MORPH — the same one clock
      // as the filter requeue (RP_DUR/RP_EASE/RP_SUB_DUR, shared). No
      // ripple, no fly-out-and-return, no grow, no stagger: kept photos
      // fly straight from wherever they are to their new slot; hidden
      // entrants revive at the +vw right park and fly in. Position 1.4s
      // power3.inOut, delayed 0.5s entering list only (RP
      // `-1!==v?.5:0`; the activation edge ≈ v:-1 → no delay).
      // scale/uResolution ride SHORTER CHAINED clocks (timeline "<" +
      // per-tween delay): list → position @.5, scale @1.0, uRes @1.5
      // (0.618s = gsap's global 1/φ default); overview → position @0
      // (1.4s), scale @0 (1s), uRes @.5 (0.618s).
      // intro: SEQUENTIAL POP (user-directed) — the hero (= the chip's
      // own photo) emerges first from the center stack, then every plane
      // pops in stack order, one at a time. Only ONE photo is ever in
      // motion, so any residual flicker source can affect at most one
      // photo and is pinpointable. Non-intro switches keep RP's one clock.
      const STAG_INTRO = 0.05
      const myStag = (ti: number) => (intro ? ti * STAG_INTRO : 0)
      const MOVE_DELAY = enterOnly ? 0 : toList ? 0.5 : 0
      const S_DEL = MOVE_DELAY + (toList ? 0.5 : 0)
      const S_DUR = toList ? RP_SUB_DUR : 1
      const R_DEL = MOVE_DELAY + (toList ? 1.0 : 0.5)
      // intro hero chain (RP `l` timeline): the stack's top photo GROWS
      // out of its 150px square on its own clocks — scale .6s sine.inOut
      // @.1, uResolution .618s sine.inOut @.1 — instead of the wall-wide
      // scale clock. Everyone else uses the standard chained clocks.
      const heroS = (m: THREE.Mesh, ti: number) =>
        intro && ti === 0 && m === planes[0]
      const heroSdel = 0.1
      const heroSdur = 0.6
      const heroEase = "sine.inOut"
      // idle z-wave toggles WITH the view (RP uProgress: 0 in list =
      // wave on, .2 in overview = flat; 1s linear)
      tweens.push(
        gsap.to(S.breathState, {
          v: toList ? 1 : 0,
          duration: 1,
          ease: "linear",
        }),
      )
      shared.uAxis.value = toList ? 1 : 0

      // classify EVERY plane by photo key against the destination roster
      // (same classifier as requeue — rapid edges converge). A HIDDEN
      // plane holding a target key counts as a survivor: it morphs in
      // from its +vw park (RP's entrant path, visible false→true).
      // Hidden non-matching planes become idle carriers (idlePool null).
      const { usedT, newRoster, nonSurvivors, rePurposed } = classifyRoster(
        planes,
        planeKey,
        S.rowWp.map((r) => r?.photo.thumb ?? ""),
        null,
      )
      // slot ownership settles NOW (membership checks sleep while the
      // transition runs; the tick that resumes at completion reads
      // these). Surplus planes take overflow slots — overview hides by
      // count, list by the inRow flag
      let overflow = count
      for (const m of planes) {
        const ti = newRoster.indexOf(m)
        m.userData.slot = ti >= 0 ? ti : overflow++
        m.userData.bw = undefined // slot moved → boundW cache is stale
        m.userData.inRow = toList && ti >= 0
        m.userData.rowIdx = ti >= 0 ? ti : undefined
      }

      newRoster.forEach((m, ti) => {
        if (!m) return
        const t = finishT(ti)
        if (usedT.has(ti)) {
          // survivor: fly straight from the current position (onscreen
          // wall photo or +vw park) to the new slot — RP's morph.
          // intro: planes whose texture somehow never landed (4s-cap
          // degrade) do NOT fly (an empty quad would flash) — they hide
          // and let the tick's fill path place them (fills can't flash)
          if (
            intro &&
            (m.userData.want ||
              (m.material as THREE.MeshBasicMaterial).map === null)
          ) {
            m.visible = false
            return
          }
          m.visible = true
          const hero = heroS(m, ti)
          flyTo(
            tweens,
            m,
            t,
            ck(RP_DUR, MOVE_DELAY + myStag(ti)),
            ck(
              hero ? heroSdur : S_DUR,
              (hero ? heroSdel : S_DEL) + myStag(ti),
              hero ? heroEase : undefined,
            ),
            ck(
              RP_SUB_DUR,
              (hero ? heroSdel : R_DEL) + myStag(ti),
              hero ? heroEase : undefined,
            ),
          )
        } else {
          const borrowed = rePurposed.includes(m)
          if (!borrowed) {
            // idle carrier: park at +vw (right, invisible), rebind
            // instantly opaque, revive, morph in — RP's entrant path
            // (full x/y/z triple — overview morphs fly the lattice too)
            m.position.set(vw, 0, 0)
            bindPlane(m, t.wp, true)
            m.visible = true
            const hero = heroS(m, ti)
            flyTo(
              tweens,
              m,
              t,
              ck(RP_DUR, MOVE_DELAY),
              ck(
                hero ? heroSdur : S_DUR,
                hero ? heroSdel : S_DEL,
                hero ? heroEase : undefined,
              ),
              ck(
                RP_SUB_DUR,
                hero ? heroSdel : R_DEL,
                hero ? heroEase : undefined,
              ),
            )
          }
          // borrowed: the offscreen probe below owns park+rebind+entry
        }
      })
      // exits: visible non-matching planes (re-purposed carriers + true
      // leavers) fly to the nearest edge (±vw, RP ±I.width) immediately,
      // one clock — borrowed carriers carry the requeue's offscreen
      // probe (rebind the instant they turn fully invisible). VT
      // entrants fly the FULL x/y/z triple (enterFull) and tweens are
      // tracked for the wave kill().
      flyExits({
        nonSurvivors,
        newRoster,
        usedT,
        targetAt: finishT,
        moveDelay: MOVE_DELAY,
        sDel: S_DEL,
        rDel: R_DEL,
        alive: () => !killed,
        track: tweens,
        exitClearsRow: false,
        enterFull: true,
      })
      timers.push(
        window.setTimeout(
          () => {
            // layout resumes ownership (targets == tick math)
            S.viewTrans = null
            S.transitioning--
            if (toList) {
              S.wallX = 0
              S.prevIdx = S.nextIdx - count - 1
              S.rowPlanes = newRoster.filter((m): m is THREE.Mesh => !!m)
              rowSeeded = true
              // (inRow/rowIdx/visibility settled at transition start by
              // the slot-ownership loop)
            } else {
              S.wallY = 0
            }
            S.suppressWrap = 3
            // intro photo-lock lifts 2s after landing (fills kept the
            // wall complete; any queued-then-dropped swaps stay dropped —
            // the first conveyor wrap re-syncs naturally)
            window.setTimeout(() => {
              S.introLocked = false
            }, 2000)
            row.forEach(nanXY)
            // every completed view transition lands the wall at lap-0
            // TOP — the same visual state as boot, so the odometer reads
            // 01 (never the conveyor-head value: a fresh landing showing
            // [35] was the #/list-refresh display bug). Scrolling resumes
            // the head convention from the first wrap.
            cbRef.current.onSeq(1)
            // NOTE: deferred pools were absorbed at transition START
            // (offscreen rebind in the fly-in) — handling them here
            // rebound the settled, visible wall (残影). Keep this timer
            // pure bookkeeping.
          },
          // resume only after EVERYTHING lands — the position clock AND
          // the trailing uResolution clock (R_DEL + 0.618) — else the
          // tick's exact-slot writes snap the mid-tween CoverUV reframe;
          // intro: + the sequential-pop sweep (the LAST photo to land)
          (Math.max(MOVE_DELAY + RP_DUR, R_DEL + RP_SUB_DUR) +
            (intro ? (count - 1) * STAG_INTRO : 0) +
            0.12) *
            1000,
        ),
      )
      S.viewTrans = {
        kill: () => {
          if (killed) return
          killed = true
          timers.forEach((t) => window.clearTimeout(t))
          tweens.forEach((tw) => tw.kill())
          S.viewTrans = null
          // guard: killTransition() may already have zeroed the counter
          // (seedPool/seedRow order) — a bare decrement would underflow to
          // -1 and let the S.transitioning>0 render gate skip fade frames
          if (S.transitioning > 0) S.transitioning--
          row.forEach(nanXY)
          // a deferred pool (cat+mode same-hash change) must not strand:
          // the killer (seedPool/seedRow/startViewTransition) is about to
          // rebuild with SOME pool — make sure it's the newest one
          absorbPendingPool()
        },
      }
    }
  return { applyLayout, seedPool, seedRow, requeue, setPool, startViewTransition, killRequeue, killTransition, absorbPendingPool }
}
