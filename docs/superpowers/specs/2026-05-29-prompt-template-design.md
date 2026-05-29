# Prompt 模板管理系统设计文档

日期：2026-05-29
状态：已批准

---

## 1. 背景与目标

当前 KnowCompile 的 10 个 LLM prompt 散落在 4 个文件中，全部用模板字面量硬编码，没有抽象层。问题：

- prompt 内容与业务逻辑耦合，编辑 prompt 需要改代码
- 变量以 `${variable}` 形式内联，不直观
- 无法在 UI 中管理或预览 prompt
- 没有统一的变量定义和文档

**目标**：建立 Prompt 模板管理系统，将所有 prompt 迁移为可配置的模板文件，支持变量插值、UI 管理、实时预览。

---

## 2. 核心设计原则

### 2.1 原子化变量

变量必须是具体的、未经多次拼接的数据项。模板作者在 .md 文件中自己控制格式和组装方式。

**反模式**：
```
{{schemaContent}}     ← 已经是 4 个文件拼接的结果
{{contextText}}       ← 已经是多个 chunk 格式化后的字符串
```

**正确做法**：
```
{{systemRules}}       ← 单个 system.md 文件的内容
{{compileRules}}      ← 单个 compile-rules.md 文件的内容
{{contextChunks}}     ← 数组，每个元素是一个检索到的文本块
```

### 2.2 自然语言优先

Prompt 内容是自然语言 Markdown，不是 JSON 嵌套。用户编辑的是 .md 文件。

### 2.3 代码层编排

链式调用（如编译管道的分析→生成）在代码层面处理，模板本身不感知链。模板负责"说什么"，代码负责"数据怎么流转"。

---

## 3. 模板文件结构

### 3.1 目录结构

```
schema/prompts/
  compile-analysis/
    meta.json
    system.md
    user.md
  compile-generation/
    meta.json
    system.md
    user.md
  compile-plan/
    meta.json
    system.md
    user.md
  compile-review/
    meta.json
    system.md
    user.md
  compile-retry/
    meta.json
    system.md
    user.md
  qa-main/
    meta.json
    system.md
    user.md
  qa-review/
    meta.json
    system.md
    user.md
  qa-archive-check/
    meta.json
    system.md
    user.md
  url-extract/
    meta.json
    system.md
    user.md
  ipc-compile-retry/
    meta.json
    system.md
    user.md
```

每个模板一个目录，包含 `meta.json`（元数据）和若干 `.md` 文件（消息内容）。

### 3.2 meta.json Schema

```typescript
interface PromptTemplateMeta {
  id: string                    // 唯一标识，等于目录名
  name: string                  // 显示名称（中文）
  description: string           // 模板用途描述
  scenario: 'compile' | 'qa' | 'review' | 'utility'  // 对应 LLM 场景配置
  variables: PromptVariable[]   // 可用变量列表
}

interface PromptVariable {
  name: string                  // 变量名，对应 {{name}}
  description: string           // 变量含义说明（显示在 UI 上，中文）
  required: boolean             // 是否必须
  defaultValue?: string         // 可选默认值
}
```

### 3.3 消息文件

每个 `.md` 文件直接作为该角色的消息内容：

- `system.md` → `{ role: 'system', content: "文件内容" }`
- `user.md` → `{ role: 'user', content: "文件内容" }`
- `assistant.md` → `{ role: 'assistant', content: "文件内容" }`（可选，用于 prefill）
- `tool.md` → `{ role: 'tool', content: "文件内容" }`（可选）

文件存在则加入消息数组，不存在则跳过，空文件也跳过。

### 3.4 与旧 schema/ 的关系

**完全替换**，不考虑向前兼容：

- 删除 `electron/schema-loader.ts` 和 `loadSchemaPrompt()`
- 删除 `schema/system.md`、`schema/compile-rules.md`、`schema/style-guide.md`、`schema/links-rules.md`
- 原有 schema 规则内容合并进各模板的 `system.md` 中
- 每个模板完全自包含

---

## 4. 变量系统

### 4.1 变量语法

| 语法 | 说明 | 示例 |
|------|------|------|
| `{{variable}}` | 变量插值 | `{{rawFileName}}` |
| `{{#array}}...{{/array}}` | 数组循环 | `{{#contextChunks}}- {{title}}: {{content}}{{/contextChunks}}` |
| `{{array.length}}` | 数组长度 | `共 {{wikiPageTitles.length}} 个页面` |
| `\{{literal}}` | 转义字面量 | `\{{literal}}` 输出 `{{literal}}` |

### 4.2 插值规则

1. 变量值为 `string`：直接替换 `{{variable}}`
2. 变量值为 `string[]`：`{{#array}}` 循环展开
3. 未提供变量：保留原始 `{{variableName}}` 不替换
4. 多余变量：忽略，不影响渲染
5. 不支持嵌套：`{{outer{{inner}}}}` 无效

### 4.3 每个模板的变量清单

#### compile-analysis

模板 `system.md` 中直接包含系统规则、编译规则、文风指南、链接规则的完整内容。变量仅为运行时动态数据：

| 变量 | 说明 | 类型 | 必填 |
|------|------|------|:---:|
| `rawFileName` | 原始文件名 | string | ✓ |
| `rawContent` | 原始文件内容 | string | ✓ |
| `wikiPageTitles` | 已有 Wiki 页面标题列表 | string[] | ✓ |

#### compile-generation

| 变量 | 说明 | 类型 | 必填 |
|------|------|------|:---:|
| `rawFileName` | 原始文件名 | string | ✓ |
| `rawContent` | 原始文件内容 | string | ✓ |
| `wikiPageTitles` | 已有 Wiki 页面标题列表 | string[] | ✓ |
| `analysisResult` | 分析步骤的输出结果 | string | ✓ |

#### compile-plan

| 变量 | 说明 | 类型 | 必填 |
|------|------|------|:---:|
| `rawFileName` | 原始文件名 | string | ✓ |
| `rawSummary` | 原始内容摘要 | string | ✓ |
| `candidatePages` | 语义搜索找到的相关页面 | array | ✓ |

`candidatePages` 数组元素结构：
- `title` — 页面标题
- `content` — 页面内容
- `similarity` — 相似度分数

#### compile-review

模板 `system.md` 中直接包含审查员角色定义和审查规则。

| 变量 | 说明 | 类型 | 必填 |
|------|------|------|:---:|
| `rawFileName` | 原始文件名 | string | ✓ |
| `rawSummary` | 原始内容摘要 | string | ✓ |
| `compileOutput` | LLM 生成的编译结果 | string | ✓ |

#### compile-retry

| 变量 | 说明 | 类型 | 必填 |
|------|------|------|:---:|
| `reviewFeedback` | 审查反馈内容 | string | ✓ |
| `previousOutput` | 上一次编译输出 | string | ✓ |

#### ipc-compile-retry

与 compile-retry 相同，额外增加：

| 变量 | 说明 | 类型 | 必填 |
|------|------|------|:---:|
| `errorList` | 验证错误列表 | string[] | ✓ |

#### qa-main

| 变量 | 说明 | 类型 | 必填 |
|------|------|------|:---:|
| `contextChunks` | 检索到的语义上下文块 | array | ✓ |
| `question` | 用户问题 | string | ✓ |

`contextChunks` 数组元素结构：
- `title` — 来源页面标题
- `content` — 文本块内容
- `startLine` — 起始行号
- `endLine` — 结束行号

注意：`conversationHistory` 不是模板变量，而是在代码层渲染后注入到消息数组中（见第 7.3 节）。

#### qa-review

| 变量 | 说明 | 类型 | 必填 |
|------|------|------|:---:|
| `question` | 用户问题 | string | ✓ |
| `answer` | LLM 生成的回答 | string | ✓ |
| `sourcePages` | 引用的来源页面 | array | ✓ |

`sourcePages` 数组元素结构：
- `title` — 页面标题

#### qa-archive-check

| 变量 | 说明 | 类型 | 必填 |
|------|------|------|:---:|
| `question` | 用户问题 | string | ✓ |
| `answer` | LLM 生成的回答 | string | ✓ |
| `sourceTitles` | 引用来源的标题列表 | string | ✓ |

#### url-extract

| 变量 | 说明 | 类型 | 必填 |
|------|------|------|:---:|
| `pageTitle` | 网页标题 | string | ✓ |
| `bodyText` | 提取的网页正文 | string | ✓ |

---

## 5. 模板引擎

### 5.1 核心接口

```typescript
// electron/prompt-engine.ts

interface ParsedTemplate {
  meta: PromptTemplateMeta
  messages: ChatMessage[]
}

/**
 * 加载并解析一个 Prompt 模板
 * 读取 meta.json + 所有 .md 消息文件
 */
function loadTemplate(kbPath: string, templateId: string): ParsedTemplate

/**
 * 渲染模板：将 {{variable}} 替换为实际值
 * 返回可直接传给 LLM 的 ChatMessage[]
 */
function renderTemplate(
  template: ParsedTemplate,
  variables: Record<string, string | string[]>
): ChatMessage[]

/**
 * 列出所有可用模板的元数据
 */
function listTemplates(kbPath: string): PromptTemplateMeta[]

/**
 * 保存模板（meta.json + .md 文件）
 */
function saveTemplate(kbPath: string, templateId: string, data: {
  meta?: Partial<PromptTemplateMeta>
  messages?: Record<string, string>  // role -> content
}): void

/**
 * 重置模板为内置默认值
 */
function resetTemplate(kbPath: string, templateId: string): void
```

### 5.2 内置默认值

应用打包时内置所有默认模板。首次启动时，如果用户知识库中没有 `schema/prompts/` 目录，自动复制内置模板。

内置模板存储在 `electron/prompt-defaults.ts` 中，以字符串常量形式存在。

---

## 6. 管理 UI

### 6.1 位置

集成到 SettingsView，新增 **"Prompt 模板"** 标签页。

### 6.2 布局

```
┌─────────────────────────────────────────────────┐
│  设置                                    [关闭]  │
├────────┬────────────────────────────────────────┤
│        │                                        │
│ LLM 配置 │   Prompt 模板                         │
│        │                                        │
│ Prompt │   [模板卡片网格]                         │
│ 模板   │   ┌──────┐ ┌──────┐ ┌──────┐          │
│        │   │编译  │ │编译  │ │编译  │          │
│        │   │分析  │ │生成  │ │计划  │          │
│        │   └──────┘ └──────┘ └──────┘          │
│        │                                        │
│        │   [选中模板的详情面板]                    │
│        │   ┌──────────────────────────────────┐ │
│        │   │ 模板名称 + 描述 + 场景标签        │ │
│        │   │                                  │ │
│        │   │ 📌 可用变量：                      │ │
│        │   │  • systemRules — 全局系统规则     │ │
│        │   │  • compileRules — 编译规则        │ │
│        │   │  ...                              │ │
│        │   │                                  │ │
│        │   │ [System] [User] [Assistant] [Tool]│ │
│        │   │ ┌──────────────────────────────┐ │ │
│        │   │ │ Markdown 编辑区              │ │ │
│        │   │ │ {{variable}} 高亮显示        │ │ │
│        │   │ └──────────────────────────────┘ │ │
│        │   │                                  │ │
│        │   │ [保存] [重置为默认]               │ │
│        │   └──────────────────────────────────┘ │
└────────┴────────────────────────────────────────┘
```

### 6.3 交互细节

1. **模板列表**：卡片网格，显示名称 + 场景标签（compile/qa/review/utility）
2. **变量面板**：选中模板后，顶部显示变量列表
   - 格式：`变量名 — 中文说明 — [必填/可选]`
   - 数组类型标注 `[数组]`
3. **消息编辑器**：Tab 切换 4 种角色
   - 只显示该模板实际使用的角色 tab
   - Markdown 编辑区，`{{variable}}` 语法高亮
4. **保存**：写入 `schema/prompts/<id>/` 目录下的文件
5. **重置为默认**：从应用内置默认值恢复

### 6.4 新增 IPC 通道

```typescript
// preload.ts 新增
'prompt:list-templates'
'prompt:get-template'
'prompt:save-template'
'prompt:reset-template'
'prompt:render-preview'
```

---

## 7. 调用链改造

### 7.1 改造前

```typescript
// llm-service.ts
const messages: ChatMessage[] = [
  { role: 'system', content: fullSchema },
  { role: 'user', content: `分析以下资料...\n文件：${rawFileName}\n${rawContent}` }
]
const result = await chat(messages, 'compile')
```

### 7.2 改造后（最终状态）

迁移完成后，每个模板完全自包含，不再依赖外部 schema 文件：

```typescript
// llm-service.ts — compile-analysis 示例
const template = loadTemplate(kbPath, 'compile-analysis')
const messages = renderTemplate(template, {
  rawFileName: path.basename(rawFilePath),
  rawContent: rawContent.slice(0, 8000),
  wikiPageTitles: existingPages.map(p => p.title)
})
const result = await chat(messages, template.meta.scenario)
```

静态规则内容（系统规则、编译规则、文风指南等）已直接写入模板的 `system.md` 文件中。调用方只需提供运行时动态生成的变量（文件名、内容、页面列表等）。

### 7.3 conversationHistory 处理

**什么是 conversationHistory？**

问答管道支持多轮对话。用户首次提问后可以继续追问，系统会加载最近 N 轮历史消息（默认 10 轮），让 LLM 理解对话上下文。

数据来源：`conversation-store.ts` 中按 `convId` 存储的对话记录，每条消息包含 `role`（user/assistant）和 `content`。

消息结构示例：
```
[
  { role: 'user', content: '什么是 RAG？' },
  { role: 'assistant', content: 'RAG（检索增强生成）是...' },
  { role: 'user', content: '它和 fine-tuning 有什么区别？' },
  { role: 'assistant', content: '主要区别在于...' }
]
```

**为什么不能放在模板里？**

conversationHistory 是一组**交替的 user/assistant 消息**，每条都是独立的消息角色。模板的单个 .md 文件只能定义一个角色的内容，无法在一个文件中表达多条不同角色的消息。因此必须在代码层注入。

**注入方式**：

```typescript
// qa-service.ts
const template = loadTemplate(kbPath, 'qa-main')
const baseMessages = renderTemplate(template, {
  question,
  contextChunks: ctx.contextChunks
})

// conversationHistory 插入到 system 和 user 消息之间
const systemMsg = baseMessages.filter(m => m.role === 'system')
const userMsg = baseMessages.filter(m => m.role === 'user')
const historyMsgs = conversationHistory.map(h => ({
  role: h.role as 'user' | 'assistant',
  content: h.content
}))

const messages = [...systemMsg, ...historyMsgs, ...userMsg]
```

这样 `conversationHistory` 不需要在模板 .md 文件中出现，由代码层在渲染后注入。

---

## 8. 测试策略

### 8.1 引擎单元测试（tests/prompt-engine.test.ts）

- 加载模板目录，正确解析 meta.json + .md 文件
- 变量插值：`{{var}}` 正确替换
- 数组循环：`{{#items}}...{{/items}}` 正确展开
- 未提供变量：保留原始占位符
- 转义：`\{{literal}}` 输出字面量
- 缺失 .md 文件：跳过该角色
- 损坏的 meta.json：抛出明确错误
- saveTemplate / resetTemplate 功能

### 8.2 渲染层测试（src/views/SettingsView.test.tsx）

- 模板列表正确渲染
- 变量面板显示名称 + 中文说明
- Tab 切换 system/user/assistant/tool
- 保存后文件内容正确
- 重置为默认值

### 8.3 迁移验证

- 每个旧 prompt 渲染结果与新模板渲染结果一致（diff 测试）
- 10 个模板全部覆盖

---

## 9. 迁移计划

### 9.1 10 个 Prompt 迁移映射

| # | 当前位置 | 新模板 ID | 场景 |
|---|---------|-----------|------|
| 1 | `llm-service.ts:384` 分析 | `compile-analysis` | compile |
| 2 | `llm-service.ts:392` 生成 | `compile-generation` | compile |
| 3 | `compile-service.ts:476` 计划 | `compile-plan` | compile |
| 4 | `compile-service.ts:256` 审查 | `compile-review` | review |
| 5 | `compile-service.ts:597` 重试 | `compile-retry` | compile |
| 6 | `ipc-handlers.ts:611` IPC重试 | `ipc-compile-retry` | compile |
| 7 | `qa-service.ts:427` 主问答 | `qa-main` | qa |
| 8 | `qa-service.ts:492` 回答审查 | `qa-review` | qa |
| 9 | `qa-service.ts:563` 归档检查 | `qa-archive-check` | qa |
| 10 | `url-fetcher.ts:78` 提取 | `url-extract` | utility |

### 9.2 迁移步骤

1. 创建模板引擎 `electron/prompt-engine.ts`
2. 创建内置默认模板 `electron/prompt-defaults.ts`
3. 创建 10 个模板目录和文件（从现有代码提取）
4. 修改调用方：4 个文件中的 prompt 构建代码改为模板驱动
5. 新增 IPC 通道和 handler
6. 创建管理 UI 组件
7. 删除旧代码：`schema-loader.ts`、内联 prompt、旧 schema 文件
8. 编写测试

### 9.3 文件变更清单

**新增**：
- `electron/prompt-engine.ts` — 模板引擎
- `electron/prompt-defaults.ts` — 内置默认模板
- `schema/prompts/` — 10 个模板目录
- `src/components/PromptTemplateManager.tsx` — 管理 UI
- `tests/prompt-engine.test.ts` — 引擎测试

**修改**：
- `electron/preload.ts` — 新增 5 个 IPC 通道
- `electron/ipc-handlers.ts` — 新增 handler + 重写 Prompt 6
- `electron/llm-service.ts` — 重写 Prompt 1, 2
- `electron/compile-service.ts` — 重写 Prompt 3, 4, 5
- `electron/qa-service.ts` — 重写 Prompt 7, 8, 9
- `electron/url-fetcher.ts` — 重写 Prompt 10
- `src/views/SettingsView.tsx` — 新增 Prompt 模板标签页
- `src/hooks/useIPC.ts` — 新增 IPC 方法

**删除**：
- `electron/schema-loader.ts`
- `schema/system.md`
- `schema/compile-rules.md`
- `schema/style-guide.md`
- `schema/links-rules.md`
