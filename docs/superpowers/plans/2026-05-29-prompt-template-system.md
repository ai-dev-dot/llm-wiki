# Prompt 模板管理系统实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 10 个硬编码 LLM prompt 迁移为基于文件的模板系统，支持 Mustache 风格变量插值、自然语言 Markdown 编辑、UI 管理。

**Architecture:** 每个模板是一个目录（`schema/prompts/<id>/`），包含 `meta.json`（元数据+变量定义）和若干 `.md` 文件（system/user/assistant/tool 消息内容）。模板引擎负责加载、解析、变量插值。管理 UI 集成到 SettingsView。

**Tech Stack:** TypeScript, Mustache (手动实现轻量版), React, Tailwind CSS, Vitest

**设计文档:** `docs/superpowers/specs/2026-05-29-prompt-template-design.md`

---

## 文件结构总览

```
新增：
  electron/prompt-engine.ts              — 模板引擎（加载、解析、渲染）
  electron/prompt-defaults.ts            — 10 个内置默认模板
  src/components/PromptTemplateManager.tsx — 模板管理 UI 组件
  tests/prompt-engine.test.ts            — 引擎单元测试

修改：
  electron/kb-init.ts                    — 初始化 schema/prompts/ 目录
  electron/preload.ts                    — 新增 5 个 IPC 通道
  electron/ipc-handlers.ts              — 新增 prompt: handler + 重写 ipc-compile-retry
  electron/llm-service.ts              — 重写 compile-analysis, compile-generation
  electron/compile-service.ts          — 重写 compile-plan, compile-review, compile-retry
  electron/qa-service.ts               — 重写 qa-main, qa-review, qa-archive-check
  electron/url-fetcher.ts              — 重写 url-extract
  src/hooks/useIPC.ts                  — 新增 prompt IPC 方法
  src/test-utils/mock-ipc.ts           — 新增 prompt mock
  src/views/SettingsView.tsx           — 新增 Prompt 模板标签页

删除：
  electron/schema-loader.ts            — 旧 schema 加载器
```

---

## Task 1: 内置默认模板 — prompt-defaults.ts

**Files:**
- Create: `electron/prompt-defaults.ts`

此文件包含 10 个模板的默认内容，打包在应用中。每个模板提供 `meta.json` 内容和各角色 `.md` 内容。

模板内容从现有代码中提取（设计文档第 9.1 节映射表）。

### Step 1: 创建 prompt-defaults.ts

```typescript
// electron/prompt-defaults.ts
/**
 * 内置默认 Prompt 模板。
 * 首次启动或重置时写入 schema/prompts/ 目录。
 */
import type { PromptTemplateMeta } from './prompt-engine'

interface TemplateDefaults {
  meta: PromptTemplateMeta
  messages: Record<string, string> // role -> content
}

// ──────────────────────────────────────────────
// 1. compile-analysis（来源：llm-service.ts:384-387）
// ──────────────────────────────────────────────
const compileAnalysis: TemplateDefaults = {
  meta: {
    id: 'compile-analysis',
    name: '编译分析',
    description: '分析原始资料，识别主题结构和可合并的已有页面',
    scenario: 'compile',
    variables: [
      { name: 'rawFileName', description: '原始文件名', required: true },
      { name: 'rawContent', description: '原始文件内容（截取前 8000 字符）', required: true },
      { name: 'wikiPageTitles', description: '已有 Wiki 页面标题列表（数组）', required: true },
    ],
  },
  messages: {
    // system.md —— 包含原 system.md + compile-rules.md + style-guide.md + links-rules.md 全部内容
    // 以下为合并后的默认值，从 kb-init.ts 提取
    system: `# 系统指令\n\n你是 KnowCompile 的知识编译助手...（从 kb-init.ts DEFAULT_SYSTEM 提取）\n\n# 编译规则\n\n...（从 DEFAULT_COMPILE_RULES 提取）\n\n# 文风指南\n\n...（从 DEFAULT_STYLE_GUIDE 提取）\n\n# 链接规则\n\n...（从 DEFAULT_LINKS_RULES 提取）`,
    user: `分析以下资料。识别：1) 资料整体主题和结构 2) 哪些已有页面可以合并更新 3) 如果确实需要新建页面，主题差异是否足够大且各有独立成文的内容？优先合并，只在必要时新建。\n\n## 资料：{{rawFileName}}\n\n{{rawContent}}\n\n## 已有页面\n\n{{#wikiPageTitles}}\n- {{.}}\n{{/wikiPageTitles}}`,
  },
}
```

> **重要说明**：上面的 `system` 内容用省略号表示，实际实现时必须从 `electron/kb-init.ts` 的 `DEFAULT_SYSTEM`、`DEFAULT_COMPILE_RULES`、`DEFAULT_STYLE_GUIDE`、`DEFAULT_LINKS_RULES` 四个常量完整复制并合并为一个字符串。以下 9 个模板同理——各自的 `system.md` 内容从对应的现有代码中提取。

### Step 2: 提取所有 10 个模板的默认内容

每个模板的来源和内容：

| 模板 | system.md 来源 | user.md 来源 |
|------|---------------|-------------|
| `compile-analysis` | 合并 DEFAULT_SYSTEM + COMPILE_RULES + STYLE_GUIDE + LINKS_RULES | llm-service.ts:385 user content |
| `compile-generation` | 同上 | llm-service.ts:393-412 user content |
| `compile-plan` | 合并 DEFAULT_SYSTEM + COMPILE_RULES + STYLE_GUIDE | compile-service.ts:476-516 user content |
| `compile-review` | compile-service.ts:257 system content | compile-service.ts:269-277 user content |
| `compile-retry` | 合并 DEFAULT_SYSTEM + COMPILE_RULES + STYLE_GUIDE | compile-service.ts:598-609 user content |
| `ipc-compile-retry` | 合并 DEFAULT_SYSTEM + COMPILE_RULES + STYLE_GUIDE | ipc-handlers.ts:613 user content |
| `qa-main` | qa-service.ts:373-388 buildSystemPrompt 内容（不含 contextText） | qa-service.ts:435 user content |
| `qa-review` | qa-service.ts:493 system content | qa-service.ts:494-513 user content |
| `qa-archive-check` | qa-service.ts:564 system content | qa-service.ts:565-572 user content |
| `url-extract` | url-fetcher.ts:81 system content | url-fetcher.ts:85-86 user content |

### Step 3: 导出函数

```typescript
/** 获取指定模板的默认内容 */
export function getDefaultTemplate(templateId: string): TemplateDefaults | undefined {
  return ALL_DEFAULTS[templateId]
}

/** 获取所有默认模板的 ID 列表 */
export function getDefaultTemplateIds(): string[] {
  return Object.keys(ALL_DEFAULTS)
}

const ALL_DEFAULTS: Record<string, TemplateDefaults> = {
  'compile-analysis': compileAnalysis,
  'compile-generation': compileGeneration,
  'compile-plan': compilePlan,
  'compile-review': compileReview,
  'compile-retry': compileRetry,
  'ipc-compile-retry': ipcCompileRetry,
  'qa-main': qaMain,
  'qa-review': qaReview,
  'qa-archive-check': qaArchiveCheck,
  'url-extract': urlExtract,
}
```

### Step 4: 提交

```bash
git add electron/prompt-defaults.ts
git commit -m "feat: add built-in default prompt templates for all 10 prompts"
```

---

## Task 2: 模板引擎 — prompt-engine.ts

**Files:**
- Create: `electron/prompt-engine.ts`
- Create: `tests/prompt-engine.test.ts`

### Step 1: 编写引擎测试

```typescript
// tests/prompt-engine.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import path from 'path'
import os from 'os'
import {
  loadTemplate,
  renderTemplate,
  listTemplates,
  saveTemplate,
  resetTemplate,
  type PromptTemplateMeta,
  type ParsedTemplate,
} from '../electron/prompt-engine'

const TEST_KB = path.join(os.tmpdir(), 'knowcompile-test-prompt-engine')

function setupTemplateDir() {
  const tplDir = path.join(TEST_KB, 'schema', 'prompts', 'test-tpl')
  fs.mkdirSync(tplDir, { recursive: true })
  fs.writeFileSync(path.join(tplDir, 'meta.json'), JSON.stringify({
    id: 'test-tpl',
    name: '测试模板',
    description: '用于测试',
    scenario: 'compile',
    variables: [
      { name: 'fileName', description: '文件名', required: true },
      { name: 'items', description: '项目列表', required: false },
    ],
  }), 'utf-8')
  fs.writeFileSync(path.join(tplDir, 'system.md'), '你是助手。规则：{{rules}}', 'utf-8')
  fs.writeFileSync(path.join(tplDir, 'user.md'), '文件：{{fileName}}\n\n{{#items}}- {{name}}: {{value}}\n{{/items}}', 'utf-8')
}

beforeEach(() => {
  fs.mkdirSync(TEST_KB, { recursive: true })
  setupTemplateDir()
})

afterEach(() => {
  fs.rmSync(TEST_KB, { recursive: true, force: true })
})

describe('loadTemplate', () => {
  it('loads meta.json and message files', () => {
    const tpl = loadTemplate(TEST_KB, 'test-tpl')
    expect(tpl.meta.id).toBe('test-tpl')
    expect(tpl.meta.name).toBe('测试模板')
    expect(tpl.meta.scenario).toBe('compile')
    expect(tpl.meta.variables).toHaveLength(2)
    expect(tpl.messages).toHaveLength(2)
    expect(tpl.messages[0].role).toBe('system')
    expect(tpl.messages[1].role).toBe('user')
  })

  it('throws when template not found', () => {
    expect(() => loadTemplate(TEST_KB, 'nonexistent')).toThrow()
  })

  it('skips missing message files', () => {
    // test-tpl has no assistant.md
    const tpl = loadTemplate(TEST_KB, 'test-tpl')
    expect(tpl.messages.find(m => m.role === 'assistant')).toBeUndefined()
  })
})

describe('renderTemplate', () => {
  it('replaces string variables', () => {
    const tpl = loadTemplate(TEST_KB, 'test-tpl')
    const msgs = renderTemplate(tpl, { fileName: 'test.md', rules: '保持简洁' })
    expect(msgs[1].content).toContain('文件：test.md')
    expect(msgs[0].content).toContain('保持简洁')
  })

  it('renders array loop with Mustache syntax', () => {
    const tpl = loadTemplate(TEST_KB, 'test-tpl')
    const msgs = renderTemplate(tpl, {
      fileName: 'test.md',
      rules: 'rule',
      items: [
        { name: 'A', value: '1' },
        { name: 'B', value: '2' },
      ],
    })
    expect(msgs[1].content).toContain('- A: 1')
    expect(msgs[1].content).toContain('- B: 2')
  })

  it('keeps unresolved variables as-is', () => {
    const tpl = loadTemplate(TEST_KB, 'test-tpl')
    const msgs = renderTemplate(tpl, { rules: 'rule' })
    expect(msgs[1].content).toContain('{{fileName}}')
  })

  it('handles escape syntax \\{{literal}}', () => {
    const tplDir = path.join(TEST_KB, 'schema', 'prompts', 'escape-tpl')
    fs.mkdirSync(tplDir, { recursive: true })
    fs.writeFileSync(path.join(tplDir, 'meta.json'), JSON.stringify({
      id: 'escape-tpl', name: 'Escape', description: '', scenario: 'utility', variables: [],
    }))
    fs.writeFileSync(path.join(tplDir, 'user.md'), '输出 \\{{literal}} 字面量')
    const tpl = loadTemplate(TEST_KB, 'escape-tpl')
    const msgs = renderTemplate(tpl, {})
    expect(msgs[0].content).toBe('输出 {{literal}} 字面量')
  })
})

describe('listTemplates', () => {
  it('returns all template metas', () => {
    const list = listTemplates(TEST_KB)
    expect(list).toHaveLength(1)
    expect(list[0].id).toBe('test-tpl')
  })
})

describe('saveTemplate', () => {
  it('saves message content to file', () => {
    saveTemplate(TEST_KB, 'test-tpl', { messages: { system: '新系统提示', user: '新用户提示' } })
    const tpl = loadTemplate(TEST_KB, 'test-tpl')
    expect(tpl.messages[0].content).toBe('新系统提示')
    expect(tpl.messages[1].content).toBe('新用户提示')
  })

  it('saves meta updates', () => {
    saveTemplate(TEST_KB, 'test-tpl', { meta: { name: '新名称' } })
    const tpl = loadTemplate(TEST_KB, 'test-tpl')
    expect(tpl.meta.name).toBe('新名称')
  })
})
```

### Step 2: 运行测试确认失败

```bash
npx vitest run tests/prompt-engine.test.ts
```

预期：FAIL — `Cannot find module '../electron/prompt-engine'`

### Step 3: 实现模板引擎

```typescript
// electron/prompt-engine.ts
import fs from 'fs'
import path from 'path'
import { getDefaultTemplate } from './prompt-defaults'

export interface PromptVariable {
  name: string
  description: string
  required: boolean
  defaultValue?: string
}

export interface PromptTemplateMeta {
  id: string
  name: string
  description: string
  scenario: 'compile' | 'qa' | 'review' | 'utility'
  variables: PromptVariable[]
}

export interface ParsedTemplate {
  meta: PromptTemplateMeta
  messages: { role: 'system' | 'user' | 'assistant' | 'tool'; content: string }[]
}

const MESSAGE_ROLES = ['system', 'user', 'assistant', 'tool'] as const

/** 加载单个模板：读取 meta.json + 所有 .md 消息文件 */
export function loadTemplate(kbPath: string, templateId: string): ParsedTemplate {
  const tplDir = path.join(kbPath, 'schema', 'prompts', templateId)
  if (!fs.existsSync(tplDir)) {
    throw new Error(`Template not found: ${templateId}`)
  }

  const metaPath = path.join(tplDir, 'meta.json')
  const meta: PromptTemplateMeta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'))

  const messages: ParsedTemplate['messages'] = []
  for (const role of MESSAGE_ROLES) {
    const filePath = path.join(tplDir, `${role}.md`)
    if (fs.existsSync(filePath)) {
      const content = fs.readFileSync(filePath, 'utf-8').trim()
      if (content) {
        messages.push({ role, content })
      }
    }
  }

  return { meta, messages }
}

/** 渲染模板：替换 {{variable}} 和 {{#array}}...{{/array}} 循环 */
export function renderTemplate(
  template: ParsedTemplate,
  variables: Record<string, string | Record<string, string>[]>
): { role: 'system' | 'user' | 'assistant' | 'tool'; content: string }[] {
  return template.messages.map(msg => ({
    role: msg.role,
    content: renderContent(msg.content, variables),
  }))
}

function renderContent(
  content: string,
  variables: Record<string, string | Record<string, string>[]>
): string {
  // 1. 处理转义 \{{ -> 临时占位符
  let result = content.replace(/\\\{\{/g, '\x00ESCAPED_OPEN\x00')

  // 2. 处理数组循环 {{#arr}}...{{/arr}}
  result = result.replace(
    /\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g,
    (_, arrName: string, template: string) => {
      const arr = variables[arrName]
      if (!Array.isArray(arr)) return ''
      return arr.map(item => {
        let rendered = template
        for (const [key, val] of Object.entries(item)) {
          rendered = rendered.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), val)
        }
        return rendered
      }).join('')
    }
  )

  // 3. 处理简单变量 {{var}}
  result = result.replace(/\{\{(\w+)\}\}/g, (_, varName: string) => {
    const val = variables[varName]
    if (typeof val === 'string') return val
    return `{{${varName}}}` // 未解析保留原样
  })

  // 4. 恢复转义
  result = result.replace(/\x00ESCAPED_OPEN\x00/g, '{{')

  return result
}

/** 列出所有模板的元数据 */
export function listTemplates(kbPath: string): PromptTemplateMeta[] {
  const promptsDir = path.join(kbPath, 'schema', 'prompts')
  if (!fs.existsSync(promptsDir)) return []

  const entries = fs.readdirSync(promptsDir, { withFileTypes: true })
  const metas: PromptTemplateMeta[] = []

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const metaPath = path.join(promptsDir, entry.name, 'meta.json')
    if (fs.existsSync(metaPath)) {
      try {
        metas.push(JSON.parse(fs.readFileSync(metaPath, 'utf-8')))
      } catch {
        // 跳过损坏的 meta.json
      }
    }
  }

  return metas
}

/** 保存模板内容（meta 和/或消息） */
export function saveTemplate(
  kbPath: string,
  templateId: string,
  data: {
    meta?: Partial<PromptTemplateMeta>
    messages?: Record<string, string>
  }
): void {
  const tplDir = path.join(kbPath, 'schema', 'prompts', templateId)
  if (!fs.existsSync(tplDir)) {
    throw new Error(`Template not found: ${templateId}`)
  }

  if (data.meta) {
    const metaPath = path.join(tplDir, 'meta.json')
    const existing: PromptTemplateMeta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'))
    const updated = { ...existing, ...data.meta }
    fs.writeFileSync(metaPath, JSON.stringify(updated, null, 2), 'utf-8')
  }

  if (data.messages) {
    for (const [role, content] of Object.entries(data.messages)) {
      const filePath = path.join(tplDir, `${role}.md`)
      fs.writeFileSync(filePath, content, 'utf-8')
    }
  }
}

/** 重置模板为内置默认值（由 prompt-defaults.ts 提供） */
export function resetTemplate(kbPath: string, templateId: string): void {
  const defaults = getDefaultTemplate(templateId)
  if (!defaults) {
    throw new Error(`No default template found: ${templateId}`)
  }
  saveTemplate(kbPath, templateId, defaults)
}
```

### Step 4: 运行测试确认通过

```bash
npx vitest run tests/prompt-engine.test.ts
```

预期：全部 PASS

### Step 5: 提交

```bash
git add electron/prompt-engine.ts tests/prompt-engine.test.ts
git commit -m "feat: add prompt template engine with Mustache-style interpolation"
```

---

## Task 3: 模板目录初始化 — kb-init.ts

**Files:**
- Modify: `electron/kb-init.ts`

在知识库初始化时创建 `schema/prompts/` 目录并写入默认模板。

### Step 1: 在 kb-init.ts 中添加模板初始化逻辑

在 `initKnowledgeBase` 函数中，现有 schema 文件写入之后添加：

```typescript
// electron/kb-init.ts — 在现有 schema 写入逻辑之后添加
import { getDefaultTemplate, getDefaultTemplateIds } from './prompt-defaults'
import { saveTemplate } from './prompt-engine'

// 在 initKnowledgeBase() 函数内，schema 文件写入之后：
function initPromptTemplates(basePath: string): void {
  const promptsDir = path.join(basePath, 'schema', 'prompts')
  if (!fs.existsSync(promptsDir)) {
    fs.mkdirSync(promptsDir, { recursive: true })
  }

  for (const templateId of getDefaultTemplateIds()) {
    const tplDir = path.join(promptsDir, templateId)
    if (!fs.existsSync(tplDir)) {
      fs.mkdirSync(tplDir, { recursive: true })
    }
    // 写入 meta.json
    const defaults = getDefaultTemplate(templateId)!
    const metaPath = path.join(tplDir, 'meta.json')
    if (!fs.existsSync(metaPath)) {
      fs.writeFileSync(metaPath, JSON.stringify(defaults.meta, null, 2), 'utf-8')
    }
    // 写入 .md 文件（仅当不存在时）
    for (const [role, content] of Object.entries(defaults.messages)) {
      const mdPath = path.join(tplDir, `${role}.md`)
      if (!fs.existsSync(mdPath)) {
        fs.writeFileSync(mdPath, content, 'utf-8')
      }
    }
  }
}
```

### Step 2: 在 initKnowledgeBase 中调用 initPromptTemplates

找到 `initKnowledgeBase` 函数中写入 schema 文件的位置，在其后添加 `initPromptTemplates(basePath)` 调用。

### Step 3: 运行 kb-init 测试确认不破坏现有功能

```bash
npx vitest run tests/kb-init.test.ts
```

### Step 4: 提交

```bash
git add electron/kb-init.ts
git commit -m "feat: initialize prompt template directories in kb-init"
```

---

## Task 4: IPC 通道与 Handler

**Files:**
- Modify: `electron/preload.ts:3-49` — 新增 5 个通道
- Modify: `electron/ipc-handlers.ts` — 新增 prompt: handler

### Step 1: 在 preload.ts 的 ALLOWED_CHANNELS 中添加通道

在 `ALLOWED_CHANNELS` Set 中添加：

```typescript
// 在 'schema:list' 等 schema 通道附近添加
// Prompt templates
'prompt:list-templates', 'prompt:get-template', 'prompt:save-template',
'prompt:reset-template', 'prompt:render-preview',
```

### Step 2: 在 ipc-handlers.ts 中添加 handler

在 ipc-handlers.ts 中合适位置（建议在 schema handler 附近）添加：

```typescript
import { loadTemplate, renderTemplate, listTemplates, saveTemplate, resetTemplate } from './prompt-engine'
import { getDefaultTemplate } from './prompt-defaults'

// Prompt template management
ipcMain.handle('prompt:list-templates', (_event, kbPath: string) => {
  return listTemplates(kbPath)
})

ipcMain.handle('prompt:get-template', (_event, kbPath: string, templateId: string) => {
  return loadTemplate(kbPath, templateId)
})

ipcMain.handle('prompt:save-template', (_event, kbPath: string, templateId: string, data) => {
  saveTemplate(kbPath, templateId, data)
  return { success: true }
})

ipcMain.handle('prompt:reset-template', (_event, kbPath: string, templateId: string) => {
  resetTemplate(kbPath, templateId)
  return { success: true }
})

ipcMain.handle('prompt:render-preview', (_event, kbPath: string, templateId: string) => {
  const tpl = loadTemplate(kbPath, templateId)
  // 用变量描述作为示例值渲染预览
  const sampleVars: Record<string, string> = {}
  for (const v of tpl.meta.variables) {
    sampleVars[v.name] = v.defaultValue || `[${v.description}]`
  }
  return renderTemplate(tpl, sampleVars)
})
```

### Step 3: 运行 TypeScript 编译检查

```bash
npx tsc --noEmit
```

### Step 4: 提交

```bash
git add electron/preload.ts electron/ipc-handlers.ts
git commit -m "feat: add IPC channels for prompt template management"
```

---

## Task 5: 渲染层 IPC 接口 + Mock

**Files:**
- Modify: `src/hooks/useIPC.ts` — 新增 5 个方法
- Modify: `src/test-utils/mock-ipc.ts` — 新增 mock

### Step 1: 在 useIPC.ts 中添加 prompt 方法

在 `useIPC` 返回对象中添加：

```typescript
    // Prompt templates
    listPromptTemplates: (kbPath: string) =>
      api.invoke('prompt:list-templates', kbPath) as Promise<PromptTemplateMeta[]>,
    getPromptTemplate: (kbPath: string, templateId: string) =>
      api.invoke('prompt:get-template', kbPath, templateId) as Promise<ParsedTemplate>,
    savePromptTemplate: (kbPath: string, templateId: string, data) =>
      api.invoke('prompt:save-template', kbPath, templateId, data) as Promise<{ success: boolean }>,
    resetPromptTemplate: (kbPath: string, templateId: string) =>
      api.invoke('prompt:reset-template', kbPath, templateId) as Promise<{ success: boolean }>,
    renderPromptPreview: (kbPath: string, templateId: string) =>
      api.invoke('prompt:render-preview', kbPath, templateId) as Promise<{ role: string; content: string }[]>,
```

### Step 2: 在 mock-ipc.ts 中添加 mock

在 `createMockIPC` 返回对象中添加：

```typescript
    listPromptTemplates: vi.fn().mockResolvedValue([]),
    getPromptTemplate: vi.fn().mockResolvedValue({ meta: { id: '', name: '', description: '', scenario: 'compile', variables: [] }, messages: [] }),
    savePromptTemplate: vi.fn().mockResolvedValue({ success: true }),
    resetPromptTemplate: vi.fn().mockResolvedValue({ success: true }),
    renderPromptPreview: vi.fn().mockResolvedValue([]),
```

### Step 3: 运行渲染层测试确认不破坏

```bash
npx vitest run src/ --reporter=verbose 2>&1 | head -50
```

### Step 4: 提交

```bash
git add src/hooks/useIPC.ts src/test-utils/mock-ipc.ts
git commit -m "feat: add prompt template IPC methods and mocks"
```

---

## Task 6: 管理 UI — PromptTemplateManager.tsx

**Files:**
- Create: `src/components/PromptTemplateManager.tsx`

### Step 1: 创建组件

```tsx
// src/components/PromptTemplateManager.tsx
import { useState, useEffect } from 'react'
import { useIPC } from '../hooks/useIPC'

interface PromptVariable {
  name: string
  description: string
  required: boolean
  defaultValue?: string
}

interface PromptTemplateMeta {
  id: string
  name: string
  description: string
  scenario: string
  variables: PromptVariable[]
}

interface TemplateMessage {
  role: string
  content: string
}

const SCENARIO_LABELS: Record<string, string> = {
  compile: '编译',
  qa: '问答',
  review: '审查',
  utility: '工具',
}

const SCENARIO_COLORS: Record<string, string> = {
  compile: 'bg-blue-900/50 text-blue-300',
  qa: 'bg-green-900/50 text-green-300',
  review: 'bg-yellow-900/50 text-yellow-300',
  utility: 'bg-gray-700 text-gray-300',
}

export function PromptTemplateManager({ kbPath }: { kbPath: string }) {
  const ipc = useIPC()
  const [templates, setTemplates] = useState<PromptTemplateMeta[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [messages, setMessages] = useState<TemplateMessage[]>([])
  const [activeRole, setActiveRole] = useState<string>('system')
  const [editContent, setEditContent] = useState('')
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    ipc.listPromptTemplates(kbPath).then(setTemplates)
  }, [kbPath])

  useEffect(() => {
    if (!selected) return
    ipc.getPromptTemplate(kbPath, selected).then(tpl => {
      setMessages(tpl.messages)
      const firstRole = tpl.messages[0]?.role || 'system'
      setActiveRole(firstRole)
      setEditContent(tpl.messages.find(m => m.role === firstRole)?.content || '')
      setDirty(false)
    })
  }, [selected])

  const currentMeta = templates.find(t => t.id === selected)

  const handleRoleSwitch = (role: string) => {
    if (dirty) {
      if (!confirm('当前修改未保存，是否放弃？')) return
    }
    setActiveRole(role)
    setEditContent(messages.find(m => m.role === role)?.content || '')
    setDirty(false)
  }

  const handleSave = async () => {
    if (!selected) return
    setSaving(true)
    // 更新当前 role 的 content
    const updatedMessages = messages.map(m =>
      m.role === activeRole ? { ...m, content: editContent } : m
    )
    setMessages(updatedMessages)
    await ipc.savePromptTemplate(kbPath, selected, {
      messages: { [activeRole]: editContent },
    })
    setSaving(false)
    setDirty(false)
  }

  const handleReset = async () => {
    if (!selected) return
    if (!confirm('确定重置为默认模板？当前修改将丢失。')) return
    await ipc.resetPromptTemplate(kbPath, selected)
    // 重新加载
    const tpl = await ipc.getPromptTemplate(kbPath, selected)
    setMessages(tpl.messages)
    setEditContent(tpl.messages.find(m => m.role === activeRole)?.content || '')
    setDirty(false)
  }

  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold text-text">Prompt 模板</h2>

      {/* 模板卡片网格 */}
      <div className="grid grid-cols-3 gap-3">
        {templates.map(tpl => (
          <button
            key={tpl.id}
            onClick={() => setSelected(tpl.id)}
            className={`text-left p-3 rounded-lg border transition-colors ${
              selected === tpl.id
                ? 'border-accent bg-gray-800'
                : 'border-gray-700 bg-gray-900 hover:border-gray-500'
            }`}
          >
            <div className="font-medium text-sm text-text">{tpl.name}</div>
            <div className="text-xs text-text-muted mt-1">{tpl.description}</div>
            <span className={`inline-block mt-2 px-2 py-0.5 rounded text-xs ${SCENARIO_COLORS[tpl.scenario] || ''}`}>
              {SCENARIO_LABELS[tpl.scenario] || tpl.scenario}
            </span>
          </button>
        ))}
      </div>

      {/* 选中模板详情 */}
      {currentMeta && (
        <div className="bg-gray-900 rounded-lg border border-gray-700 p-5 space-y-4">
          {/* 头部 */}
          <div>
            <h3 className="font-semibold text-text">{currentMeta.name}</h3>
            <p className="text-sm text-text-muted">{currentMeta.description}</p>
          </div>

          {/* 变量面板 */}
          <div className="bg-gray-800/50 rounded p-3">
            <div className="text-xs font-medium text-text-muted mb-2">可用变量</div>
            <div className="space-y-1">
              {currentMeta.variables.map(v => (
                <div key={v.name} className="flex items-center gap-2 text-sm">
                  <code className="text-accent bg-gray-800 px-1.5 py-0.5 rounded text-xs">
                    {v.name}
                  </code>
                  <span className="text-text-muted">—</span>
                  <span className="text-text">{v.description}</span>
                  {v.required && <span className="text-red-400 text-xs">[必填]</span>}
                  {!v.required && <span className="text-gray-500 text-xs">[可选]</span>}
                </div>
              ))}
            </div>
          </div>

          {/* 消息 Tab */}
          <div className="flex gap-1 border-b border-gray-700">
            {messages.map(m => (
              <button
                key={m.role}
                onClick={() => handleRoleSwitch(m.role)}
                className={`px-3 py-1.5 text-xs font-medium rounded-t transition-colors ${
                  activeRole === m.role
                    ? 'bg-gray-800 text-text border-b-2 border-accent'
                    : 'text-text-muted hover:text-text'
                }`}
              >
                {m.role}
              </button>
            ))}
          </div>

          {/* 编辑区 */}
          <textarea
            value={editContent}
            onChange={e => { setEditContent(e.target.value); setDirty(true) }}
            className="w-full h-64 bg-gray-800 text-text font-mono text-sm p-3 rounded border border-gray-700 focus:border-accent outline-none resize-y"
            spellCheck={false}
          />

          {/* 操作按钮 */}
          <div className="flex gap-3">
            <button
              onClick={handleSave}
              disabled={!dirty || saving}
              className="px-4 py-2 bg-accent text-white rounded text-sm font-medium disabled:opacity-50"
            >
              {saving ? '保存中...' : '保存'}
            </button>
            <button
              onClick={handleReset}
              className="px-4 py-2 bg-gray-700 text-text rounded text-sm font-medium hover:bg-gray-600"
            >
              重置为默认
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
```

### Step 2: 运行渲染层测试

```bash
npx vitest run src/ --reporter=verbose 2>&1 | tail -20
```

### Step 3: 提交

```bash
git add src/components/PromptTemplateManager.tsx
git commit -m "feat: add PromptTemplateManager UI component"
```

---

## Task 7: 集成到 SettingsView

**Files:**
- Modify: `src/views/SettingsView.tsx:8,146-159`

### Step 1: 修改 Tab 状态类型

```typescript
// src/views/SettingsView.tsx — line 8
const [activeTab, setActiveTab] = useState<'general' | 'advanced' | 'prompts'>('general')
```

### Step 2: 添加 Tab 按钮

在现有 "高级" 按钮之后添加：

```tsx
        <button
          onClick={() => setActiveTab('prompts')}
          className={`px-5 py-2.5 text-sm font-medium rounded-t-lg transition-colors ${activeTab === 'prompts' ? 'bg-gray-800 text-text border-b-2 border-accent' : 'text-text-muted hover:text-text hover:bg-gray-800/50'}`}
        >
          Prompt 模板
        </button>
```

### Step 3: 添加 Tab 内容

在现有 advanced tab 内容块之后添加：

```tsx
      {activeTab === 'prompts' && (
        <PromptTemplateManager kbPath={kbPath} />
      )}
```

需要 import PromptTemplateManager：

```typescript
import { PromptTemplateManager } from '../components/PromptTemplateManager'
```

### Step 4: 运行渲染层测试

```bash
npx vitest run src/views/SettingsView.test.tsx --reporter=verbose
```

如果该文件不存在，运行全量渲染层测试：

```bash
npx vitest run src/
```

### Step 5: 提交

```bash
git add src/views/SettingsView.tsx
git commit -m "feat: integrate PromptTemplateManager into SettingsView"
```

---

## Task 8: 迁移编译管道 Prompt

**Files:**
- Modify: `electron/llm-service.ts:377-413` — compile-analysis + compile-generation
- Modify: `electron/compile-service.ts:476-516` — compile-plan
- Modify: `electron/compile-service.ts:256-278` — compile-review
- Modify: `electron/compile-service.ts:597-610` — compile-retry

### Step 1: 迁移 llm-service.ts 的 compile-analysis

将 lines 384-387 的硬编码 prompt 替换为模板调用：

```typescript
// 替换前：
const fullSchema = loadSchemaPrompt(kbPath) // line 377
const analysisPrompt: ChatMessage[] = [
  { role: 'system', content: fullSchema },
  { role: 'user', content: `分析以下资料。识别：...` },
]

// 替换后：
const analysisTemplate = loadTemplate(kbPath, 'compile-analysis')
const analysisPrompt = renderTemplate(analysisTemplate, {
  rawFileName,
  rawContent: rawContent.slice(0, 8000),
  wikiPageTitles: existingPages.map(p => p.title),
})
```

### Step 2: 迁移 llm-service.ts 的 compile-generation

将 lines 392-413 替换：

```typescript
// 替换后：
const generationTemplate = loadTemplate(kbPath, 'compile-generation')
const generationPrompt = renderTemplate(generationTemplate, {
  rawFileName,
  rawContent: rawContent.slice(0, 8000),
  wikiPageTitles: existingPages.map(p => p.title),
  analysisResult: analysis,
})
```

### Step 3: 迁移 compile-service.ts 的 compile-plan

将 lines 476-516 替换：

```typescript
// 替换后：
const planTemplate = loadTemplate(kbPath, 'compile-plan')
const planMessages = renderTemplate(planTemplate, {
  rawFileName,
  rawSummary,
  candidatePages: candidates.map(c => ({
    title: c.title,
    content: c.content.slice(0, 1500),
    similarity: String(c.similarity),
  })),
})
```

### Step 4: 迁移 compile-service.ts 的 compile-review

将 lines 256-278 替换：

```typescript
const reviewTemplate = loadTemplate(kbPath, 'compile-review')
const reviewPrompt = renderTemplate(reviewTemplate, {
  rawFileName,
  rawSummary,
  compileOutput: compileOutput.slice(0, 8000),
})
```

### Step 5: 迁移 compile-service.ts 的 compile-retry

将 lines 597-610 替换：

```typescript
const retryTemplate = loadTemplate(kbPath, 'compile-retry')
const retryPrompt = renderTemplate(retryTemplate, {
  reviewFeedback: reviewResult.feedback,
  previousOutput: compileOutput,
})
```

### Step 6: 添加 import

在 llm-service.ts 和 compile-service.ts 顶部添加：

```typescript
import { loadTemplate, renderTemplate } from './prompt-engine'
```

### Step 7: 移除旧的 schema-loader 引用

在 llm-service.ts 中移除 `import { loadSchemaPrompt } from './schema-loader'` 和 `const fullSchema = loadSchemaPrompt(kbPath)`。

在 compile-service.ts 中移除 `import { loadSchemaPrompt } from './schema-loader'` 和 `const schemaContent = loadSchemaPrompt(kbPath)`。

### Step 8: 运行编译检查 + 测试

```bash
npx tsc --noEmit
npx vitest run tests/compile-service.test.ts --reporter=verbose
npx vitest run tests/llm-service.test.ts --reporter=verbose
```

### Step 9: 提交

```bash
git add electron/llm-service.ts electron/compile-service.ts
git commit -m "feat: migrate compile pipeline prompts to template system"
```

---

## Task 9: 迁移 QA 管道 Prompt

**Files:**
- Modify: `electron/qa-service.ts:364-436,492-514,563-573`

### Step 1: 迁移 qa-main

将 `buildSystemPrompt` 函数（lines 364-389）和消息构建（lines 427-436）替换。

注意：`ctx.contextText` 已经是 `buildContext` 返回的格式化字符串，当前无需重构为结构化数组。`qa-main` 模板的 `user.md` 中使用 `{{contextText}}` 变量。

```typescript
// 删除 buildSystemPrompt 函数

// 替换消息构建（非流式，lines 427-436）：
const qaTemplate = loadTemplate(kbPath, 'qa-main')
const baseMessages = renderTemplate(qaTemplate, {
  question,
  contextText: ctx.contextText,
})
const systemMsg = baseMessages.filter(m => m.role === 'system')
const userMsg = baseMessages.filter(m => m.role === 'user')
const historyMsgs = (conversationHistory || []).map(h => ({
  role: h.role as 'user' | 'assistant',
  content: h.content,
}))
const allMessages: ChatMessage[] = [...systemMsg, ...historyMsgs, ...userMsg]
```

流式版本（lines 635-643）做相同替换。

同步更新 `prompt-defaults.ts` 中 `qa-main` 的变量定义：将 `contextChunks` 改为 `contextText`（string 类型），user.md 模板中使用 `{{contextText}}`。

### Step 2: 迁移 qa-review

将 lines 492-514 替换：

```typescript
const reviewTemplate = loadTemplate(kbPath, 'qa-review')
const reviewPrompt = renderTemplate(reviewTemplate, {
  question,
  answer,
  sourcePages: sources.map(s => ({ title: s.title })),
})
```

### Step 3: 迁移 qa-archive-check

将 lines 563-573 替换：

```typescript
const checkTemplate = loadTemplate(kbPath, 'qa-archive-check')
const checkPrompt = renderTemplate(checkTemplate, {
  question,
  answer: answer.slice(0, 500),
  sourceTitles: sourceTitles,
})
```

### Step 4: 添加 import，移除旧引用

```typescript
import { loadTemplate, renderTemplate } from './prompt-engine'
```

移除 `import fs from 'fs'` 和 `import path from 'path'`（如果仅被 buildSystemPrompt 使用）。

### Step 5: 运行测试

```bash
npx tsc --noEmit
npx vitest run tests/qa-service.test.ts --reporter=verbose
npx vitest run tests/qa-pipeline.test.ts --reporter=verbose
```

### Step 6: 提交

```bash
git add electron/qa-service.ts
git commit -m "feat: migrate QA pipeline prompts to template system"
```

---

## Task 10: 迁移工具 Prompt

**Files:**
- Modify: `electron/url-fetcher.ts:78-87`
- Modify: `electron/ipc-handlers.ts:611-616`

### Step 1: 迁移 url-fetcher.ts

将 lines 78-87 替换：

```typescript
// 替换前：
const content = await chat([
  { role: 'system', content: '你是一个网页内容提取器...' },
  { role: 'user', content: `网页标题：${pageTitle}\n\n提取的文本：\n${bodyText}` },
], overrideSettings)

// 替换后：
const extractTemplate = loadTemplate(kbPath, 'url-extract')
const extractMessages = renderTemplate(extractTemplate, {
  pageTitle,
  bodyText,
})
const content = await chat(extractMessages, overrideSettings)
```

注意：`chat()` 的签名可能需要调整，因为当前它接受 `ChatMessage[]`，而 `renderTemplate` 返回的类型需要匹配。

### Step 2: 迁移 ipc-handlers.ts 的 ipc-compile-retry

将 lines 611-616 替换：

```typescript
// 替换前：
const schema = loadSchemaPrompt(kbPath)
compileResult = await chat([
  { role: 'system', content: schema },
  { role: 'user', content: `你上一轮编译的输出有以下质量问题...${errorList}\n\n上一轮输出：\n${lastOutput}` },
])

// 替换后：
const retryTemplate = loadTemplate(kbPath, 'ipc-compile-retry')
const retryMessages = renderTemplate(retryTemplate, {
  reviewFeedback: errorList,
  previousOutput: lastOutput,
  errorList: validationErrors,
})
compileResult = await chat(retryMessages)
```

### Step 3: 添加 import

```typescript
import { loadTemplate, renderTemplate } from './prompt-engine'
```

### Step 4: 运行测试

```bash
npx tsc --noEmit
```

### Step 5: 提交

```bash
git add electron/url-fetcher.ts electron/ipc-handlers.ts
git commit -m "feat: migrate utility prompts to template system"
```

---

## Task 11: 删除旧代码 + 清理

**Files:**
- Delete: `electron/schema-loader.ts`
- Modify: `electron/kb-init.ts` — 移除旧 schema 文件写入逻辑（可选，保留兼容性）

### Step 1: 确认无残留引用

```bash
grep -r "loadSchemaPrompt" electron/ --include="*.ts"
grep -r "schema-loader" electron/ --include="*.ts"
```

预期：无结果。如果有残留引用，先清理。

### Step 2: 删除 schema-loader.ts

```bash
rm electron/schema-loader.ts
```

### Step 3: 运行全量测试

```bash
npm test
```

### Step 4: 提交

```bash
git add -A
git commit -m "chore: remove old schema-loader, prompt template migration complete"
```

---

## 最终验证清单

- [ ] `npx tsc --noEmit` — 无类型错误
- [ ] `npm test` — 全量测试通过
- [ ] 手动启动应用 `npm run dev`，进入设置页 → Prompt 模板标签页，确认：
  - 10 个模板卡片正确显示
  - 点击模板后变量面板显示中文说明
  - system/user Tab 切换正常
  - 编辑内容后保存成功
  - 重置为默认值正常
- [ ] 触发编译流程，确认 prompt 通过模板系统生成
- [ ] 触发问答流程，确认 prompt 通过模板系统生成
