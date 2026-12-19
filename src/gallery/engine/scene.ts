import * as THREE from "three"
import { FOV, SLOT_COUNT, boundW } from "../layout"
import { createSharedUniforms, makeDispTex, patchMaterial, unisOf } from "../shaders"
import type { WallPhoto } from "../../shared"
import type { EngineDeps, EngineState } from "./types"

export interface SceneSystem {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  planes: THREE.Mesh[]
  geo: THREE.PlaneGeometry
  dispTex: THREE.Texture
  shared: ReturnType<typeof createSharedUniforms>
  setCam: (w: number, h: number) => void
  setSize: (m: THREE.Mesh, w: number, h: number) => void
  nanXY: (m: THREE.Mesh) => void
  planeKey: (m: THREE.Mesh) => string | null
  parkOne: (m: THREE.Mesh) => void
  parkStack: () => void
  parkReturnMount: () => void
}

/** Renderer + camera + the fixed SLOT_COUNT plane pool and every park
 *  helper. Pure setup — no frame logic lives here. */
export function createScene(deps: EngineDeps, S: EngineState): SceneSystem {
  const { canvas, isDark, layoutRef } = deps
  const vw = window.innerWidth
  const vh = window.innerHeight

    const renderer = new THREE.WebGLRenderer({
      canvas,
      // no MSAA: the wall is axis-aligned photo quads — there are no
      // geometric edges to alias, but the MSAA buffer costs real bandwidth
      // at DPR2 (and it did not survive the perf budget on mobile)
      antialias: false,
      alpha: false,
      powerPreference: "high-performance",
    })
    // Photos ARE the content — DPR 1.5 was visibly soft on 3× phones
    // (compositor upscale 2×). DPR 3 fills 23M px/frame on mid-range GPUs
    // and re-introduced scroll jank. 2 is the balance: 1.5× upscale of
    // natural photos is near-invisible, fill rate stays sane. Bump to 3
    // only on flagships if sharpness still feels short.
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(vw, vh)
    renderer.setClearColor(isDark ? 0x080808 : 0xfefefe, 1)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(FOV, vw / vh, 1, 10000)
    const setCam = (w: number, h: number) => {
      camera.aspect = w / h
      camera.position.z = h / 2 / Math.tan((FOV / 2) * (Math.PI / 180))
      camera.updateProjectionMatrix()
    }
    setCam(vw, vh)

    // 16×16 segments: the bend/curl/breath displacements live in the
    // vertex shader, so each photo needs a real vertex GRID — a 1-segment
    // plane (4 verts) can only linearly interpolate the cos() profile,
    // which reads as rigid slabs sliding in z ("长方体形变"), not as a
    // curved surface. 289 verts × SLOT_COUNT planes ≈ 27k verts — negligible.
    const geo = new THREE.PlaneGeometry(1, 1, 16, 16)
    const shared = createSharedUniforms(vw, vh)
    const dispTex = makeDispTex()
    shared.uDispMap.value = dispTex
    const planes: THREE.Mesh[] = []
    for (let i = 0; i < SLOT_COUNT; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: null,
        transparent: false,
        // RP EXACT (decompiled lazy816.js shaderMaterial args): depth
        // writes OFF + polygonOffset -5 — occlusion is draw-order, never
        // depth. With depthWrite:true, a S.flying plane whose z sweeps
        // through a stack plane's z (0.01 apart) while x/y overlap hits
        // exact coplanarity for a frame or two → z-fight shimmer (the
        // per-pop 轻微闪烁, visible in Safari). This flag pair makes the
        // class structurally impossible — same reason RP never flickers.
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -5,
        opacity: 0,
        color: 0xffffff,
      })
      patchMaterial(mat, shared)
      const mesh = new THREE.Mesh(geo, mat)
      mesh.visible = false
      mesh.userData = {
        slot: i,
        wp: null,
        want: null,
        ar: 1,
        lastY: 0,
        lastX: 0,
      }
      scene.add(mesh)
      planes.push(mesh)
    }

    // stack ONE plane at the center (shared by parkStack and the
    // late-texture straggler path in ensureTex)
    // scale + cover-fit ratio move TOGETHER (uResolution must mirror the
    // plane's onscreen size or CoverUV crops wrong) — one invariant, one
    // helper, every site that sizes a plane
    const setSize = (m: THREE.Mesh, w: number, h: number) => {
      m.scale.set(w, h, 1)
      const res = unisOf(m).uResolution.value
      res.x = w
      res.y = h
    }

    // NaN sentinels force the wrap detection to re-capture cleanly when
    // layout resumes (NaN never compares true → no phantom rebind) —
    // shared by wave completions and parks
    const nanXY = (m: THREE.Mesh) => {
      m.userData.lastX = NaN
      m.userData.lastY = NaN
    }

    const parkOne = (m: THREE.Mesh) => {
      const count = layoutRef.current.count
      const i = planes.indexOf(m)
      if (i < 0 || i >= count) return
      // RP's stack square is 150 SCREEN PIXELS (150/v.factor in drei
      // viewport units). Our world units ARE pixel-scaled — so 150, not
      // 0.15 (an earlier misread made the whole stack sub-pixel DUST:
      // the handoff showed a blank center — the 闪烁 root cause).
      // z flips per-index so index 0 (hero) is CLOSEST to the camera —
      // the visible stack top (i*0.001 put S.seq[35] on top instead).
      // renderOrder mirrors it (higher = drawn later = on top): with
      // depthWrite:false occlusion IS draw order — deterministic stack
      m.position.set(0, 0, (count - i) * 0.01)
      m.renderOrder = count - i
      setSize(m, 150, 150)
      nanXY(m)
    }
    const parkStack = () => {
      const L = layoutRef.current
      for (let i = 0; i < L.count; i++) {
        const m = planes[i]
        if (m.visible) parkOne(m)
      }
      S.bootParked = true
    }

    // RP return-mount park (lazy816.js @14393, started!=0 branch):
    // every plane parks at +1.2×viewport RIGHT (offscreen) — the
    // activation edge then flies the lattice in on the enter-only one
    // clock. Parks at the slot's OWN size (bindPlane already set ar):
    // the morph then flies position only. S.bootParked gates the tick
    // until the transition takes over, exactly like the intro stack.
    const parkReturnMount = () => {
      const L = layoutRef.current
      for (let i = 0; i < L.count; i++) {
        const m = planes[i]
        if (!m.visible) continue
        const sl = L.slots[i]
        const arv = m.userData.ar as number
        const w = boundW(sl.w, arv, L.pitch)
        m.position.set(1.2 * window.innerWidth, 0, 0)
        setSize(m, w, w / arv)
        nanXY(m)
      }
      S.bootParked = true
    }

    // stable photo key of a plane — mid-flight states classify by `want`
    // (the photo it is BECOMING), so rapid clicks converge on the target.
    // The classifier itself is pure: gallery/roster.ts (tested there).
    const planeKey = (m: THREE.Mesh) => {
      const wpt = (m.userData.want ?? m.userData.wp) as WallPhoto | null
      return wpt?.photo.thumb ?? null
    }
  return { renderer, scene, camera, planes, geo, dispTex, shared, setCam, setSize, nanXY, planeKey, parkOne, parkStack, parkReturnMount }
}
