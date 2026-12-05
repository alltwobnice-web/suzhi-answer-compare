/// <reference lib="webworker" />
// Work for the graph that would otherwise hold up the page's thread when a set-A graph opens:
//  - parse: decode and parse a run's knowledge_graph.json (3 MB); null when it cannot be parsed, as api.read gives
//    for any unreadable product;
//  - measure: the advance of each character in each font (the graph engine sizes text from these). The first time
//    a glyph is measured costs far more than later times (~70 ms for a set-A graph's labels on the page's thread).
type Req = { id: number; op: 'parse'; bytes: Uint8Array } | { id: number; op: 'measure'; chars: Record<string, string> }
let ctx: OffscreenCanvasRenderingContext2D | null = null
self.onmessage = (e: MessageEvent<Req>) => {
  const q = e.data
  if (q.op === 'parse') {
    let graph: unknown = null
    try { graph = JSON.parse(new TextDecoder().decode(q.bytes)) } catch { /* unreadable: null */ }
    postMessage({ id: q.id, graph })
    return
  }
  ctx ??= new OffscreenCanvas(1, 1).getContext('2d')!
  const widths: Record<string, number[]> = {}
  for (const [font, s] of Object.entries(q.chars)) { ctx.font = font; widths[font] = [...s].map(c => ctx!.measureText(c).width) }
  postMessage({ id: q.id, widths })
}
