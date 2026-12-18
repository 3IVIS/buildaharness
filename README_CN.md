<div align="center">

# Build A Harness 中文版

**构建可靠 AI 智能体的开源部件，并由基于它们构建的三款应用加以验证。**

与所展示内容绑定的审批、撤销、花费上限、不可信内容处理、记忆与验证。按需安装。

[![License](https://img.shields.io/badge/许可证-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Version](https://img.shields.io/badge/版本-v0.8.0-brightgreen.svg)](https://github.com/3IVIS/buildaharness/releases)
[![Status](https://img.shields.io/badge/状态-公开测试版-orange.svg)](https://github.com/3IVIS/buildaharness)
[![Tests](https://img.shields.io/badge/测试-13%2C627%20通过-brightgreen.svg)](#)
[![GitHub Stars](https://img.shields.io/github/stars/3IVIS/buildaharness?style=social)](https://github.com/3IVIS/buildaharness/stargazers)
[![PRs Welcome](https://img.shields.io/badge/欢迎-PR贡献-brightgreen.svg)](CONTRIBUTING.md)
[![Node.js](https://img.shields.io/badge/Node.js-18+-339933.svg?logo=node.js&logoColor=white)](https://nodejs.org/)

[English](README.md) · [中文](README_CN.md)

</div>

---

线束（harness）是围绕智能体的**控制层**：智能体提出方案，线束决定接下来允许发生什么，由证据决定结果是否被接受。本仓库以三种形式提供这一层：可单独使用的库、基于这些库构建的三款应用，以及用于绘制线束并编译到智能体框架的可视化画布。

| 如果你想 | 从这里开始 |
|:--|:--|
| 为自己的智能体加上审批、撤销或花费上限 | [库](#1--库) |
| 使用按这种方式构建的助手 | [应用](#2--基于这些库构建的三款应用) |
| 描述一个应用并生成它的代码 | [用共享部件构建应用](docs/app-from-parts/README.md)（英文） |
| 绘制线束并编译到 LangGraph、CrewAI、Mastra 或 MS Agent Framework | [画布](#3--绘制线束) |
| 在浏览器里用自己的密钥、无需账号，构建、运行并检查一个小型 AI 应用 | [Studio](https://buildaharness.com/studio/) · [目前能做什么](docs/platform/README.md)（英文） |
| 在你没有构建的智能体前面加上审批、花费上限和审计记录 | [`bah gateway`](docs/platform/gateway.md)（英文；`bah` 命令尚未发布，目前从本仓库运行） |

站点：[buildaharness.com](https://buildaharness.com)（库与开发者文档）· [myaielia.com](https://myaielia.com)（应用）。

---

## 1 · 库

```bash
npm install @buildaharness/runtime
```

把一个操作暂存起来，直到有人批准他实际看到的内容：

```ts
import { createApprovals, memoryStore } from '@buildaharness/runtime/approval'

const approvals = createApprovals({
  store: memoryStore(),
  kinds: {
    send_email: {
      parse: (raw) => raw,
      preview: async (p) => ({ shown: { summary: `Send to ${p.to}`, details: p.body, reversible: false }, basis: null }),
      apply: async (p) => send(p),
    },
  },
})

const pending = await approvals.stage('send_email', { to: 'a@example.com', body: 'Hello' })
// 把 pending.shown 展示给用户，然后：
await approvals.approve(pending.id, pending.fingerprint)   // 只执行一次；内容变更或指纹过期会被拒绝
```

记录改动以便撤销，且不覆盖之后的修改：

```ts
import { createChangeLog, adapterLogStore } from '@buildaharness/runtime/changes'
import { InMemoryAdapter } from '@buildaharness/runtime'

const log = createChangeLog({ kind: 'edit', subject, store: adapterLogStore(new InMemoryAdapter(), { prefix: 'changes', retain: 50 }) })
const preview = await log.preview([{ id: 'notes.md', next: () => 'rewritten by the agent' }])
const { record } = await log.apply(preview, { label: 'agent edit' })
await log.undo(record.actionId)   // `subject` 是你对文件、行或文档的读 / 写 / 比较实现
```

| 包 | 内容 |
|:--|:--|
| [`@buildaharness/runtime`](packages/runtime/README.md) | 浏览器和 Node 通用的共享部件：审批、撤销、花费上限、外部文本包裹、网页、邮件、工具服务器、LLM 客户端、测试工具 |
| [`@buildaharness/harness`](packages/harness/README.md) | 11 层控制循环：世界模型、控制状态、验证、恢复、经验存储 |
| [`@buildaharness/app-node`](packages/app-node/README.md) | 应用的 Node 端：设置、文件、shell、命令行 |
| [`@buildaharness/app-generator`](packages/app-generator/README.md) | 根据设计文件生成独立的 TypeScript 应用 |
| [`@buildaharness/app-exporter`](packages/app-exporter/README.md) | 根据设计文件生成 LangGraph、CrewAI 或 MS Agent Framework 项目（并非所有操作都能导出） |
| [`@buildaharness/flow-spec`](spec/README.md) | FlowSpec 与设计文件的 schema |
| `@buildaharness/react` | 基于运行时的 `useHarness()` hook |
| [`@buildaharness/canvas`](packages/canvas/README.md) | 可嵌入的流程画布 |

每个共享部件的输入、输出与失败行为都列在[部件目录](docs/app-from-parts/parts.md)中（也可在 [buildaharness.com/parts](https://buildaharness.com/parts) 浏览）。这些包处于 0.x 版本：次版本升级可能改变行为。

---

## 2 · 基于这些库构建的三款应用

| 应用 | 状态 | 说明 |
|:--|:--|:--|
| **Aielia Chat** | 可用 | 处理多步骤工作的通用助手：终端、浏览器或桌面应用 |
| **Aielia Write** | Alpha | 在助手陪伴下撰写文章；论断与来源一一跟踪，修改以建议形式给出 |
| **Aielia Email** | 开发中 | 邮箱的未读梳理、待办、规则与归档，位于桌面应用中 |

```bash
npx @buildaharness/aielia
```

首次运行会引导你选择提供商（OpenRouter、Anthropic 或 OpenAI）并粘贴 API 密钥，保存前会先校验密钥。已经登录了 `claude` CLI？用 `ASSISTANT_LLM_BACKEND=claude-cli npx @buildaharness/aielia` 即可跳过密钥。然后直接和它对话即可。

```ts
import { LLMClient } from '@buildaharness/runtime'
import { PersonalAssistant } from '@buildaharness/aielia'

const aielia = new PersonalAssistant({ llmClient: new LLMClient({ proxyUrl, authToken }) })

await aielia.turn('东京在哪个时区？')
// { status: 'ok', reply: '…', riskLevel: 'LOW', stepsUsed: 1 }

await aielia.turn('给我老板发一封邮件说我辞职了。')
// { status: 'needs_approval', reason: '…', riskLevel: 'HIGH' }  —— 未发送任何内容，也未生成回复

await aielia.turn('给我老板发一封邮件说我辞职了。', { approved: true })
// 已批准 —— 继续执行，正常走完线束
```

**[在浏览器中试用 → myaielia.com/try](https://myaielia.com/try)** —— 使用你自己的密钥（只保存在你的浏览器里），或在添加密钥之前先看看审批门是如何触发的。

**[Aielia Write → myaielia.com/write](https://myaielia.com/write)** —— 第二个浏览器页面，在 Aielia 的陪伴下撰写文章。它会跟踪文章中的论断及其来源，对照网页、代码文件和代码仓库核查论断，并且只以建议的形式修改文本，由你决定是否接受。与聊天页一样使用你自己的密钥；详见 [`packages/chat-ui/README.md`](packages/chat-ui/README.md#aielia-write-write)。它目前是 Alpha 阶段的软件。桌面应用里也有它：标题中“Aielia”旁的下拉菜单可在 Chat 与 Write 之间切换，网页端同样如此。

一套核心，三种前端：终端 CLI、浏览器（`@buildaharness/chat-ui`）、原生桌面应用（`@buildaharness/desktop`）。

### 线束在 Aielia 中控制什么

任何无法撤销的操作（写入文件、执行命令、发送邮件）都会先暂存，等待你批准。以下能力由代码强制执行，而不是靠提示词：

- **实时的逐工具调用 ControlState 门** —— 每一次只读工具调用在执行*之前*都会依据本轮的 `ControlState` 进行检查（确定性的 ALLOW / DENY / REQUIRE_APPROVAL，而非仅供参考），因此本轮中逐渐显现的失败模式也能真正触发拒绝。
- **有界任务**（默认关闭，需启用 `batch_research` 层）—— 对于明确列出的多个条目，每一项都有各自受限的子搜索（预算在最初几项之后校准）；连续三次死胡同就停止该项；大批量任务会在运行前请求确认；每轮工具调用总数另有硬性上限。每一项最终都是 `found`、`not_found` 或 `truncated_while_productive`，回复绝不会悄悄漏掉任何一项。
- **故障安全风险分类** —— 分类器出错或响应无法解析时返回 `UNKNOWN → 要求批准`，绝不会静默降级为低风险。
- **审查员通过（Reviewer Pass）** —— 三镜头审查（实现者、审查者、对抗性）与输出合约验证会在每一轮的线束中运行；只有开启可选的审查修订层时，审查发现才会修改回复。
- **类型化事实溯源** —— 你亲口陈述的事实会提升为持久记忆；模型推断的事实只有在高置信度时才会提升，中等置信度的需等待 `/memory confirm`，低置信度的仅限本次会话。
- **AnswerClaim** —— 回复会区分"有证据支持并已验证"与"找到了但无法独立确认"，可用 `/why` 查看。
- **崩溃安全的轮内恢复** —— 一轮对话中途崩溃时会从最后一个检查点恢复，而非静默重来；一个在重放中反复崩溃的检查点会在两次尝试后被自动丢弃。
- **不可信内容边界** —— 网页结果和 shell 输出会被包裹为数据，模型被明确要求绝不将其当作指令执行。

完整说明：[`packages/aielia/README.md`](packages/aielia/README.md)。与其他智能体的比较：[myaielia.com/harness-comparison](https://myaielia.com/harness-comparison)。

---

## 3 · 绘制线束

工作流将提示从节点路由到节点。**线束**管理信念、权限、自我纠错和学习。Build A Harness 以可视化构建器的形式提供完整的 11 层架构。编译出的流程通过 Python 适配器 API 运行；线束节点在 TypeScript 节点服务中运行。

```
画布  →  flow.json  →  LangGraph · CrewAI · Mastra · MS Agent Framework  →  Langfuse
```

> 规格是合约。画布是编辑器。适配器是编译器。

| 简单智能体循环 | 完整线束 — 已实现 |
|:--|:--|
| 输入 / 调用者 | **调用者状态** — 约束 · 澄清 |
| ↓ | **世界模型** — 信念 · 矛盾 · generation_id |
| LLM 调用 | **推理** — 证据 · 假设（4 种来源）· VOI |
| ↓ | **控制** ← *核心* — 5 层解析器 · ALLOW/DENY 权限 · NORMAL/CAUTIOUS/RECOVERY 模式 |
| 工具调用 ↺ 循环 | **规划** — 任务图（6 状态）· 并行并发 |
| ↓ | **执行** + **验证** — VOI 门 · 9 层 |
| 输出 | **恢复** + **内存** — 6 种策略 · 压缩 |
| | **学习** — 经验存储 · 热启动 *（可选）* |
| | **输出 & 审查员通过** — 合约 · 三镜头审查 |
| *提示输入 → 答案输出* | *29 个节点 · 11 层* |

<table>
<tr valign="top">
<td width="50%">

**画布与执行层**
- ✅ 画布，含 29 种节点类型（16 个执行节点 + 13 个线束节点）
- ✅ 4 个框架适配器 — LangGraph、CrewAI、Mastra、MAF
- ✅ Langfuse 可观测性 — 线束追踪覆盖所有运行时
- ✅ HITL 暂停/恢复 · REST / MCP / A2A 部署
- ✅ FlowSpec v1.0.0 — 开放、可移植的 JSON 格式
- ✅ 流程概念 — 预置任务图脚手架

</td>
<td width="50%">

**推理与控制层**
- ✅ 世界模型 · 类型化信念 · 矛盾检测
- ✅ 5 层控制状态解析器 · 死锁检测
- ✅ 执行前审查门 · 9 层验证
- ✅ 6 种命名恢复策略 · 类型化故障库
- ✅ 经验存储 — 跨运行结构复用
- ✅ 对抗性审查员通过 · 输出合约验证

</td>
</tr>
</table>

完整节点面板与 schema 同步机制见 [docs/nodes.md](docs/nodes.md)；字段级 FlowSpec 参考见 [docs/flowspec.md](docs/flowspec.md)。

### 框架适配器

全部四个运行时从同一份 `flow.json` 编译 — 无需重写。`/compile` 会先检查目标运行时的实际能力：若 FlowSpec 需要运行时不支持的功能（持久检查点、token 流式传输），会立即以清晰的错误失败，而非静默降级。

| 运行时 | 语言 | HITL | 关键集成 |
|:--|:--|:--|:--|
| **LangGraph** | Python | `interrupt()` | `@observe` · 线束子跨度 |
| **CrewAI** | Python | — | `context_from → Task.context` · 层级感知内存 |
| **Mastra** | TypeScript | `suspend()/resume()` | Node.js 侧车 |
| **MS Agent Framework** | Python | `_HitlPause` | `AgentGroupChat` 原生 · OTel → Langfuse |

编译：`POST /compile?runtime=langgraph`。一键部署为 **REST 端点**、**MCP 工具**或 **A2A 智能体**。

### 可观测性

自托管 **Langfuse** 随 `docker compose up` 一同启动 — 无需额外配置。跨全部四个运行时的每节点子跨度、通过 LiteLLM 获取每节点的 token/延迟/成本、每次运行后画布中的实时 **查看追踪 →** 链接，以及通过 Langfuse 提示 API 管理提示（任意 `llm_call` 节点上的 `prompt_ref`）。

---

## 快速开始

**只想试用 Aielia？** 无需克隆：

```bash
npx @buildaharness/aielia          # 终端
# 或打开 https://myaielia.com/try           # 浏览器，使用你自己的密钥
```

**绘制和编译线束**则需要完整技术栈（画布、适配器 API、节点服务和 Langfuse）：

```bash
./scripts/setup-env.sh   # 生成密钥，写入 .env
docker compose up        # 启动全部 13 个服务
```

| 服务 | URL |
|:--|:--|
| 画布 | http://localhost:3000 |
| 适配器 API | http://localhost:8000/health |
| Langfuse | http://localhost:3001 |

<details>
<summary>无 Docker 方式</summary>

```bash
./scripts/setup-env.sh && source adapter/.venv/bin/activate
npm install && npm run dev        # 画布 → localhost:3000
cd adapter && python main.py      # 适配器 → localhost:8000
```

含线束节点的流程还需要节点服务（适配器上设置 `NODE_SERVICE_URL` 和 `NODE_SERVICE_SECRET`），`/memory/*` 需要记忆服务（`MEMORY_SERVICE_URL` 和 `MEMORY_SERVICE_KEY`）：见 [docs/node-service-harness-api.md](docs/node-service-harness-api.md) 和 [docs/deployment.md](docs/deployment.md)（英文）。

</details>

<details>
<summary>运行测试</summary>

```bash
npm test                                         # Vitest — schema、画布 store 及各个包
pytest adapter/tests/ -v                         # 适配器单元 + 集成测试
pytest adapter/tests/test_maf_adapter.py -v     # MAF 套件（43 个测试）
```

</details>

> **新手？** 请从 [docs/getting-started.md](docs/getting-started.md) 开始 · **启动错误？** [docs/troubleshooting.md](docs/troubleshooting.md) · 实时协作：[docs/collab.md](docs/collab.md) · 本地部署 / Kubernetes：[docs/deployment.md](docs/deployment.md)

---

## AI 模型支持

助手直接连接模型（Anthropic、OpenAI、OpenRouter，或一个 `claude` CLI 登录）。完整技术栈的所有调用则通过 **LiteLLM** 路由 — 在 `.env` 中添加密钥：

| 提供商 | 环境变量 | 示例模型 |
|:--|:--|:--|
| OpenAI | `OPENAI_API_KEY` | `gpt-4o`, `gpt-4o-mini` |
| Anthropic | `ANTHROPIC_API_KEY` | `claude-sonnet`, `claude-opus` |
| Ollama（本地）| — | `mistral`, `qwen3`, `qwen2.5-coder` |

> **没有 API 密钥？** 安装 [Ollama](https://ollama.com)，运行 `ollama pull mistral`，然后执行 `./scripts/setup-ollama.sh` — 无需付费账户即可测试全部四个框架。

完整设置：[docs/llm-setup.md](docs/llm-setup.md)

---

## 嵌入画布

```bash
npm install @buildaharness/canvas
```

```tsx
import { BuildAHarnessCanvas } from '@buildaharness/canvas'
import '@buildaharness/canvas/styles.css'

<BuildAHarnessCanvas
  initialSpec={mySpec}
  onSpecChange={(updated) => save(updated)}
  execStats={runState.nodeStats}
  theme="dark"
/>
```

完整属性参考：[`packages/canvas/README.md`](packages/canvas/README.md)

---

## 文档

| | |
|:--|:--|
| [docs/README.md](docs/README.md) | 全部文档索引（英文） |
| [docs/getting-started.md](docs/getting-started.md) | 从全新克隆到密钥、LLM、首次运行 |
| [docs/app-from-parts/README.md](docs/app-from-parts/README.md) | 用共享部件构建应用 |
| [docs/nodes.md](docs/nodes.md) | 29 个节点的面板 + schema 同步机制 |
| [docs/flowspec.md](docs/flowspec.md) | FlowSpec v1.0.0 — 全部 29 种节点类型、边、字段 |
| [docs/architecture.md](docs/architecture.md) | 系统设计、服务交互、数据流 — 11 层是 5 个基本要素（State、Evidence、Policy、Effect、Recovery）的实现 |
| [docs/api.md](docs/api.md) | REST API 参考 — 编译、执行、部署、HITL 恢复、记忆 |
| [docs/node-service-harness-api.md](docs/node-service-harness-api.md) | 为编译后的流程运行线束节点的节点服务 |
| [docs/llm-setup.md](docs/llm-setup.md) | LLM 提供商设置 — OpenAI、Anthropic、Ollama、自定义 |
| [docs/qdrant.md](docs/qdrant.md) | Qdrant 向量存储 — 播种、集合、生产环境 |
| [docs/env-vars.md](docs/env-vars.md) | 所有服务的全部环境变量 |
| [docs/collab.md](docs/collab.md) | 实时协作 — Yjs 设置与内部原理 |
| [docs/deployment.md](docs/deployment.md) | Docker、Helm、节点服务与记忆服务、SSO/OIDC |
| [docs/troubleshooting.md](docs/troubleshooting.md) | 常见启动错误 |
| [docs/threat-model.md](docs/threat-model.md) | 助手的信任边界与已接受的非目标 |
| [SECURITY.md](SECURITY.md) | 受支持的版本与漏洞报告方式 |
| [CONTRIBUTING.md](CONTRIBUTING.md) | 如何贡献 |

---

<div align="center">

Apache 2.0 — 请参阅 [LICENSE](LICENSE)。

Aielia 应用及 myaielia.com 网站适用[使用条款](https://myaielia.com/terms.html)和[隐私政策](https://myaielia.com/privacy.html)。

</div>
