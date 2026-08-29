import * as THREE from "three"
import gsap from "gsap"
import type { WallPhoto } from "../../shared"
import { boundW, SLOT_COUNT } from "../layout"
import { unisOf } from "../shaders"
import type { EngineDeps, EngineState } from "./types"
import type { SceneSystem } from "./scene"

export interface TextureSystem {
  ensureTex: (wp: WallPhoto) => void
  bindPlane: (mesh: THREE.Mesh, wp: WallPhoto, instant?: boolean) => void
  prefetch: () => void
  drainUploads: (scrolling: boolean) => void
  setHover: (m: THREE.Mesh | null, key: string | null, snap?: boolean) => void
  snapMelt: (m: THREE.Mesh) => void
  flushTextures: () => void
  isBootReady: () => boolean
  setDecodedImages: (imgs: Map<string, HTMLImageElement>) => void
  dispose: () => void
}

/** Texture cache (LRU + idle GPU uploads), plane binding/fades and the
 *  hover melt — everything that owns a plane's MATERIAL state. */
export function createTextures(
  deps: EngineDeps,
  S: EngineState,
  sc: SceneSystem,
): TextureSystem {
  const { layoutRef, cbRef, hoveredKeyRef, isCoarse } = deps
  const { renderer, planes, parkOne } = sc
  // conveyor prefetch window: photos the wall will bind within the next
  // ~2 wraps — kept warm so scroll-time binds are always cache hits
  const PREFETCH = 12

    const loader = new THREE.TextureLoader()
    // thumb URL → texture (null while loading). Survives pool switches.
    const texCache = new Map<string, THREE.Texture | null>()

    // ── texture cache: LRU with idle-time GPU pre-upload ──────────────
    // Textures lazy-upload to the GPU on first draw; letting that happen
    // mid-scroll (wrap rebinds) caused periodic hitches (960px textures =
    // 2.4MB + mipmaps per upload). We (a) cap residency so mobile unified
    // memory stays bounded, (b) pre-upload new textures at idle, (c)
    // prefetch the photos the conveyor will need next — so binding
    // mid-scroll is always a cache hit.
    // cap must cover the SIMULTANEOUSLY BOUND set (SLOT_COUNT planes on
    // desktop) + prefetch headroom — below that, eviction eats the entry
    // a mid-bind plane is waiting on and handoff↔bindPlane↔ensureTex
    // recurse to a stack overflow (the 90-slot wall vs MAX_TEX 64 hang)
    const MAX_TEX = isCoarse ? 40 : SLOT_COUNT + PREFETCH
    const texAge = new Map<string, number>()
    let texClock = 0
    const warnedTex = new Set<string>() // dedupe per-key load warnings
    // GPU upload scheduler — drains INSIDE the render loop, throttled by
    // scroll activity. (The previous idle-callback approach fell back to
    // setTimeout(0) in WeChat/iOS webviews without requestIdleCallback,
    // firing 3MB uploads mid-scroll — that was the mobile jank.)
    const uploadQueue: THREE.Texture[] = []
    const queueUpload = (tex: THREE.Texture) => {
      if (S.disposed || uploadQueue.includes(tex)) return
      uploadQueue.push(tex)
    }
    const drainUploads = (scrolling: boolean) => {
      if (S.disposed || !uploadQueue.length) return
      // mid-transition (view morph / requeue / intro explode): uploads
      // WAIT — a multi-ms texImage2D stall inside a flight is a dropped
      // frame; late textures drain after the landing (the plane keeps
      // its old photo meanwhile — no visual hole)
      if (S.transitioning > 0) return
      // during scroll: at most 1 upload per frame (prefetch keeps the queue
      // near-empty in steady state); when idle: 2/frame to catch up fast
      const n = scrolling ? 1 : 2
      for (let i = 0; i < n && uploadQueue.length; i++) {
        renderer.initTexture(uploadQueue.shift()!)
      }
    }
    const evictIfNeeded = () => {
      while (texCache.size > MAX_TEX) {
        // bound keys, as a Set, built once per call (was a
        // planes.some(...) probe per candidate — O(P×planes) per sweep)
        const bound = new Set<string>()
        for (const m of planes) {
          const w = m.userData.wp as WallPhoto | null
          if (w) bound.add(w.photo.thumb)
        }
        // oldest entry that is not currently bound to a visible plane
        let oldestKey: string | null = null
        let oldestAge = Infinity
        for (const [k, t] of texCache) {
          if (!t) continue // still loading
          if (bound.has(k)) continue
          const age = texAge.get(k) ?? Infinity
          if (age < oldestAge) {
            oldestAge = age
            oldestKey = k
          }
        }
        if (oldestKey === null) break // all resident are in use
        texCache.get(oldestKey)?.dispose()
        texCache.delete(oldestKey)
        texAge.delete(oldestKey)
      }
    }

    // prefetch upcoming conveyor photos so wraps are always cache hits.
    // Throttled while the intro curtain owns the pipe: the boot lap's
    // preload list is still downloading, and 12 parallel engine fetches
    // steal bandwidth from exactly the photos the counter waits on
    // (adds seconds to the curtain on slow links). S.introLocked lifts at
    // explode+2s / first input — same gate, same window.
    const prefetch = () => {
      if (S.introLocked) return
      if (!S.seq.length) return
      for (let k = 0; k < PREFETCH; k++) {
        ensureTex(S.seq[(S.nextIdx + k) % S.N])
      }
    }

    // ── intro anti-flicker architecture (plan A) ─────────────────
    // 1) imgCache: the curtain preloader's ALREADY-DECODED <img> elements.
    //    Boot-lap textures are built from these directly — no second
    //    fetch, so three can never lag the preloader (Safari stragglers
    //    were the post-explode flicker; the whole class dies here).
    // 2) S.introLocked: from mount until the explode lands +2s (or first
    //    user input) a VISIBLE plane may never swap its photo — swap
    //    requests are DROPPED (the wall keeps whatever it is showing).
    //    Fills (map===null → photo) still pass: a fill cannot flash.
    //    This holds even for code paths nobody has found yet.
    const imgCache = new Map<string, HTMLImageElement>()
    // texture config quartet shared by both load paths (decoded-
    // source <img> and TextureLoader network loads) — sRGB + mips +
    // anisotropy so every photo on the wall samples identically
    const configureTex = (tex: THREE.Texture) => {
      tex.colorSpace = THREE.SRGBColorSpace
      tex.generateMipmaps = true
      tex.minFilter = THREE.LinearMipmapLinearFilter
      tex.anisotropy = renderer.capabilities.getMaxAnisotropy()
    }
    const texFromImage = (img: HTMLImageElement) => {
      const tex = new THREE.Texture(img)
      configureTex(tex)
      tex.needsUpdate = true
      return tex
    }
    const setDecodedImages = (imgs: Map<string, HTMLImageElement>) => {
      for (const [k, img] of imgs) if (!imgCache.has(k)) imgCache.set(k, img)
      // satisfy every pending want that now has a decoded source —
      // synchronously, before any beat can launch
      for (const m of planes) {
        const wpt = m.userData.want as WallPhoto | null
        if (wpt && imgCache.has(wpt.photo.thumb)) ensureTex(wpt)
      }
    }

    // straggler handoff: a texture just arrived for `key` — bind every
    // plane waiting on it (preserve the crossfade stagger it was
    // assigned — late arrivals fade too, instead of popping in fully
    // opaque). Boot-stack case: the texture arrived while the intro
    // curtain is still up — the plane joins the center stack (150px
    // square) instead of popping in at its lattice slot.
    const handoff = (key: string) => {
      for (const m of planes) {
        if (
          m.userData.want &&
          (m.userData.want as WallPhoto).photo.thumb === key
        ) {
          bindPlane(m, m.userData.want as WallPhoto)
          if (S.bootParked) parkOne(m)
        }
      }
    }
    const ensureTex = (wp: WallPhoto) => {
      const key = wp.photo.thumb
      if (texCache.has(key)) {
        texAge.set(key, texClock++) // LRU touch
        return
      }
      // decoded-source path (no network at all — see imgCache above)
      const img = imgCache.get(key)
      if (img && img.complete && img.naturalWidth > 0) {
        const tex = texFromImage(img)
        texCache.set(key, tex)
        texAge.set(key, texClock++)
        queueUpload(tex)
        evictIfNeeded()
        handoff(key)
        return
      }
      texCache.set(key, null) // loading marker
      texAge.set(key, texClock++)
      loader.load(
        key,
        (tex) => {
          if (S.disposed) {
            tex.dispose()
            return
          }
          configureTex(tex)
          texCache.set(key, tex)
          queueUpload(tex) // GPU upload at idle, not mid-scroll
          evictIfNeeded()
          handoff(key)
        },
        undefined,
        (err) => {
          // failed thumb: drop the loading marker so a later rebind can
          // retry (transient network blips recover); the plane keeps its
          // previous photo meanwhile. Warn once per key (R4: failures must
          // surface — a permanently-blank slot with a silent console is
          // how the intro-blank bug hid for a whole afternoon).
          texCache.delete(key)
          texAge.delete(key)
          if (!warnedTex.has(key)) {
            warnedTex.add(key)
            console.warn("[wall] thumb failed:", key, err)
          }
        },
      )
    }

    // Opaque in steady state (transparent only during the load fade-in).
    // Occlusion is DRAW ORDER (renderOrder), not depth: materials use
    // RP's depthWrite:false + polygonOffset:-5 — coplanar moments during
    // flights can never z-fight (the Safari per-pop shimmer fix).
    // ── transition state machine ──────────────────────────────
    // `S.transitioning` counts in-flight texture fade-ins (first fill);
    // it gates the render loop. The per-cell dissolve (fade-out → blank
    // → fade-in) was RETIRED in Phase 4 — list filter switches are now a
    // spatial requeue and overview hash-switches re-seed instantly (RP's
    // overview has no filter UI; the dissolve was dead code).
    const REDUCED = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches
    let hoverPlane: THREE.Mesh | null = null
    const meltTo = (m: THREE.Mesh, v: number) => {
      if (REDUCED) return snapMelt(m)
      const unis = unisOf(m)
      gsap.killTweensOf(unis.uHover) // new tween starts from current value
      gsap.to(unis.uHover, { value: v, duration: 1.2, ease: "expo.out" })
    }
    const snapMelt = (m: THREE.Mesh) => {
      const unis = unisOf(m)
      gsap.killTweensOf(unis.uHover)
      unis.uHover.value = 0
    }

    // load fade-in tween shared by both bindPlane fade paths (first
    // fill + swap fuse): starts fully hidden, fades to opaque on the
    // given clock, then hands the plane back to opaque draw state.
    // `S.transitioning` counts these in-flight fades — it gates the
    // render loop's idle path.
    const fadeIn = (
      mat: THREE.MeshBasicMaterial,
      dur: number,
      ease: string,
    ) => {
      gsap.killTweensOf(mat)
      mat.transparent = true
      mat.opacity = 0 // cell was blank / mid-swap — start fully hidden
      S.transitioning++
      gsap.to(mat, {
        opacity: 1,
        duration: dur,
        ease,
        onComplete: () => {
          mat.transparent = false
          S.transitioning--
        },
      })
    }

    const bindPlane = (
      mesh: THREE.Mesh,
      wp: WallPhoto,
      instant = false, // offscreen rebinds (requeue/view-transition parks):
      // skip every fade — RP revives photos at full opacity instantly
    ) => {
      const tex = texCache.get(wp.photo.thumb)
      if (!tex) {
        mesh.userData.want = wp // try again when the texture arrives
        ensureTex(wp)
        return
      }
      mesh.userData.want = null
      mesh.userData.wp = wp
      mesh.userData.ar = wp.photo.w / wp.photo.h
      // cache the overview slot's bound width for this photo (boundW is
      // pure per-slot math that only changes on rebind / relayout — the
      // tick reads mesh.userData.bw instead of recomputing per frame)
      const slCur = layoutRef.current.slots[(mesh.userData.slot as number)]
      mesh.userData.bw =
        slCur !== undefined
          ? boundW(slCur.w, wp.photo.w / wp.photo.h, layoutRef.current.pitch)
          : undefined
      const mat = mesh.material as THREE.MeshBasicMaterial
      const prevMap = mat.map // BEFORE the swap — the fuse below compares it
      const firstLoad = prevMap === null
      // intro anti-flicker invariant: while S.introLocked, a VISIBLE plane
      // never swaps photos (fills pass — an empty→photo bind can't flash;
      // visible swaps are DROPPED so the wall keeps what it shows). Even
      // an unknown rebind path cannot change photos in the window.
      if (S.introLocked && !firstLoad && mesh.visible) {
        mesh.userData.want = null // drop the swap entirely
        return
      }
      mat.map = tex
      mat.needsUpdate = true
      mesh.visible = true
      // cover-fit math needs the texture's own aspect ratio
      const unis = unisOf(mesh)
      unis.uImageRes.value.x = wp.photo.w
      unis.uImageRes.value.y = wp.photo.h
      // hover-melt hygiene on rebind: the hovered plane keeps its melt
      // only if the SAME photo lands back on it (requeue survivor /
      // duplicate-key wrap); anything else hands the melt back — and a
      // non-hovered plane can never inherit a stale mid-melt value
      if (mesh === hoverPlane) {
        if (wp.photo.thumb !== hoveredKeyRef.current) setHover(null, null)
      } else {
        snapMelt(mesh)
      }
      if (instant) {
        // offscreen park: no fade, no fuse — uOpacity 1 the moment it
        // revives (RP: `visible=true, uOpacity.value=1` is instantaneous)
        gsap.killTweensOf(mat)
        mat.transparent = false
        mat.opacity = 1
      } else if (firstLoad) {
        // fade in on first fill only; wrap/requeue rebinds keep full
        // opacity (the spatial choreography owns the transition)
        fadeIn(mat, 0.45, "power2.inOut")
      } else if (prevMap !== tex) {
        // texture SWAP (rebind to a different photo while visible):
        // micro crossfade as a timing-hole fuse — even if a future path
        // rebinds onscreen, the photo morphs softly instead of flashing
        // (the 残影 bug class). Invisible in the choreographed paths:
        // those rebind offscreen, where a 0.15s fade is imperceptible.
        fadeIn(mat, 0.15, "power1.inOut")
      } else {
        gsap.killTweensOf(mat)
        mat.transparent = false
        mat.opacity = 1
      }
    }

    const setHover = (
      m: THREE.Mesh | null,
      key: string | null,
      snap = false,
    ) => {
      // pair identity: same photo on a DIFFERENT plane instance (small
      // pools render duplicate keys) retargets the melt to the plane
      // actually under the cursor
      if (m === hoverPlane && key === hoveredKeyRef.current) return
      const prev = hoverPlane
      hoverPlane = m
      hoveredKeyRef.current = key
      if (prev && prev !== m) {
        if (snap)
          snapMelt(prev) // view exits reset presentation state
        else meltTo(prev, 0)
      }
      if (m && m !== prev) {
        if (snap) snapMelt(m)
        else meltTo(m, 1)
      }
      const wp =
        key !== null
          ? (S.poolArr.find((x) => x.photo.thumb === key) ?? null)
          : null
      cbRef.current.onHover(wp)
    }

    // pick predicate shared by click + hover raycasts: a hit counts only
    // if the plane is VISIBLE and effectively opaque (mid-fade planes
    // are ghosts — clicking through them must reach the photo behind)
    // drain the ENTIRE upload queue synchronously (intro beat entry):
    // texImage2D+mipmap stalls must all land inside the 1.3s still beat,
    // never inside the explode flight
    const flushTextures = () => {
      while (uploadQueue.length) {
        renderer.initTexture(uploadQueue.shift()!)
      }
    }
    // boot-lap planes all bound (RP <Suspense> parity — see handle doc)
    const isBootReady = () => {
      const cnt = layoutRef.current.count
      for (let i = 0; i < cnt; i++) {
        if (planes[i].userData.want) return false
      }
      return true
    }
  return { ensureTex, bindPlane, prefetch, drainUploads, setHover, snapMelt, flushTextures, isBootReady, setDecodedImages, dispose: () => {
    texCache.forEach((t) => t?.dispose())
    texCache.clear()
  } }
}
