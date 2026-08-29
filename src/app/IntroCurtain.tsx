import type { CSSProperties, RefObject } from "react"
import { Chars } from "../components/Chars"
import {
  IntroOdometer,
  type IntroOdometerHandle,
} from "../components/Odometer"
import { DISPLAY, MONO } from "../ui"
import { HERO_CHIP } from "./preload"

interface Props {
  bg: string
  fg: string
  introRef: RefObject<HTMLDivElement | null>
  introOdomRef: RefObject<IntroOdometerHandle | null>
  mobileCounterRef: RefObject<HTMLDivElement | null>
  chipRef: RefObject<HTMLImageElement | null>
}

// ── INTRO · RP loading curtain ───────────────────────────────────
// The choreography lives in useIntroCurtain; this is the markup it
// drives (mounted while !introDone at the App root).
export default function IntroCurtain({
  bg,
  fg,
  introRef,
  introOdomRef,
  mobileCounterRef,
  chipRef,
}: Props) {
  // intro sub-stack: one shared char style for the three small uppercase
  // lines (name / categories / tagline) above the big title
  const subChar: CSSProperties = {
    ...DISPLAY,
    fontSize: "clamp(11px, 1.1vw, 14px)",
    letterSpacing: "0.14em",
    lineHeight: 1.4,
    color: fg,
  }

  return (
    <div
      ref={introRef}
      className="intro-curtain"
      style={{
        position: "fixed",
        inset: 0,
        // OPAQUE (reverted): RP's introWrapper has a solid bg — the
        // nav/footer text must NOT bleed through during load (the
        // transparent experiment showed them static and uninvited).
        // The center photo during the beat is the DOM chip's flight,
        // not the WebGL stack peeking through (RP: same — the WebGL
        // stack only appears at the explode frame).
        background: bg,
        zIndex: 99999999999,
        pointerEvents: "none",
        overflow: "hidden",
      }}
    >
      {/* desktop ≥601px — title bottom-left, odometer bottom-right */}
      <div
        className="intro-desktop"
        style={{
          position: "absolute",
          inset: 0,
          alignItems: "flex-end",
          justifyContent: "space-between",
          gap: 24,
          padding: "0 20px 36px",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-start",
            gap: 14,
            minWidth: 0,
          }}
        >
          {/* Intro sub-stack (user mock 2026-08): two small uppercase
              lines above the title — categories / tagline, muted. The
              mock's third line ("SPIKE HU") was dropped: it duplicated
              the big title right below (user request). Chars rise out
              of Chars' own overflow mask with the title's grammar. */}
          <div
            className="intro-sub"
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-start",
              gap: 12,
            }}
          >
            <div className="intro-line" style={{ opacity: 0.45 }}>
              <Chars text="STREET / SCENERY / LIVE" charStyle={subChar} />
            </div>
            <div className="intro-line" style={{ opacity: 0.45 }}>
              <Chars text="PHOTOGRAPHY PORTFOLIO 2026" charStyle={subChar} />
            </div>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "flex-end",
              gap: 18,
            }}
          >
            <div className="intro-title" style={{ overflow: "hidden" }}>
              <Chars
                text="SPIKE HU /"
                charStyle={{
                  ...DISPLAY,
                  fontSize: "clamp(40px, 6.4vw, 96px)",
                  lineHeight: 0.9,
                  color: fg,
                }}
              />
            </div>
            {/* RP photo chip — first BEIJING thumb, wakes up late; the
              beat flies it to screen center (RP's intro_richard.jpeg
              position:fixed glide — the 顿感's focus point) */}
            <img
              ref={chipRef}
              src={HERO_CHIP}
              alt=""
              style={{
                width: 150,
                height: 45,
                objectFit: "cover",
                display: "block",
                opacity: 0.009,
                marginBottom: 8,
              }}
            />
          </div>
        </div>
        <div className="intro-odometer-wrap">
          <IntroOdometer
            ref={introOdomRef}
            digitStyle={{
              ...DISPLAY,
              fontSize: "clamp(56px, 6.6vw, 92px)",
              color: fg,
              fontVariantNumeric: "tabular-nums",
            }}
          />
        </div>
      </div>

      {/* mobile ≤600px — centered logo mark, text counter */}
      <div
        className="intro-mobile"
        style={{
          position: "absolute",
          inset: 0,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <div
          className="intro-logo"
          style={{
            ...DISPLAY,
            fontSize: 18,
            letterSpacing: "0.3em",
            color: fg,
            opacity: 0,
          }}
        >
          SPIKE HU
        </div>
        <div
          ref={mobileCounterRef}
          style={{
            position: "absolute",
            bottom: 36,
            right: 20,
            ...MONO,
            fontSize: 12,
            color: fg,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          [000%]
        </div>
      </div>
    </div>
  )
}
