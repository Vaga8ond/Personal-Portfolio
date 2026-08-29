import { memo, useEffect, useLayoutEffect, useRef } from "react"
import gsap from "gsap"
import type { Mode } from "../router"
import type { CatFilter, Photo, Series } from "../shared"
import NavBar from "../components/NavBar"
import { Odometer, type OdometerHandle } from "../components/Odometer"
import { DISPLAY, MONO, MetaRow } from "../ui"

// One photo inside its 100vh section (user request 2026-08 卡顿 fix):
// memoized so the scroll-scrub's setProjectIndex re-renders only the
// dots/counter — never the 20 heavy sections. decoding="async" moves
// the 2560px WebP decode off the scroll's critical frames. The section
// wrapper (height/centering/visibility) lives in the map above.
const ProjectImg = memo(function ProjectImg({
  photo,
  name,
  year,
  index,
  total,
  fg,
}: {
  photo: Photo
  name: string
  year: number
  index: number
  total: number
  fg: string
}) {
  return (
    <div style={{ position: "relative", display: "flex" }}>
      <img
        className="project-img"
        src={photo.full}
        alt={`${name} ${index + 1}`}
        loading="lazy"
        decoding="async"
        style={{ background: "var(--bg-soft)" }}
      />
      <div
        style={{
          position: "absolute",
          bottom: 24,
          left: 24,
          ...MONO,
          fontSize: 9,
          color: fg,
          opacity: 0.38,
        }}
      >
        {name} — {year} · {index + 1} / {total}
      </div>
    </div>
  )
})

// Project view — RP [slug] overlay grammar (decompiled page-slug chunk):
// a TRANSPARENT layer over the persistent wall (singleWrapper has no
// background); chrome rises at 0.4s (visibility stagger .075), the
// counter mask rises at 0.6s (.6s power2.out), and the LANDED hero
// section flips visibility:visible at +1.93s (heroIn — App owns the
// clock and the lenis unlock). Scroll/odometer effects stay in App.
export default function ProjectView({
  projectSeries,
  projectIndex,
  projectRef,
  projectOdomRef,
  heroIn,
  landingPhoto,
  fg,
  isDark,
  cat,
  mode,
  infoOpen,
  onClose,
  onGoToImage,
  onToggleTheme,
}: {
  projectSeries: Series
  projectIndex: number
  projectRef: React.RefObject<HTMLDivElement | null>
  projectOdomRef: React.RefObject<OdometerHandle | null>
  heroIn: boolean
  /** the entry photo (1-based, route.photo) — the visibility-gated hero.
   *  Stable for the whole visit: the scrub's replaceState never fires
   *  hashchange, so route.photo only changes on real navigations. */
  landingPhoto: number
  fg: string
  isDark: boolean
  cat: CatFilter
  mode: Mode
  infoOpen: boolean
  onClose: () => void
  onGoToImage: (i: number) => void
  onToggleTheme: () => void
}) {
  const projectImages = projectSeries.photos
  // the landed section = the RP hero (cover): App reveals it at +1.93s.
  // NOT captured from projectIndex — that prop lags one commit on entry
  // (App's setProjectIndex lands after the first render), which hid the
  // wrong section on deep links with photo > 1.
  const landedIdx = Math.max(0, landingPhoto - 1)
  const rootRef = useRef<HTMLDivElement>(null)

  // Escape goes back to the wall — mirrors the nav [ CLOSE ] button.
  // When INFO is open on top, ITS Escape handler owns the close.
  useEffect(() => {
    if (infoOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose, infoOpen])

  // Entry chrome beat (RP decompiled): @.4s heading/close [split] chars
  // visibility stagger .075 — our meta rows keep the line-stagger of that
  // grammar and the navbar cluster fades as one unit (it carries
  // functional chrome RP splits across components); @.6s the counter
  // mask rises translateY(100%)→0, .6s power2.out (RP numbMask CSS
  // initial state + children tween, stagger .06).
  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return
    const ctx = gsap.context(() => {
      const metaRows = el.querySelectorAll(".pv-meta > div")
      gsap.set(metaRows, { visibility: "hidden" })
      gsap.to(metaRows, {
        visibility: "visible",
        stagger: 0.075,
        delay: 0.4,
        ease: "none",
      })
      gsap.fromTo(
        el.querySelector(".pv-navbar"),
        { opacity: 0 },
        { opacity: 1, duration: 0.4, delay: 0.4, ease: "power2.out" },
      )
      gsap.fromTo(
        el.querySelector(".pv-od-mask"),
        { yPercent: 110 },
        { yPercent: 0, duration: 0.6, delay: 0.6, ease: "power2.out" },
      )
    }, el)
    return () => ctx.revert()
  }, [])
  return (
    <div ref={rootRef}>
      <div className="pv-navbar">
        <NavBar
          isDark={isDark}
          fg={fg}
          mode={mode}
          cat={cat}
          infoOpen={infoOpen}
          projectSeries={projectSeries}
          onClose={onClose}
          onToggleTheme={onToggleTheme}
        />
      </div>
      <div className="pv-meta" style={{ position: "fixed", top: 76, left: 20, zIndex: 500 }}>
        <MetaRow
          rows={[
            ["SERIES", projectSeries.name],
            ["CATEGORY", projectSeries.category.toUpperCase()],
            ["YEAR", String(projectSeries.year)],
            ["PHOTOS", String(projectSeries.photos.length)],
          ]}
          fg={fg}
          gap={14}
          dim={0.38}
          minWidth={68}
          rowStyle={{ marginBottom: 3 }}
        />
      </div>
      <div ref={projectRef}>
        {projectImages.map((photo, i) => (
          <div
            key={photo.full}
            style={{
              height: "100vh",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              position: "relative",
              // RP singleWrapper is TRANSPARENT — the persistent wall
              // shows through until the first scroll retires it
              visibility: i === landedIdx && !heroIn ? "hidden" : "visible",
            }}
          >
            <ProjectImg
              photo={photo}
              name={projectSeries.name}
              year={projectSeries.year}
              index={i}
              total={projectImages.length}
              fg={fg}
            />
          </div>
        ))}
      </div>
      <div
        style={{
          position: "fixed",
          right: 20,
          top: "50%",
          transform: "translateY(-50%)",
          display: "flex",
          flexDirection: "column",
          gap: 7,
          zIndex: 700,
        }}
      >
        {projectImages.map((_, i) => (
          <button
            key={i}
            onClick={() => onGoToImage(i)}
            aria-label={`Go to photo ${i + 1}`}
            style={{
              border: "none",
              background: "none",
              padding: "12px 6px", // 44px-class touch target
              cursor: "pointer",
              display: "block",
            }}
          >
            <span
              style={{
                display: "block",
                width: i === projectIndex ? 20 : 10,
                height: 1,
                background: fg,
                opacity: i === projectIndex ? 1 : 0.22,
                transition: "width 0.22s ease, opacity 0.22s ease",
              }}
            />
          </button>
        ))}
      </div>
      <div
        style={{
          position: "fixed",
          bottom: 24,
          right: 24,
          zIndex: 700,
          ...DISPLAY,
          fontSize: "clamp(48px, 6vw, 90px)",
          lineHeight: 1,
          color: fg,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <span
          className="pv-od-mask"
          style={{ display: "inline-block", overflow: "hidden" }}
        >
          <Odometer
            ref={projectOdomRef}
            digits={3}
            digitStyle={{
              fontFamily: "'Space Grotesk', sans-serif",
              fontWeight: 700,
              fontSize: "clamp(48px, 6vw, 90px)",
              lineHeight: 1,
              color: fg,
            }}
          />
        </span>
      </div>
    </div>
  )
}
