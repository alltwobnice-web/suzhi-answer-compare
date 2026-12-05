/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
// In-page timing helpers shared by perf:check and seta:run. HELPERS runs inside the page (page.evaluate); it installs
// window.__perf. tsx wraps named inner functions with __name, so shim `globalThis.__name = f => f` in the page first.

/** In-page helpers: settle (time until the screen stops changing), long tasks, frame timing. */
export const HELPERS = () => {
  const w = window as unknown as Record<string, unknown>
  if (w.__perf) return
  const lt: [number, number][] = []
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) lt.push([e.startTime, e.duration]) }).observe({ type: 'longtask' as PerformanceEntry['entryType'] as never, buffered: true }) } catch { /* no longtask API */ }
  // Until the screen stops changing: the paint of the first frame that starts after the last DOM mutation (a frame's
  // rendering is done when a task queued from its requestAnimationFrame runs), confirmed by two more quiet frames.
  const settle = (t0: number, cap = 8000) => new Promise<number>(res => {
    let last = performance.now(), painted = 0, quiet = 0
    const mo = new MutationObserver(() => { last = performance.now(); painted = 0; quiet = 0 })
    mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
    const tick = () => {
      const start = performance.now()
      setTimeout(() => {
        const now = performance.now()
        if (last <= start) { if (!painted) painted = now; quiet++ }
        if (quiet >= 3 || now - t0 > cap) { mo.disconnect(); res(Math.max(0, (painted || now) - t0)) } else requestAnimationFrame(tick)
      }, 0)
    }
    requestAnimationFrame(tick)
  })
  /** Until `sel` is on screen: the paint of the frame where it first exists (animations after it are not waited for). */
  const shown = (sel: string, t0: number, cap = 20000) => new Promise<number>(res => {
    const f = () => { if (document.querySelector(sel)) setTimeout(() => res(performance.now() - t0), 0); else if (performance.now() - t0 > cap) res(-1); else requestAnimationFrame(f) }
    requestAnimationFrame(f)
  })
  /** Until `sel` exists, then settled; -1 when it never shows. */
  const appear = (sel: string, t0: number, cap = 20000) => new Promise<number>(res => {
    const f = () => { if (document.querySelector(sel)) void settle(t0).then(res); else if (performance.now() - t0 > cap) res(-1); else requestAnimationFrame(f) }
    f()
  })
  w.__perf = {
    settle,
    long: (a: number, b: number) => lt.filter(([s, d]) => s + d > a && s < b).reduce((n, [, d]) => n + d, 0),
    click: async (sel: string, i = 0) => { const el = document.querySelectorAll<HTMLElement>(sel)[i]; if (!el) return -1; const t0 = performance.now(); el.click(); return settle(t0) },
    clickUntil: async (sel: string, i: number, until: string) => { const el = document.querySelectorAll<HTMLElement>(sel)[i]; if (!el) return -1; const t0 = performance.now(); el.click(); return appear(until, t0) },
    clickShown: async (sel: string, i: number, until: string) => { const el = document.querySelectorAll<HTMLElement>(sel)[i]; if (!el) return -1; const t0 = performance.now(); el.click(); return shown(until, t0) },
    clickText: async (sel: string, text: string) => { const el = [...document.querySelectorAll<HTMLElement>(sel)].find(e => e.textContent?.includes(text)); if (!el) return -1; const t0 = performance.now(); el.click(); return settle(t0) },
    landing: async () => { for (let k = 0; k < 80 && !document.querySelector('.kpis'); k++) { const b = document.querySelector<HTMLButtonElement>('.bbar .icon-btn'); if (!b || b.disabled) break; b.click(); await settle(performance.now()) } return !!document.querySelector('.kpis') },
    type: async (sel: string, text: string) => {
      const el = document.querySelector<HTMLInputElement>(sel)!, set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      const out: number[] = []
      for (let i = 1; i <= text.length; i++) { const t0 = performance.now(); set.call(el, text.slice(0, i)); el.dispatchEvent(new Event('input', { bubbles: true })); out.push(await settle(t0)) }
      return out
    },
    heap: () => Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1048576)
  }
}
export type PerfApi = { settle(t0: number, cap?: number): Promise<number>; long(a: number, b: number): number; click(sel: string, i?: number): Promise<number>; clickUntil(sel: string, i: number, until: string): Promise<number>; clickShown(sel: string, i: number, until: string): Promise<number>; clickText(sel: string, text: string): Promise<number>; landing(): Promise<boolean>; type(sel: string, text: string): Promise<number[]>; heap(): number }
