/// <reference lib="dom" />
// In-page contrast audit (runs inside the page via page.evaluate): every visible piece of text under `root`, its
// colour against the background it sits on (backgrounds composed up the tree, semi-transparent ones blended), and
// the WCAG ratio. Returns the pieces below `min`, worst first. Text in SVG and in elements faded on purpose (opacity
// below 1 along the way: dimmed lines, the graph's base layer) is left out; so is text a fixed overlay covers.
export const CONTRAST = (args: { root: string; min: number }) => {
  type C = [number, number, number, number]
  const parse = (s: string): C => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return [0, 0, 0, 0]; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1] }
  const over = (top: C, bot: C): C => { const a = top[3] + bot[3] * (1 - top[3]); if (!a) return [0, 0, 0, 0]; return [0, 1, 2].map(i => (top[i] * top[3] + bot[i] * bot[3] * (1 - top[3])) / a).concat(a) as C }
  const lum = (c: C) => { const f = (v: number) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4) }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]) }
  const bgOf = (el: Element | null): C => {
    const layers: C[] = []
    for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c[3] > 0) { layers.push(c); if (c[3] >= 1) break } }
    let acc: C = parse(getComputedStyle(document.body).backgroundColor); if (acc[3] < 1) acc = [255, 255, 255, 1]
    for (let i = layers.length - 1; i >= 0; i--) acc = over(layers[i], acc)
    return acc
  }
  const faded = (el: Element) => { for (let e: Element | null = el; e; e = e.parentElement) if (+getComputedStyle(e).opacity < 1) return true; return false }
  const out: { text: string; cls: string; ratio: number; fg: string; bg: string; size: string }[] = [], seen = new Set<Element>()
  const root = document.querySelector(args.root); if (!root) return out
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement; if (!el || seen.has(el) || !n.textContent?.trim() || el.closest('svg')) continue
    seen.add(el)
    const r = el.getBoundingClientRect(); if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue
    // a marker drawn as a background image (the reader's highlight) is not a background colour: left out
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.backgroundImage !== 'none' || faded(el)) continue
    const hit = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.left + Math.min(r.width / 2, 8))), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)))
    if (hit && !el.contains(hit) && !hit.contains(el)) continue // under an overlay
    const bg = bgOf(el), fg = over(parse(cs.color), bg), L1 = lum(fg), L2 = lum(bg)
    const ratio = (Math.max(L1, L2) + .05) / (Math.min(L1, L2) + .05)
    if (ratio < args.min) out.push({ text: n.textContent.trim().slice(0, 24), cls: (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : el.tagName.toLowerCase()), ratio: Math.round(ratio * 100) / 100, fg: cs.color, bg: `rgb(${bg.slice(0, 3).map(Math.round).join(',')})`, size: cs.fontSize })
  }
  return out.sort((a, b) => a.ratio - b.ratio)
}
