// What the built-in backend must reproduce for the public dev-02 (m0:check S6, m1:flow F5): the release's own sealed
// build of dev-02 from the platform's 0612 parse. It changes with the backend (src/shared/pins.ts): for B1, B1's
// sealed dev-02 graph (built by the frozen B1 ZIP from the preserved parses the user chose on 10-09).
import { join } from 'node:path'

const OUT = join(__dirname, '..', '..', 'task2-skill', 'out')
export const BASELINE = {
  label: '已冻结 B1（0.7.17-x6.18）的封存图谱',
  dev02Graph: join(OUT, 'b1-freeze-20261009-01', 'graphs', 'dev02', 'knowledge_graph.json'),
  /** seta:run: the release's sealed set A graph, built from the platform parse with the platform's D01 vision result */
  setAGraph: join(OUT, 'b1-freeze-20261009-01', 'graphs', 'set_a', 'knowledge_graph.json')
}
