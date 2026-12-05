# 溯知·回答对照服务端

在项目根目录运行以下命令。服务端使用 Node 24 内置模块直接执行 TypeScript，运行时无需安装依赖。启动前通过环境提供知乎凭证和两个日上限。服务和 live 评测也可读取工作树上一级的项目共享 `.env`，或通过 `ZHIHU_ENV_FILE` 指定路径。

```sh
npm run zhihu:server
# 等价于
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON server/zhihu-compare/src/main.ts
```

## CloudBase 部署

在 Windows 上用 Node 24 运行 `npm run zhihu:server:bundle`。脚本在本服务目录生成 `dist-deploy/` 和 `dist-deploy.zip`，列出文件和 SHA-256。上传及上线核对步骤见 [部署说明](deploy/部署说明.md)。启动日志和健康检查均返回包内版本，开发工作树中缺少 `VERSION` 时为 `dev`。

## 端点

| 方法与路径 | 输入和输出 |
| --- | --- |
| `GET /v1/health` | 返回 `contract`、`service`、`promptVersion`、`models` 和 `caps`。模型列表包含直答、GLM 的配置模型 ID 和当前可用状态。上限按 `answers` 和 `compare` 分列，每项包含 `perIpPerHour` 和 `daily`。健康检查不消耗额度。 |
| `POST /v1/question/answers` | 输入 `questionUrl`，可带 `offset`（默认 0）和 `limit`（默认 10，接受 1–20）。返回一页规范化摘要，保留上游回答 URL、抓取时间和分页信息。 |
| `POST /v1/compare` | 输入共享类型 `CompareRequest`。依次检查契约、两侧段落和来源、指纹、重复回答、同题条件。返回共享类型 `CompareResult`，其中包含模型版本、核对后的卡片、用量、耗时和缓存标记。 |

请求和响应使用 UTF-8 JSON，请求体上限为 65,536 字节。错误响应遵循 `ApiError`。HTTP 413 表示请求体超限，429 表示平台冷却或服务自限，二者用 `error.code` 区分。平台返回的消息和连接异常的原文不会进入响应。

## 环境变量

| 环境变量 | 含义 |
| --- | --- |
| `ZHIHU_ACCESS_SECRET` | 必填。知乎 Bearer 凭证，只用于上游请求头。 |
| `DAILY_ANSWERS_CAP` | 必填。北京时间自然日内可向知乎发出的摘要请求数。 |
| `DAILY_COMPARE_CAP` | 必填。北京时间自然日内可发出的直答请求数，包括格式重试。 |
| `DAILY_GLM_CAP` | GLM 日调用上限，默认 100。每次实际发出的请求都计数。 |
| `PROMPT_VERSION` | 产品提示词版本，取 `cmp-1`（默认）、`cmp-2`、`cmp-3` 或 `cmp-4`。cmp-3 让模型先写总体分析和核心关系，再列卡片，首卡关系须与核心关系相同，否则按格式不合格重试一次。cmp-4 在 cmp-3 上加两条规则：只说“看情况”而不说看什么情况算未表态；作者用来论证的理由、侧重点和举例，只要不是用来限定适用范围的，就不算条件。结果的 `configVersion` 和缓存键使用生效版本。 |
| `LLM_BASE_URL`、`LLM_MODEL`、`LLM_API_KEY` | GLM 的基址、模型 ID 和 Bearer 凭证，三项齐全时启用。 |
| `LLM_THINKING` | GLM 思考模式，默认 `disabled`，可设 `enabled`。每次上游请求超时 120 秒。 |
| `PER_IP_ANSWERS_PER_HOUR` | 同一 IP 滚动一小时内接受的摘要请求数，默认 30。 |
| `PER_IP_COMPARE_PER_HOUR` | 同一 IP 滚动一小时内接受的对照请求数，默认 20。 |
| `PORT` | HTTP 监听端口，默认 3000。 |
| `ZHIHU_API_BASE` | 知乎 HTTP API 基址，默认 `https://developer.zhihu.com`。摘要路径为 `/api/v1/content/question_answers`，直答路径为 `/v1/chat/completions`。 |
| `TRUSTED_PROXY_HEADER` | 指定平台会覆盖或在末尾追加客户端地址的请求头。服务取最后一个逗号分隔的地址。未配置、缺少该头或末项为空时取套接字地址。 |
| `CACHE_DIR` | 可选的对照结果目录，启动时自动创建，每个键保存一个 JSON 文件。 |

各上限均接受非负安全整数，0 表示对应额度为零。两个 POST 端点分别在输入校验通过后检查并计入各自的 IP 小时额度，包括命中缓存或遇到冷却的请求。摘要日额度在发出上游请求前扣一次，即使上游返回错误也计数。相同页的并发请求共用这一次额度。触及相应上限时返回 `service_cap`。计数、冷却和摘要缓存都在单个服务进程内，重启后清空。

部署时从同一客户端和不同客户端分别发起请求，核对同一服务进程日志中的 `ipHash`。同一客户端地址的哈希应一致，不同地址的哈希应不同。

## 摘要与验引

摘要按规范问题 URL、偏移和页大小缓存十分钟，同键的并发请求共用一次抓取。知乎返回 30001 后，服务暂停新的上游请求 60 秒。冷却期间或摘要日额度用尽后，仍有 IP 小时额度的客户端可以读取有效缓存。服务每次只取请求的一页，非末页缺少下一偏移时返回 `pagingIncomplete: true`。单条摘要先转纯文本，再调用共享规范化函数，并以规范段落之间的换行参与 SHA-256。

HTTP 参考说明给出了字段名，未提供该接口的真实摘要。离线夹具覆盖内联与分段标签、常见实体及数字字符引用。命名实体支持 XML 五种预定义实体和 `nbsp`，其余命名实体保留原文。真实平台使用的标记范围和权限错误码待联调确认。

`src/verify.ts` 导出纯函数 `verify(raw, a, b, ordinal = 1)`。产品路径传入结构已校验的原始卡片、两侧 `SideText` 和从 1 起的卡片序号，返回带 `c1` 等编号的 `Card`。原始引文的段号从 0 起，引文最短长度按 Unicode 码点计数，定位坐标和 6000 字符输入上限按 JavaScript UTF-16 单元计数，侧文本长度包含段间换行。单侧未表态时输出关系为 `insufficient`。评测需要模型原始关系时，可从传入的 `raw.relation` 读取。

## 对照与评测

`auto` 先查直答缓存、再查 GLM 缓存，未命中时按相同优先级选择可用模型。两者都不可用时返回 `model_unavailable`。指定模型时，冷却返回 `rate_limited`，日上限用尽返回 `service_cap`。直答在收到限流后冷却 60 秒。GLM 遇到 HTTP 429 或 5xx 时最多退避重试两次。两种模型都只对不合格的卡片输出再请求一次，保持提示词不变。一次比较从头到尾使用同一提供方。

同一模型键下的并发请求共用一次生成。内存按 LRU 保留最近 500 个结果；磁盘与内存都按原始 `createdAt` 判断七天有效期。磁盘原子写入。命中时返回原始创建时间和用量，本次请求不扣日额度。日志包含提供方、配置的模型 ID、卡片数、三种状态的计数和请求耗时。

```sh
npm run zhihu:eval -- --set <样例.json> --include-demo --out <输出目录>
npm run zhihu:eval -- --set <样例.json> --gold <金标.json> --only G01,G05 --provider glm --modes product,baseline --prompt cmp-2 --interval 20 --out <输出目录> --live
```

默认干跑，在 `prompts/` 生成消息并输出 `results.json`、`评分表.csv` 和 `评分表.md`。默认模型为直答。演示组号为 `demo_v1`、`demo_v2`、`demo_v3`。外部金标可按组号索引，也可提供带 `id` 的组数组；单组可直接提供金标对象。关系取 `relation` 或 `intended_relation`，缺少时报告注明采用样例草稿关系。模型看不到金标。

`--live` 按组和模式在 `raw/` 保存上游响应。每轮消息对应一组 HTTP 尝试，保留响应状态和完整响应体。再次运行会从原始响应重做解析、验引和评分。`--refresh` 才会替换已有响应。出错的组在 `results.json` 中记录错误码，其他组继续执行。评测独立于服务进程计数，未设置 `DAILY_COMPARE_CAP` 时评测取 60。

`--prompt` 选择产品提示词，默认 `cmp-1`。分别使用两个输出目录即可保留两个版本的产品响应与评分表。基线提示词固定，同一份基线原始响应可在两个版本的评测中重放。

`--interval` 指定上一次上游响应结束到下一次实际发送之间的最短秒数，默认 20。干跑和重放直接进行。遇到 `rate_limited`，评测至少等 65 秒再重试一次，两次尝试均存档。重试仍失败时记录该组错误并继续，后续直答请求会等到冷却结束。

## 离线测试

```sh
npm run zhihu:server:test
# 等价于
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test server/zhihu-compare/test/*.test.ts

node node_modules/typescript/bin/tsc -p server/zhihu-compare/tsconfig.json
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
```

测试用假 `fetch`、可控时钟和内存日志直接调用 `createService(config, fetcher, log)` 返回的处理函数。参数对象含 `method`、`path`、`body`、`ip` 和可选 `now`，其中 `body` 可为 JSON 字符串、字节或分块字节流。测试全程离线，无需凭证或监听端口。

每次请求向标准输出写一行 JSON，含开始时间、固定路由名、HTTP 状态、错误码、上游码、耗时、缓存命中标记和用进程随机密钥生成的 IP 哈希。上游 20001 的日志级别为 `warn`。记录上游异常时，`upstreamCode` 优先使用业务码。HTTP 5xx、非 JSON 或结构无效时使用 HTTP 状态。
