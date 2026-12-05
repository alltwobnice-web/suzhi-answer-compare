import type { SideText } from '../../../src/shared/compare.ts'

// cmp-1 and cmp-2 ask for the cards directly. cmp-3 asks for an overall analysis and the core relation first,
// and puts each card's relation after the two claims, so the label is written after the reasoning.
// cmp-4 = cmp-3 plus the cmp-2 rule for vague answers and a rule that reasons and examples are not conditions.
const vague = `
只说“看情况”“因人而异”“说不好”之类、却没有说明依据什么情况判断的一方，视为未就该议题表态：addressed 为 false，claim 为空字符串。如果作者写明了看什么情况（例如“基础好的……，基础差的……”），则算表态，把这些情况写进 conditions。`
const reasons = `
scope 和 conditions 只写作者明确用来限定建议适用范围的对象、目标或前提。作者用来论证主张的理由、评价侧重点和举的例子（如亲身经历、他人事例或具体案例），只要不是用来限定适用范围的，都不算条件；如果双方针对的对象、目标和前提实质相同（或都未限定不同条件）而建议相反，即使理由或举例不同，也是 same_condition_conflict。`
const versions = {
  'cmp-1': { analysisFirst: false, rules: '' },
  'cmp-2': { analysisFirst: false, rules: vague + `
relation 必须与你写下的双方 claim 一致：双方 claim 主张的是同一做法时，不能标为 same_condition_conflict；标为 same_condition_conflict 时，双方 claim 必须给出相反的做法。作者转述的他人观点只用于理解上下文，不作为判断 relation 的依据。` },
  'cmp-3': { analysisFirst: true, rules: '' },
  'cmp-4': { analysisFirst: true, rules: vague + reasons },
}
export type PromptVersion = keyof typeof versions
export const defaultPromptVersion = 'cmp-1'
export const analysisFirst = (version: PromptVersion) => versions[version].analysisFirst

export function readPromptVersion(value: string = defaultPromptVersion, name = 'PROMPT_VERSION'): PromptVersion {
  if (!Object.hasOwn(versions, value)) throw new Error(`${name} 必须为 cmp-1、cmp-2、cmp-3 或 cmp-4。`)
  return value as PromptVersion
}

export interface Message { role: 'system' | 'user'; content: string }

const positions = '分别写出甲、乙的主张、适用对象（scope，如起点、人群、目标）、依赖的前提（conditions），并给出支持主张的原文引文。原文未说明的对象或前提用空数组。'
const attribution = '区分作者本人的主张和转述的观点。“有人说”“导师认为”“网上常说”等转述，只有作者自己表示赞同时才算作者的主张。注意否定和让步：“不是说不要 X，而是 Y”的主张是 Y。'
const relations = '只能取 agree（结论一致）、different_conditions（结论看似不同但适用对象或前提不同）、same_condition_conflict（同样对象和前提下建议相反）、insufficient（材料不足，至少一方未就此表态或无法确定关系）。'
const tail = `某一方未就议题表态时，addressed 为 false，claim 为空字符串，quotes 为空数组。
引文 text 必须从对应段落逐字复制，长度 6–40 字。para 使用从 1 起的段号，[A1] 写 1，[B2] 写 2。`
const position = '{"addressed":true,"claim":"","scope":[],"conditions":[],"quotes":[{"para":1,"text":""}]}'

export function comparePrompt(a: SideText, b: SideText, version: PromptVersion = defaultPromptVersion): Message[] {
  function passage(side: SideText, label: string, prefix: string) {
    const note = side.kind === 'zhihu_summary' ? '（平台提供的摘要，可能被截断。未出现的内容不要推测。）' : ''
    return `【回答${label}】${note}\n` + side.paragraphs.map((p, i) => `[${prefix}${i + 1}] ${p}`).join('\n')
  }
  const head = `下面是两篇回答，段落已编号。
${passage(a, '甲', 'A')}
${passage(b, '乙', 'B')}

`
  const { rules } = versions[version]
  const task = analysisFirst(version) ? `先分析，后判定。按 JSON 的字段顺序作答：
analysis：用 3–6 句话写出两篇回答针对的核心问题，甲、乙作者本人各自的结论（不是转述的观点），各自针对的对象和依赖的前提，以及双方是否都就核心问题表了态。
core_relation：根据 analysis 判断双方在核心问题上的关系；没有可比较的议题时填 insufficient。
cards：可以比较的具体议题，最多 5 个。第一张卡写核心问题上的分歧或共识，它的 relation 必须与 core_relation 相同。每个议题只比较一个具体主张，没有可比较的议题时返回空的 cards 数组。每张卡先写双方的主张，再写理由和关系。
${positions}
${attribution}${rules}
core_relation 和 relation ${relations}
${tail}
JSON 格式：{"analysis":"","core_relation":"","cards":[{"issue":"","a":${position},"b":${position},"why":"一句话理由","relation":""}]}` : `找出两篇回答可以比较的具体议题，最多 5 个。第一张卡写两篇回答最核心的分歧或共识。每个议题只比较一个具体主张，没有可比较的议题时返回空的 cards 数组。
${positions}
${attribution}${rules}
relation ${relations}
${tail}
JSON 格式：{"cards":[{"issue":"","relation":"","why":"一句话理由","a":${position},"b":${position}}]}`
  return [
    { role: 'system', content: '你是文本对照助手。只依据用户给出的两段文字作答，不检索，不补充外部信息，不给出链接。只输出一个 JSON 对象，不要 Markdown 代码块，不要其他文字。' },
    { role: 'user', content: head + task },
  ]
}
