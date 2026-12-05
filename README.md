# 溯知·回答对照

知乎同一个问题下，常有两篇高赞回答看起来说法相反。溯知·回答对照把两篇回答并排拆开：逐条列出双方各自的主张、对谁成立、依赖什么条件，判断两人在每个议题上是**结论一致、条件不同、同条件下结论相反，还是材料不足**。每条判断都附原文引文，引文由服务端逐字核对，点开即可看双栏全文和高亮。

知乎黑客松 S3 参赛作品（AI × 知识与探索），单人开发。

- 下载：[下载页](https://suzhi-download-constitutional-cobra-d1a78106eaf.webapps.tcloudbase.com/)（国内）· [GitHub Release](https://github.com/alltwobnice-web/suzhi-answer-compare/releases/tag/v0.5.0)（备用）
- 演示视频：[B 站](https://www.bilibili.com/video/BV1TTCAz7E17)（2 分 50 秒）
- 体验：Windows 桌面应用，下载解压后双击 `Suzhi.exe`，首页点“知乎回答对照”→“一键示例”→“对照两篇回答”。需要联网，不需要账号或密钥。
- 演示三步（自撰示例，甲不变，乙换三种说法）：乙谈已有基础者 → 条件不同；乙也谈零基础者但建议相反 → 同条件下结论相反；乙只讲经历 → 材料不足。

## 仓库结构

| 路径 | 内容 |
|---|---|
| `server/zhihu-compare/` | 对照服务。Node.js 24，零第三方依赖，直接以类型剥离运行 TypeScript。部署在腾讯云 CloudBase 云托管 |
| `server/zhihu-compare/src/prompt.ts` | 提示词各版本；上线版本为“先分析、后判定”（`cmp-3`） |
| `server/zhihu-compare/src/parse.ts`、`verify.ts` | 模型输出的格式与一致性检查；引文逐字核对与定位 |
| `server/zhihu-compare/src/answers.ts` | 调用知乎开放平台“问题下回答”接口，规范化为纯文本段落 |
| `server/zhihu-compare/src/models.ts` | 知乎直答（主模型）与 GLM（兜底）的调用、重试与限流处理 |
| `server/zhihu-compare/eval/` | 评测命令：产品与“直接问模型”基线并跑、节流、原始响应归档、评分表 |
| `server/zhihu-compare/test/` | 服务端自动化测试（135 项，离线，不联网） |
| `src/shared/compare.ts` | 客户端与服务端共用的接口类型和文本规范化函数 |
| `src/renderer/src/components/Compare*.tsx`、`state/compare.ts` | 桌面端对照页：输入、议题卡片、双栏对照阅读、对照笔记 |
| `src/main/compare.ts` | 桌面主进程：调用服务、保存对照结果与笔记、打开原回答 |
| `scripts/compare-check.ts` | 对照页的界面自动检查（Electron + 离线夹具） |
| `evaluation/` | 四批自撰样例及参考答案（见下） |
| `docs/接口契约_v1.md` | 接口与数据契约 |

其余目录是“溯知”原有的可追溯知识图谱工作台（作者此前的作品，首页下方仍保留）。它依赖一个不随本仓库发布的固定版本解析后端，所以在本仓库里 `npm run setup` 无法完成；回答对照部分不受影响。

## 要不要填 API Key

| 想做什么 | 需要的 Key | 说明 |
|---|---|---|
| 用下载的安装包体验 | 不需要 | 客户端内置作者部署的对照服务地址 |
| 从源码运行桌面端 | 不需要 | 同样连接作者部署的服务；也可以用离线夹具，完全不联网 |
| 跑服务端测试 | 不需要 | 135 项测试全部离线，不访问任何上游 |
| 自己部署对照服务、跑在线评测 | 需要你自己的知乎开放平台凭证；GLM 兜底可选 | 只从环境变量读取，不写进源码，本仓库不含任何 Key |

## 运行

需要 Windows 10/11 x64 和 Node.js 24。以下命令在 PowerShell 中、项目根目录下运行。

服务端测试（不需要安装依赖，也不需要 Key）：

```powershell
npm run zhihu:server:test
```

桌面端（`npm install` 会联网下载 Electron 等依赖）：

```powershell
npm install
npm run dev                                                     # 连接作者部署的服务
$env:SUZHI_COMPARE_MOCK = "scripts/fixtures/compare-mock"; npm run dev   # 离线夹具，不联网
npm run compare:check                                           # 对照页界面自动检查
```

打开后在首页点“知乎回答对照”。源码运行时状态栏会显示“核验未通过”，指的是知识图谱工作台的解析后端没有安装（见上文），不影响回答对照。

自己部署服务（需要自己的凭证）：

```powershell
$env:ZHIHU_ACCESS_SECRET = "<你的知乎开放平台凭证>"
$env:DAILY_ANSWERS_CAP = "60"; $env:DAILY_COMPARE_CAP = "60"; $env:PROMPT_VERSION = "cmp-3"
# 可选 GLM 兜底：$env:LLM_BASE_URL、$env:LLM_MODEL、$env:LLM_API_KEY
npm run zhihu:server                                            # 默认监听 3000 端口
$env:SUZHI_COMPARE_URL = "http://localhost:3000"; npm run dev   # 让桌面端连本地服务
```

环境变量的完整说明见 `server/zhihu-compare/README.md` 和 `server/zhihu-compare/deploy/部署说明.md`。

## 评测

`evaluation/samples/` 是四批自撰的“同一问题下两篇回答”，`evaluation/gold/` 是对应的参考答案。每批覆盖四种关系，刻意埋入易错点（转述后反驳、否定与让步、只说“看情况”、摘要截断、同人群不同目标、理由不同等）。参考答案由三方独立标注、一致才采用，并经作者逐条核对。每次改提示词后都换一批新样例评测，提示词在打开新样例之前定稿。

在上线版本此前都没见过的第三、四批样例上，核心关系判对：

| | 上线版本（先分析、后判定） | 直接问同一模型 | 早期版本（直接填卡片） |
|---|---|---|---|
| 两批合计 | 15/16 | 13/16 | 8/16 |

上线版本的卡片引文全部逐字核对通过（32/32）；直接问模型时，它加引号写出的“原文”只有 10/65 段能在原文中逐字找到。样例规模小、每组只跑一次、判读者知道参考答案，这些数字只说明方向。

评测命令示例（带 `--live` 会调用模型，需要自己的凭证；去掉 `--live` 只生成提示词和评分表框架，不联网）：

```powershell
npm run zhihu:eval -- --set evaluation/samples/set4_holdout.json --gold evaluation/gold/set4_holdout.json --prompt cmp-3 --modes product,baseline --out out/eval --live
```

## 局限

- 知乎开放平台提供的回答摘要约 200 字、不是全文，作者的限定条件可能在摘要之外，这时会判“材料不足”。
- 关系是模型的判断，仍会出错；界面上的“引文已核对”只指引文。
- 目前只有 Windows 桌面版。

## 开发方式

一个人在 2026 年 12 月 1 日至 6 日完成。Claude 负责计划、接口契约、审核，并写了后期的代码；GPT-6.2 Astra（经 Codex 命令行）写了服务端和对照页的主要代码；Gemini 起草测试样例、盲标参考答案、审核代码。密钥只保存在作者本机和云端控制台，不在本仓库中。

本仓库暂未附开源许可证，仅供评审查看。
