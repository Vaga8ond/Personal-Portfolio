import Transition from "../Transition"
import type { WallPhoto } from "../shared"
import { masonryEnter, masonryExit } from "./preload"

interface Props {
  show: boolean
  pool: WallPhoto[]
  onHover: (w: WallPhoto | null) => void
  onPick: (w: WallPhoto) => void
}

// DOM masonry — rendered for no-WebGL devices AND as the gallery's
// error-boundary fallback (one definition, two consumers)
export default function MasonryGrid({ show, pool, onHover, onPick }: Props) {
  return (
    <Transition show={show} enter={masonryEnter} exit={masonryExit}>
      <section
        style={{
          paddingTop: 80,
          paddingBottom: 260,
          paddingLeft: "clamp(16px, 4vw, 40px)",
          paddingRight: "clamp(16px, 4vw, 40px)",
        }}
        onMouseLeave={() => onHover(null)}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns:
              "repeat(auto-fill, minmax(min(240px, 44vw), 1fr))",
            gap: 28,
            alignItems: "start",
          }}
        >
          {pool.map((wp) => (
            <button
              data-cursor
              className="masonry-card"
              key={`${wp.series.slug}-${wp.index}`}
              style={{
                aspectRatio: `${wp.photo.w} / ${wp.photo.h}`,
                overflow: "hidden",
                cursor: "pointer",
                background: "var(--bg-soft)",
                position: "relative",
                // button reset: the card must not look like a form control
                padding: 0,
                border: "none",
                display: "block",
                width: "100%",
                textAlign: "inherit",
                font: "inherit",
              }}
              onMouseEnter={() => onHover(wp)}
              onClick={() => onPick(wp)}
            >
              <img
                src={wp.photo.thumb}
                alt={`${wp.series.name} ${wp.index + 1}`}
                loading="lazy"
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  display: "block",
                }}
              />
            </button>
          ))}
        </div>
      </section>
    </Transition>
  )
}
