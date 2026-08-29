/** Pure roster classification for the wave grammar (filter requeue +
 *  overview↔list view transitions) — NO three.js dependency, unit-tested
 *  in roster.test.ts.
 *
 *  Sources are classified by stable photo KEY (thumb), never by slot
 *  index; mid-flight states classify against the TARGET so rapid clicks
 *  converge. Returns:
 *   - survivors    → newRoster[ti] filled, plane keeps its photo
 *   - carriers     → hidden surplus planes that carry entering photos
 *   - rePurposed   → visible ex-leavers borrowed as carriers (their exit
 *                    flight carries the offscreen probe → entry)
 *   - nonSurvivors → everything that flies out (incl. unused borrowed)
 *  With idlePool === null, hidden non-matching sources become idle
 *  carriers themselves (view transition); the requeue passes the hidden
 *  NON-ROW planes as a separate idlePool instead (its sources are the
 *  whole current row — hidden row planes still exit, not idle). */
export function classifyRoster<S extends { visible: boolean }>(
  sources: S[],
  keyOf: (m: S) => string | null,
  keys: string[],
  idlePool: S[] | null,
): {
  usedT: Set<number>
  newRoster: (S | null)[]
  nonSurvivors: S[]
  carriers: S[]
  rePurposed: S[]
} {
  const usedT = new Set<number>()
  const newRoster: (S | null)[] = new Array(keys.length).fill(null)
  const nonSurvivors: S[] = []
  const idle: S[] = []
  for (const m of sources) {
    const key = keyOf(m)
    const ti = key ? keys.indexOf(key) : -1
    if (ti >= 0 && !usedT.has(ti)) {
      usedT.add(ti)
      newRoster[ti] = m
    } else if (idlePool === null && !m.visible) idle.push(m)
    else nonSurvivors.push(m)
  }
  if (idlePool) idle.push(...idlePool)
  // carriers for entering photos: hidden surplus planes first, then
  // re-purposed ex-leavers; any surplus left flies out as leavers
  const open = keys.map((_, ti) => ti).filter((ti) => !usedT.has(ti))
  const carriers = idle.slice(0, open.length)
  const rePurposed = nonSurvivors.slice(
    0,
    Math.max(0, open.length - carriers.length),
  )
  open.forEach((ti, k) => {
    const m = carriers[k] ?? rePurposed[k - carriers.length]
    if (m) newRoster[ti] = m
  })
  return { usedT, newRoster, nonSurvivors, carriers, rePurposed }
}
