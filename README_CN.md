<div align="center">

# Build A Harness 中文版

**在浏览器里构建、运行并检查小型 AI 应用，控制看得见：改动前先审批、可撤销、有花费上限。**

[![License](https://img.shields.io/badge/许可证-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Version](https://img.shields.io/badge/版本-v0.8.0-brightgreen.svg)](https://github.com/3IVIS/buildaharness/releases)
[![Status](https://img.shields.io/badge/状态-公开测试版-orange.svg)](https://github.com/3IVIS/buildaharness)
[![Tests](https://img.shields.io/badge/测试-15%2C000%2B-brightgreen.svg)](#)
[![PRs Welcome](https://img.shields.io/badge/欢迎-PR贡献-brightgreen.svg)](CONTRIBUTING.md)

**[打开 Studio →](https://buildaharness.com/studio/)** · **[使用 Aielia 应用 →](https://myaielia.com)** · [English](README.md) · [中文](README_CN.md)

</div>

---

能够动手的 AI 应用（移动文件、发送邮件、花钱）需要在模型外面加一层，决定接下来允许发生什么。这一层就是**线束（harness）**。
在这里，它是一组共享且经过测试的部件：与用户所见内容绑定的审批、撤销、花费上限、不可信文本处理、记忆与验证。[这些部件保证什么、不保证什么](packages/runtime/README.md#what-the-safety-parts-guarantee-and-where-they-stop)（英文）。
你可以在浏览器里的 Studio 中使用它们，也可以作为库使用，或者放在你已有的智能体前面。

## 能发现事实已经改变的审批

多数审批只检查执行的工具和参数是否就是批准过的那一个。这里还会检查提问时所依据的事实是否仍然成立。以下输出来自
[Vercel AI SDK 示例](examples/approval/ai-sdk/)，无需密钥即可运行：

```
3. A changed state is refused
   shown: Refund 10 on o2 (already refunded: 0)
   meanwhile refunded elsewhere: 85
   result: refused changed | refunded: 85
```

只用 SDK 自带的审批、不用任何库时，[同样的退款会照常执行](examples/approval/built-in/)。
另有 [LangGraph.js、Vercel AI SDK、Mastra 和 MCP 的示例](examples/approval/)；
`npm install @buildaharness/runtime` 后即可[在自己的代码里使用](#使用这些库)。

[![Aielia Chat 在设置三个提醒之前先征求批准，然后列出做过的事，每项都可撤销](docs/assets/chat-approval.gif)](https://myaielia.com/chat/)

<sub>用这些部件构建的 Aielia Chat：一段录制好的示例，<a href="https://myaielia.com/chat/">无需密钥</a>即可点击体验。</sub>

## 马上试用：无需安装，无需账号

打开 **[Studio](https://buildaharness.com/studio/)**。它一打开就是一个示例应用，画成一张画布：应用能做的每件事是一条泳道，凡是调用模型、等待你审批或会改动东西的地方都有标记。

[![Studio：画成画布的示例应用，每个动作一条泳道](docs/platform/studio-home.png)](https://buildaharness.com/studio/)

1. **先看看。** 切换示例应用，点开一个步骤，按 **Check** 用大白话查看可能出什么问题。
2. **填入你的模型密钥**（OpenRouter、Anthropic、OpenAI 或 DeepSeek；[如何获取](https://buildaharness.com/get-a-key/openrouter)，英文）。密钥只保存在这个标签页的内存里：不存储，也不会出现在地址里。
3. **用你自己的文档运行。** 改动任何东西之前它都会先询问，到达花费上限后不再发起新的模型调用（已在进行的调用仍会计费），并显示发生了什么。
4. **修改它。** 用文字描述一个应用或一处改动，或把部件拖到画布上。可保存为一个 `.bah` 文件。

完全在浏览器标签页里运行。目前还没有账号、分享或托管运行。[目前能做什么、不能做什么](docs/platform/README.md)（英文）。

## 哪一部分适合我？

| 如果你想 | 去这里 |
|:--|:--|
| 无需安装，构建并检查一个小型 AI 应用 | [Studio](https://buildaharness.com/studio/) |
| 为自己的智能体代码加上审批、撤销或花费上限 | [库](#使用这些库) |
| 在你没有构建的智能体前面加上审批、花费上限和审计记录 | [`bah gateway`](docs/platform/gateway.md)（英文；`bah` 命令尚未发布，目前从本仓库运行） |
| 由设计文件生成独立应用，或导出到 LangGraph / CrewAI / MS Agent Framework | [用共享部件构建应用](docs/app-from-parts/README.md)（英文） |
| 绘制流程并编译到 LangGraph、CrewAI、Mastra 或 MS Agent Framework | [快速入门](docs/getting-started.md)（英文；需要完整服务栈：`docker compose up`） |
| 给智能体加上能说明每条记忆来源的记忆 | [`@buildaharness/memory`](packages/memory/README.md)（英文；早期版本）：库、MCP 服务器和 REST 服务器 |
| 使用按这种方式构建的助手 | `npx @buildaharness/aielia`（[Aielia](https://myaielia.com)） |

## 单独使用记忆

[`@buildaharness/memory`](packages/memory/README.md) 可以单独使用：把它加到任何智能体或应用里，无需采用本项目的其他部分。它记录说过和做过的事，说明每条记忆的来源，并按要求遗忘。可以作为库、MCP 服务器或 REST 服务器使用。

```bash
npm install @buildaharness/memory
```

## 使用这些库

```bash
npm install @buildaharness/runtime
```

把一个操作暂存起来，直到有人批准；如果操作之后发生变化，批准即失效：

```ts
import { createApprovals, memoryStore } from '@buildaharness/runtime/approval'

type Email = { to: string; body: string }
const send = async (email: Email) => console.log('sent to', email.to) // 你自己的函数

const approvals = createApprovals({
  store: memoryStore(),
  kinds: {
    send_email: {
      parse: (raw: unknown) => raw as Email, // 实际应用中请认真校验
      preview: async (p: Email) => ({ shown: { summary: `Send to ${p.to}`, details: p.body, reversible: false }, basis: null }),
      apply: async (p: Email) => send(p),
    },
  },
})

const pending = await approvals.stage('send_email', { to: 'a@example.com', body: 'Hello' })
console.log('show the person:', pending.shown.summary)
const result = await approvals.approve(pending.id, pending.fingerprint) // 只执行一次；指纹已变化或过期会被拒绝
console.log(result.status)
```

指纹覆盖操作的类型、内容（payload）、`basis` 以及展示给用户的内容（摘要、详情、警告、是否可撤销、条目）。不能变化的状态请放进 `basis`；预览的文字必须稳定：含有时钟或随机 id 的预览永远无法被批准。

| 包 | 内容 |
|:--|:--|
| [`@buildaharness/runtime`](packages/runtime/README.md) | 共享部件，可在浏览器或 Node 中运行：审批、撤销、花费上限、外部文本包装、网页、邮件、LLM 客户端、测试工具包 |
| [`@buildaharness/harness`](packages/harness/README.md) | 11 层控制循环：世界模型、控制状态、验证、恢复 |
| [`@buildaharness/app-generator`](packages/app-generator/README.md) · [`app-exporter`](packages/app-exporter/README.md) | 由设计文件生成独立的 TypeScript 应用，或 LangGraph / CrewAI / MS Agent Framework 项目 |
| [`@buildaharness/canvas`](packages/canvas/README.md) | 可嵌入的流程画布 |
| [`@buildaharness/memory`](packages/memory/README.md) | 智能体记忆：记录说过和做过的事，并从中提炼记忆，支持审批、历史和遗忘。[可单独使用](#单独使用记忆)。0.3 早期版本 |
| [`@buildaharness/aielia`](packages/aielia/README.md) | 作为库使用的助手 |

每个共享部件的输入、输出和失败行为都列在[部件目录](https://buildaharness.com/parts)中。
这些包处于 0.x 版本：次要版本可能改变行为。

## 文档

[全部文档](docs/README.md) · [Studio 目前的功能](docs/platform/README.md) · [快速入门](docs/getting-started.md) ·
[架构](docs/architecture.md) · [故障排查](docs/troubleshooting.md) · [威胁模型](docs/threat-model.md) · [安全](SECURITY.md) ·
[贡献指南](CONTRIBUTING.md)（以上文档均为英文）

站点：[buildaharness.com](https://buildaharness.com) · [myaielia.com](https://myaielia.com)（Aielia 应用）。

---

<div align="center">

Apache 2.0 —— 参见 [LICENSE](LICENSE)。

Aielia 应用及 myaielia.com 网站适用[使用条款](https://myaielia.com/terms.html)和[隐私政策](https://myaielia.com/privacy.html)。

</div>
