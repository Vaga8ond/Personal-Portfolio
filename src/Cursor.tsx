import { useEffect, useRef, useState } from 'react'
import gsap from 'gsap'

// Global blurred-dot custom cursor.
//  - only on fine pointers (mouse); touch keeps the native cursor
//  - white dot + mix-blend-mode: difference → always visible over any bg/photo
//  - follow via gsap.quickTo (power2.out) for a soft trailing feel
//  - the dot IS the cursor (user request 2026-09): native cursor hidden,
//    no ring morph on hover
export default function Cursor() {
  const dotRef = useRef<HTMLDivElement>(null)
  const [enabled, setEnabled] = useState(false)

  // detect fine pointer once
  useEffect(() => {
    setEnabled(typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches)
  }, [])

  useEffect(() => {
    if (!enabled) return
    const dot = dotRef.current
    if (!dot) return

    // the dot IS the cursor now (user request 2026-09) — hide the native one
    document.documentElement.classList.add('cursor-dot-active')

    const xTo = gsap.quickTo(dot, 'x', { duration: 0.5, ease: 'power2.out' })
    const yTo = gsap.quickTo(dot, 'y', { duration: 0.5, ease: 'power2.out' })

    let first = true
    const onMove = (e: PointerEvent) => {
      if (first) {
        gsap.set(dot, { x: e.clientX, y: e.clientY, opacity: 1 })
        first = false
      }
      xTo(e.clientX)
      yTo(e.clientY)
    }
    const onLeave = () => gsap.to(dot, { opacity: 0, duration: 0.25, ease: 'power2.inOut' })
    const onEnter = () => gsap.to(dot, { opacity: 1, duration: 0.25, ease: 'power2.inOut' })

    window.addEventListener('pointermove', onMove, { passive: true })
    document.addEventListener('pointerleave', onLeave)
    document.addEventListener('pointerenter', onEnter)

    return () => {
      document.documentElement.classList.remove('cursor-dot-active')
      window.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerleave', onLeave)
      document.removeEventListener('pointerenter', onEnter)
    }
  }, [enabled])

  if (!enabled) return null
  return <div ref={dotRef} className="cursor-dot" aria-hidden />
}
