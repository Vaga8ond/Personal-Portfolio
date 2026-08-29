import gsap from "gsap"
import { ScrambleTextPlugin } from "gsap/ScrambleTextPlugin"
import { useEffect } from "react"
import Transition from "../Transition"
import { nav, type Mode } from "../router"
import { AVATAR, type CatFilter } from "../shared"
import { mainHref } from "../components/NavBar"
import { Chars } from "../components/Chars"
import { DISPLAY, MONO, LocalTime, fadeExit } from "../ui"

gsap.registerPlugin(ScrambleTextPlugin)

// gear line decodes like a signal lock-in (user request 2026-09)
const GEAR_TEXT = "SHOT ON NIKON Z8 & LUMIX S9 — LIGHT BAGS, LONG WALKS."

// ABOUT prose, single source of truth for the ScrambleText tween.
const ABOUT_TEXT =
  "I'm Spike Hu, a photographer based in Shanghai. My personal work leans toward landscape — the plateau light of western Sichuan, the long empty distances of China's northwest — rendered with a film-emulation eye: Kodak Vision3 5207, Portra 400, muted color and honest grain. I'm a VCG-certified photographer (Visual China Group). I shoot what's already there: no briefs, no sets, no staging."

const infoEnter = (el: HTMLElement) => {
  const chars = el.querySelectorAll(".info-title .intro-char")
  const blocks = el.querySelectorAll(".info-block")
  const labels = el.querySelectorAll(".info-label")
  const values = el.querySelectorAll(".info-value")
  const links = el.querySelectorAll(".info-link")
  const portrait = el.querySelectorAll(".info-portrait")
  const policy = el.querySelectorAll(".info-policy")
  const gear = el.querySelector(".info-gear")
  const about = el.querySelectorAll(".info-about")
  gsap.killTweensOf([el, ...chars, ...blocks, ...labels, ...values, ...links, ...portrait, ...policy, ...about])
  if (gear) gsap.killTweensOf(gear)
  // Focal-plane shutter reveal (user request 2026-09) — the layer sweeps
  // down like a curtain and content "exposes" underneath it; kills the
  // old dead 0.7s fade lead-in. NOTE: clip the FIXED layer itself, not
  // the Transition wrapper — the wrapper is height:0 (its child is
  // position:fixed), clipping there hid the whole page (白屏 bug).
  const layer = el.querySelector<HTMLElement>("[data-lenis-prevent]") ?? el
  gsap.set(layer, { clipPath: "inset(0 0 100% 0)" })
  gsap.to(layer, {
    clipPath: "inset(0 0 0% 0)",
    duration: 0.65,
    ease: "power4.out",
    delay: 0.05,
  })
  gsap.fromTo(chars, { yPercent: 110, rotate: 4 }, {
    yPercent: 0,
    rotate: 0,
    duration: 0.7,
    ease: "power2.inOut",
    stagger: 0.03,
    delay: 0.3,
  })
  gsap.fromTo(blocks, { opacity: 0 }, {
    opacity: 1,
    duration: 0.45,
    ease: "power2.inOut",
    stagger: 0.04,
    delay: 0.35,
  })
  // text now has its own layer: labels settle, values rise out of the
  // sweep, links fade up last (user request 2026-09)
  gsap.fromTo(labels, { opacity: 0, y: 10 }, {
    opacity: 0.4,
    y: 0,
    duration: 0.5,
    ease: "power2.inOut",
    stagger: 0.05,
    delay: 0.45,
  })
  gsap.fromTo(values, { opacity: 0, y: 22 }, {
    opacity: 1,
    y: 0,
    duration: 0.6,
    ease: "power3.out",
    stagger: 0.08,
    delay: 0.55,
  })
  // ABOUT prose decodes like the gear line, a beat earlier
  const prose = el.querySelector(".info-about")
  if (prose)
    gsap.to(prose, {
      duration: 1.8,
      ease: "none",
      delay: 0.65,
      scrambleText: {
        text: ABOUT_TEXT,
        chars: "upperCase",
        speed: 0.4,
        revealDelay: 0.3,
      },
    })
  // gear line: scramble → decode, after the values settle
  if (gear)
    gsap.to(gear, {
      duration: 1.4,
      ease: "none",
      delay: 0.9,
      scrambleText: { text: GEAR_TEXT, chars: "upperCase", speed: 0.4, revealDelay: 0.3 },
    })
  // darkroom develop: the portrait resolves like a print in a tray
  gsap.fromTo(portrait, { scale: 1.06, opacity: 0, filter: "grayscale(1) contrast(1.35) blur(10px)" }, {
    scale: 1,
    opacity: 0.82,
    filter: "grayscale(0) contrast(1) blur(0px)",
    duration: 1.1,
    ease: "power2.inOut",
    delay: 0.45,
  })
  gsap.fromTo(links, { opacity: 0, y: 8 }, {
    opacity: 0.38,
    y: 0,
    duration: 0.5,
    ease: "power2.inOut",
    stagger: 0.06,
    delay: 0.7,
  })
  gsap.fromTo(policy, { opacity: 0 }, {
    opacity: 1,
    duration: 0.5,
    ease: "power2.inOut",
    delay: 0.8,
  })
}
const infoExit = fadeExit(0.5)

// INFO overlay view — extracted from App.tsx with explicit props; the
// Transition wrapper and its enter/exit choreography moved with the JSX.
export default function InfoOverlay({
  infoOpen,
  infoLayerRef,
  isDark,
  fg,
  cat,
  mode,
}: {
  infoOpen: boolean
  infoLayerRef: React.RefObject<HTMLDivElement | null>
  isDark: boolean
  fg: string
  cat: CatFilter
  mode: Mode
}) {
  const close = () => {
    // RP contact close (layout.js @29048): the contact page fades ITSELF
    // out — 1s power4.out (0.5s <800px) — and the route pops in the
    // fade's onComplete. The wall's return-park fly-in then follows via
    // restoreFromInfo.
    const el = infoLayerRef.current
    if (!el) {
      nav(mainHref(cat, mode))
      return
    }
    gsap.killTweensOf(el)
    // shutter closes — the reverse sweep of the enter reveal
    gsap.to(el, {
      clipPath: "inset(0 0 100% 0)",
      duration: window.innerWidth >= 800 ? 0.6 : 0.4,
      ease: "power4.inOut",
      onComplete: () => nav(mainHref(cat, mode)),
    })
  }
  // Escape closes INFO — same choreography as the [CLOSE] button.
  useEffect(() => {
    if (!infoOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [infoOpen, cat, mode])
  return (
    <Transition show={infoOpen} enter={infoEnter} exit={infoExit}>
      <div
        ref={infoLayerRef}
        data-lenis-prevent
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 550,
          background: isDark ? "rgba(8,8,8,0.97)" : "rgba(254,254,254,0.97)",
          backdropFilter: "blur(4px)",
          display: "flex",
          flexDirection: "column",
          padding: "80px clamp(20px, 5vw, 40px) 200px",
          overflowY: "auto",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            marginBottom: 52,
          }}
        >
          <div
            className="info-title"
            style={{
              ...DISPLAY,
              fontSize: "clamp(48px, 6.8vw, 98px)",
              lineHeight: 0.9,
              color: fg,
            }}
          >
            <Chars
              text="Info"
              charStyle={{
                ...DISPLAY,
                fontSize: "clamp(48px, 6.8vw, 98px)",
                lineHeight: 0.9,
                color: fg,
              }}
            />
          </div>
          <button
            className="info-block"
            onClick={close}
            style={{
              ...MONO,
              fontSize: 11,
              color: fg,
              background: "none",
              border: "1px solid var(--fg)",
              padding: "4px 10px",
              cursor: "pointer",
              marginTop: 10,
            }}
          >
            [CLOSE]
          </button>
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns:
              "repeat(auto-fit, minmax(min(320px, 100%), 1fr))",
            gap: 48,
            maxWidth: "100%",
          }}
        >
          <div>
            <div className="info-block" style={{ marginBottom: 36 }}>
              <div
                className="info-label"
                style={{
                  ...MONO,
                  fontSize: 10,
                  color: fg,
                  opacity: 0.4,
                  marginBottom: 5,
                }}
              >
                LOCAL TIME
              </div>
              <div
                className="info-value"
                style={{
                  ...DISPLAY,
                  fontSize: 28,
                  color: fg,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <LocalTime />
              </div>
            </div>
            <div className="info-block" style={{ marginBottom: 36 }}>
              <div
                className="info-label"
                style={{
                  ...MONO,
                  fontSize: 10,
                  color: fg,
                  opacity: 0.4,
                  marginBottom: 5,
                }}
              >
                CONTACT
              </div>
              <a
                className="info-value"
                href="mailto:1162844453@qq.com"
                style={{
                  ...DISPLAY,
                  fontSize: 20,
                  color: fg,
                  textDecoration: "none",
                  display: "block",
                  borderBottom: "1px solid var(--fg)",
                  paddingBottom: 8,
                }}
              >
                1162844453@QQ.COM
              </a>
            </div>
            <div className="info-block" style={{ marginBottom: 36 }}>
              <div
                className="info-label"
                style={{
                  ...MONO,
                  fontSize: 10,
                  color: fg,
                  opacity: 0.4,
                  marginBottom: 6,
                }}
              >
                BASED IN
              </div>
              <div className="info-value" style={{ ...MONO, fontSize: 12, color: fg }}>
                SHANGHAI, CHINA
              </div>
            </div>
            <div className="info-block" style={{ display: "flex", gap: 24 }}>
              {[
                ["GITHUB", "https://github.com/UNborracho"],
                ["UNSPLASH", "https://unsplash.com/@_vag4b0nd_"],
                ["REDNOTE", "https://xhslink.cn/m/5autIUSsSVM"],
              ].map(([label, href]) => (
                <a
                  key={label}
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  data-cursor
                  style={{
                    ...MONO,
                    fontSize: 10,
                    color: fg,
                    opacity: 0.38,
                    textDecoration: "none",
                  }}
                  className="info-link"
                >
                  {label}
                </a>
              ))}
            </div>
          </div>
          <div
            style={{
              width: "100%",
              aspectRatio: "3/4",
              background: "var(--bg-soft)",
              overflow: "hidden",
            }}
          >
            <img
              className="info-portrait"
              src={AVATAR?.src ?? ""}
              alt="Photographer portrait"
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                display: "block",
                opacity: 0.82,
                willChange: "transform",
              }}
            />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 36 }}>
            <div className="info-block">
              <div
                className="info-label"
                style={{
                  ...MONO,
                  fontSize: 10,
                  color: fg,
                  opacity: 0.4,
                  marginBottom: 8,
                }}
              >
                ABOUT
              </div>
              <p
                className="info-about"
                style={{
                  ...MONO,
                  fontSize: 12,
                  lineHeight: 1.9,
                  letterSpacing: "0.02em",
                  color: fg,
                  opacity: 0.75,
                  maxWidth: 320,
                  margin: 0,
                }}
              >
                I&apos;m Spike Hu, a photographer based in Shanghai. My
                personal work leans toward landscape — the plateau light of
                western Sichuan, the long empty distances of China&apos;s
                northwest — rendered with a film-emulation eye: Kodak
                Vision3 5207, Portra 400, muted color and honest grain.
                I&apos;m a VCG-certified photographer (Visual China Group).
                I shoot
                what&apos;s already there: no briefs, no sets, no staging.
              </p>
            </div>
            <div className="info-block">
              <div
                className="info-label"
                style={{
                  ...MONO,
                  fontSize: 10,
                  color: fg,
                  opacity: 0.4,
                  marginBottom: 6,
                }}
              >
                GEAR
              </div>
              {/* text injected by the ScrambleText tween; height reserved
                  for two lines so the typing causes no layout shift */}
              <div
                className="info-gear"
                style={{
                  ...MONO,
                  fontSize: 11,
                  lineHeight: 1.7,
                  letterSpacing: "0.02em",
                  color: fg,
                  minHeight: 38,
                  maxWidth: 320,
                }}
              />
            </div>
          </div>
        </div>
        {/* policy pages pending — re-enable (display:flex) when URLs exist */}
        <div
          className="info-policy"
          style={{
            position: "absolute",
            bottom: 20,
            left: 40,
            display: "none",
            gap: 24,
          }}
        >
          {["PRIVACY POLICY", "COOKIE POLICY"].map((l) => (
            <span
              key={l}
              style={{
                ...MONO,
                fontSize: 9,
                color: fg,
                opacity: 0.28,
                cursor: "pointer",
              }}
            >
              {l}
            </span>
          ))}
        </div>
      </div>
    </Transition>
  )
}
