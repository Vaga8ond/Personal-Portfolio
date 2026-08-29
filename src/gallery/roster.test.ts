import { describe, expect, it } from "vitest"
import { classifyRoster } from "./roster"

// Minimal stand-ins for THREE.Mesh — the classifier only reads `visible`
// plus whatever the keyOf predicate extracts.
interface Fake {
  key: string | null
  visible: boolean
}
const keyOf = (m: Fake) => m.key
const R = (sources: Fake[], keys: string[], idlePool: Fake[] | null = null) =>
  classifyRoster(sources, keyOf, keys, idlePool)

describe("classifyRoster", () => {
  it("matches survivors by photo key; first duplicate wins, the rest leave", () => {
    const a1: Fake = { key: "a", visible: true }
    const a2: Fake = { key: "a", visible: true }
    const { newRoster, usedT, nonSurvivors } = R([a1, a2], ["a", "b"])
    expect(newRoster[0]).toBe(a1)
    expect(usedT.has(0)).toBe(true)
    expect(nonSurvivors).toEqual([a2]) // duplicate photo on another plane
  })

  it("null keys never match a target (survivor set stays empty)", () => {
    const x: Fake = { key: null, visible: true }
    const { usedT, nonSurvivors, rePurposed } = R([x], ["a"])
    expect(usedT.size).toBe(0)
    // never a survivor — it flies out with the exits…
    expect(nonSurvivors).toEqual([x])
    // …and with no idle pool it is borrowed as the entering carrier
    expect(rePurposed).toEqual([x])
  })

  it("hidden non-matching sources become idle carriers when no idlePool (view transition)", () => {
    const h: Fake = { key: "z", visible: false }
    const { newRoster, nonSurvivors } = R([h], ["a"])
    expect(newRoster[0]).toBe(h) // revived as the entering photo's carrier
    expect(nonSurvivors).toEqual([])
  })

  it("idlePool members serve as carriers before borrowing visible leavers", () => {
    const pool: Fake = { key: null, visible: false }
    const leaver: Fake = { key: "gone", visible: true }
    const { newRoster, nonSurvivors, rePurposed } = R([leaver], ["a"], [pool])
    expect(newRoster[0]).toBe(pool)
    expect(rePurposed).toEqual([])
    expect(nonSurvivors).toEqual([leaver])
  })

  it("borrows visible leavers (rePurposed) only to fill the remaining opens", () => {
    const l1: Fake = { key: "x", visible: true }
    const l2: Fake = { key: "y", visible: true }
    const l3: Fake = { key: "w", visible: true }
    const { newRoster, nonSurvivors, rePurposed } = R([l1, l2, l3], ["a", "b"])
    expect(rePurposed).toEqual([l1, l2]) // two opens, no idle pool
    expect(newRoster[0]).toBe(l1)
    expect(newRoster[1]).toBe(l2)
    // borrowed planes STILL share the exit flight (their probe owns entry)
    expect(nonSurvivors).toEqual([l1, l2, l3])
  })

  it("opens beyond every available plane stay null", () => {
    const h: Fake = { key: null, visible: false }
    const { newRoster } = R([h], ["a", "b", "c"])
    expect(newRoster).toEqual([h, null, null])
  })

  it("classifies mid-flight planes by their target key (want semantics)", () => {
    // keyOf reads the PENDING photo — a plane becoming "b" is a survivor
    const becoming: Fake = { key: "b", visible: true }
    const { newRoster, nonSurvivors } = R([becoming], ["b"])
    expect(newRoster[0]).toBe(becoming)
    expect(nonSurvivors).toEqual([])
  })
})
