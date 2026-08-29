import * as THREE from "three"
import type gsap from "gsap"
import type { WallPhoto } from "../../shared"
import type { Layout } from "../layout"

/** one strip slot: center x + cover-fit w/h on the y=0 center line */
export interface ListSlot {
  x: number
  w: number
  h: number
}

/** flight target: list waves omit y/z (strip center line, park is
 *  preset to y=z=0); overview morphs fly the full triple */
export interface WaveTarget {
  wp: WallPhoto
  x: number
  w: number
  h: number
  y?: number
  z?: number
}

/** one chained tween clock: duration + delay (+ optional ease
 *  override — VT's hero chain; everything else is RP_EASE) */
export interface Clock {
  dur: number
  delay: number
  ease?: string
}

/** stable refs + callbacks owned by the React component; the engine
 *  reads them every frame (refs) or at creation (isDark/isCoarse) */
export interface EngineDeps {
  canvas: HTMLCanvasElement
  isDark: boolean
  isCoarse: boolean
  onCycleH: (h: number) => void
  activeRef: { current: boolean }
  listModeRef: { current: boolean }
  hiddenGlideRef: { current: boolean }
  infoCanvasRef: { current: boolean }
  flyingRef: { current: boolean }
  hoveredKeyRef: { current: string | null }
  layoutRef: { current: Layout }
  cbRef: {
    current: {
      onHover: (w: WallPhoto | null) => void
      onSeq: (n: number) => void
      onPick: (w: WallPhoto) => void
      onResetScroll?: () => void
    }
  }
}

/** the ~30 mutable fields the old mount-effect kept as closure locals —
 *  one shared object so the subsystem modules read/write the same state */
export interface EngineState {
  disposed: boolean
  poolArr: WallPhoto[]
  pendingPool: WallPhoto[] | null
  N: number
  seq: WallPhoto[]
  nextIdx: number
  prevIdx: number
  lastLap: number
  suppressWrap: number
  transitioning: number
  requeuing: boolean
  rowPlanes: THREE.Mesh[]
  rowWp: (WallPhoto | null)[]
  introLocked: boolean
  bootParked: boolean
  introFlown: boolean
  listSlots: ListSlot[]
  listTW: number
  wasListMode: boolean
  viewTrans: { kill: () => void } | null
  breathState: { v: number }
  pendingListEnter: boolean
  pendingOverviewEnter: boolean
  flying: boolean
  returnedFromProject: boolean
  wallY: number
  wallX: number
  resetTween: gsap.core.Tween | null
  dirty: boolean
  wasActive: boolean
}

export function createState(deps: EngineDeps): EngineState {
  return {
    disposed: false,
    poolArr: [],
    pendingPool: null,
    N: 1,
    seq: [],
    nextIdx: 0,
    prevIdx: 0,
    lastLap: 0,
    suppressWrap: 0,
    transitioning: 0,
    requeuing: false,
    rowPlanes: [],
    rowWp: [],
    introLocked: true,
    bootParked: false,
    introFlown: false,
    listSlots: [],
    listTW: 0,
    wasListMode: deps.listModeRef.current,
    viewTrans: null,
    breathState: { v: 0 }, // site boots into overview = flat
    pendingListEnter: false,
    pendingOverviewEnter: false,
    flying: false,
    returnedFromProject: false,
    wallY: 0,
    wallX: 0,
    resetTween: null,
    dirty: true, // at least one render on start
    wasActive: deps.activeRef.current,
  }
}

export function killResetTween(S: EngineState) {
  if (S.resetTween) {
    S.resetTween.kill()
    S.resetTween = null
  }
}

/** the imperative surface the React shell (WebGLGallery.tsx) wires into
 *  its GalleryHandle — created once per engine, disposed on unmount */
export interface EngineHandle {
  setPool: (p: WallPhoto[]) => void
  restoreFromInfo: (onRestored?: () => void) => void
  setDecodedImages: (imgs: Map<string, HTMLImageElement>) => void
  introFlyIn: () => void
  flushTextures: () => void
  isBootReady: () => boolean
  flyTo: (wp: WallPhoto) => Promise<void>
  unfly: () => void
  cancelReset: () => void
  setClearColor: (color: number) => void
  dispose: () => void
}
