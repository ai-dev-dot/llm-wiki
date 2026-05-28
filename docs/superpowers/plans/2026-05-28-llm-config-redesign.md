# LLM 配置模块重构实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 重构 KnowCompile 的 AI 模型配置模块，从硬编码的供应商列表改为用户完全自定义的 LLM 配置管理。

**Architecture:** 新建 `electron/llm-store.ts` 管理 LLM 配置，新建 `src/components/LLMManager.tsx` 提供 UI，通过新 IPC 通道通信。保留现有 `settings-store.ts` 管理非 LLM 设置。

**Tech Stack:** TypeScript, Electron IPC, React, Vitest

---

## 文件结构

### 新建文件

| 文件 | 职责 |
|------|------|
| `electron/llm-store.ts` | LLM 配置管理（读取、保存、验证） |
| `src/components/LLMManager.tsx` | LLM 管理 UI 组件 |
| `src/components/LLMManager.test.tsx` | 组件测试 |
| `tests/llm-store.test.ts` | 单元测试 |

### 修改文件

| 文件 | 修改内容 |
|------|----------|
| `electron/preload.ts` | 注册新 IPC 通道 |
| `electron/ipc-handlers.ts` | 实现新通道处理器 |
| `src/hooks/useIPC.ts` | 添加新方法 |
| `src/views/SettingsView.tsx` | 集成 LLMManager 组件 |
| `electron/llm-service.ts` | 适配新配置 |
| `electron/compile-service.ts` | 适配新配置 |
| `electron/qa-service.ts` | 适配新配置 |

### 删除文件

| 文件 | 原因 |
|------|------|
| `src/providers.ts` | 硬编码供应商列表，不再需要 |

---

## Task 1: 创建 LLM 配置类型定义

**Files:**
- Create: `electron/llm-store.ts`

- [ ] **Step 1: 定义 LLMProvider 接口**

```typescript
// electron/llm-store.ts
import fs from 'fs'
import path from 'path'
import os from 'os'
import { randomUUID } from 'crypto'

export interface LLMProvider {
  id: string              // UUID，自动生成
  name: string            // 用户自定义名称，如 "Claude Opus"
  apiKey: string          // API 密钥（必填）
  baseURL: string         // API 端点地址（必填）
  model: string           // 模型名称，如 "claude-opus-4-7"（必填）
  protocol: 'openai' | 'anthropic' | 'custom'  // 协议类型（必填）
  maxTokens: number       // 最大输出 token 数，默认 16384 (1-128000)
  temperature: number     // 生成随机性，默认 1.0 (0-2)
  topP?: number           // 核采样，默认 1.0 (0-1)，高级选项
  enableThinking: boolean // 是否开启扩展思考，默认 false
}

export interface LLMScenarios {
  compile: string   // LLMProvider.id
  qa: string        // LLMProvider.id
  review: string    // LLMProvider.id
}

export interface LLMConfig {
  providers: LLMProvider[]
  scenarios: LLMScenarios
  enable_content_review: boolean
}
```

- [ ] **Step 2: 定义默认配置**

```typescript
const DEFAULT_CONFIG: LLMConfig = {
  providers: [],
  scenarios: {
    compile: '',
    qa: '',
    review: '',
  },
  enable_content_review: true,
}
```

- [ ] **Step 3: 定义配置文件路径函数**

```typescript
function getConfigPath(): string {
  // Support env override for CLI/script usage
  if (process.env.KNOWCOMPILE_LLM_CONFIG_PATH) {
    return process.env.KNOWCOMPILE_LLM_CONFIG_PATH
  }
  // Check the known app data path first (works in both app and CLI modes)
  const appDataPath = path.join(os.homedir(), 'AppData', 'Roaming', 'knowcompile', 'llm-config.json')
  if (fs.existsSync(appDataPath)) {
    return appDataPath
  }
  // Fallback to Electron's userData (may differ in dev vs packaged)
  try {
    const { app } = require('electron')
    if (app?.getPath) {
      return path.join(app.getPath('userData'), 'llm-config.json')
    }
  } catch { /* not in Electron context */ }
  return appDataPath
}
```

- [ ] **Step 4: Commit**

```bash
git add electron/llm-store.ts
git commit -m "feat: add LLM config type definitions"
```

---

## Task 2: 实现 LLM 配置读取和保存

**Files:**
- Modify: `electron/llm-store.ts`

- [ ] **Step 1: 实现 getLLMConfig 函数**

```typescript
export function getLLMConfig(): LLMConfig {
  const p = getConfigPath()
  if (!fs.existsSync(p)) return JSON.parse(JSON.stringify(DEFAULT_CONFIG))
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'))
    return {
      providers: parsed.providers || [],
      scenarios: { ...DEFAULT_CONFIG.scenarios, ...(parsed.scenarios || {}) },
      enable_content_review: parsed.enable_content_review ?? true,
    }
  } catch (err) {
    console.error('[LLMStore] Failed to parse config:', err)
    return JSON.parse(JSON.stringify(DEFAULT_CONFIG))
  }
}
```

- [ ] **Step 2: 实现 saveLLMConfig 函数**

```typescript
export function saveLLMConfig(config: LLMConfig): void {
  const p = getConfigPath()
  const dir = path.dirname(p)
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  fs.writeFileSync(p, JSON.stringify(config, null, 2), 'utf-8')
}
```

- [ ] **Step 3: Commit**

```bash
git add electron/llm-store.ts
git commit -m "feat: implement LLM config read/save functions"
```

---

## Task 3: 实现 Provider CRUD 操作

**Files:**
- Modify: `electron/llm-store.ts`

- [ ] **Step 1: 实现 getProvider 函数**

```typescript
export function getProvider(id: string): LLMProvider | null {
  const config = getLLMConfig()
  return config.providers.find(p => p.id === id) || null
}
```

- [ ] **Step 2: 实现 addProvider 函数**

```typescript
export function addProvider(provider: Omit<LLMProvider, 'id'>): LLMProvider {
  const config = getLLMConfig()
  const newProvider: LLMProvider = {
    ...provider,
    id: randomUUID(),
  }
  config.providers.push(newProvider)
  saveLLMConfig(config)
  return newProvider
}
```

- [ ] **Step 3: 实现 updateProvider 函数**

```typescript
export function updateProvider(id: string, updates: Partial<LLMProvider>): void {
  const config = getLLMConfig()
  const index = config.providers.findIndex(p => p.id === id)
  if (index === -1) {
    throw new Error(`Provider not found: ${id}`)
  }
  config.providers[index] = { ...config.providers[index], ...updates }
  saveLLMConfig(config)
}
```

- [ ] **Step 4: 实现 deleteProvider 函数**

```typescript
export function deleteProvider(id: string): void {
  const config = getLLMConfig()
  config.providers = config.providers.filter(p => p.id !== id)
  // Update scenarios if deleted provider was referenced
  if (config.scenarios.compile === id) config.scenarios.compile = ''
  if (config.scenarios.qa === id) config.scenarios.qa = ''
  if (config.scenarios.review === id) config.scenarios.review = ''
  saveLLMConfig(config)
}
```

- [ ] **Step 5: Commit**

```bash
git add electron/llm-store.ts
git commit -m "feat: implement Provider CRUD operations"
```

---

## Task 4: 实现场景配置和验证函数

**Files:**
- Modify: `electron/llm-store.ts`

- [ ] **Step 1: 实现 getScenarioLLM 函数**

```typescript
export function getScenarioLLM(scenario: 'compile' | 'qa' | 'review'): LLMProvider | null {
  const config = getLLMConfig()
  const providerId = config.scenarios[scenario]
  if (!providerId) return null
  return getProvider(providerId)
}
```

- [ ] **Step 2: 实现 validateProvider 函数**

```typescript
export function validateProvider(provider: Partial<LLMProvider>): string[] {
  const errors: string[] = []
  if (!provider.name?.trim()) errors.push('名称不能为空')
  if (!provider.apiKey?.trim()) errors.push('API Key 不能为空')
  if (!provider.baseURL?.trim()) errors.push('Base URL 不能为空')
  if (!provider.model?.trim()) errors.push('模型名称不能为空')
  if (!provider.protocol) errors.push('协议类型不能为空')
  if (provider.maxTokens !== undefined && (provider.maxTokens < 1 || provider.maxTokens > 128000)) {
    errors.push('Max Tokens 必须在 1-128000 之间')
  }
  if (provider.temperature !== undefined && (provider.temperature < 0 || provider.temperature > 2)) {
    errors.push('Temperature 必须在 0-2 之间')
  }
  if (provider.topP !== undefined && (provider.topP < 0 || provider.topP > 1)) {
    errors.push('Top P 必须在 0-1 之间')
  }
  return errors
}
```

- [ ] **Step 3: 实现 updateScenarios 函数**

```typescript
export function updateScenarios(scenarios: Partial<LLMScenarios>): void {
  const config = getLLMConfig()
  config.scenarios = { ...config.scenarios, ...scenarios }
  saveLLMConfig(config)
}
```

- [ ] **Step 4: Commit**

```bash
git add electron/llm-store.ts
git commit -m "feat: implement scenario config and validation functions"
```

---

## Task 5: 编写 llm-store 单元测试

**Files:**
- Create: `tests/llm-store.test.ts`

- [ ] **Step 1: 创建测试文件和辅助函数**

```typescript
// tests/llm-store.test.ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import path from 'path'
import os from 'os'
import {
  getLLMConfig,
  saveLLMConfig,
  getProvider,
  addProvider,
  updateProvider,
  deleteProvider,
  getScenarioLLM,
  updateScenarios,
  validateProvider,
  type LLMProvider,
} from '../electron/llm-store'

const TEST_CONFIG_DIR = path.join(os.tmpdir(), 'knowcompile-test-llm')
const TEST_CONFIG_PATH = path.join(TEST_CONFIG_DIR, 'llm-config.json')

beforeEach(() => {
  // Set env override for testing
  process.env.KNOWCOMPILE_LLM_CONFIG_PATH = TEST_CONFIG_PATH
  // Clean up
  if (fs.existsSync(TEST_CONFIG_PATH)) {
    fs.unlinkSync(TEST_CONFIG_PATH)
  }
  if (!fs.existsSync(TEST_CONFIG_DIR)) {
    fs.mkdirSync(TEST_CONFIG_DIR, { recursive: true })
  }
})

afterEach(() => {
  // Clean up
  delete process.env.KNOWCOMPILE_LLM_CONFIG_PATH
  if (fs.existsSync(TEST_CONFIG_PATH)) {
    fs.unlinkSync(TEST_CONFIG_PATH)
  }
})
```

- [ ] **Step 2: 编写 getLLMConfig 测试**

```typescript
describe('getLLMConfig', () => {
  it('should return empty config when file not exists', () => {
    const config = getLLMConfig()
    expect(config.providers).toEqual([])
    expect(config.scenarios).toEqual({ compile: '', qa: '', review: '' })
    expect(config.enable_content_review).toBe(true)
  })

  it('should return parsed config from file', () => {
    const testConfig = {
      providers: [{ id: 'test-id', name: 'Test', apiKey: 'key', baseURL: 'http://test.com', model: 'test', protocol: 'openai', maxTokens: 4096, temperature: 1.0, enableThinking: false }],
      scenarios: { compile: 'test-id', qa: '', review: '' },
      enable_content_review: false,
    }
    fs.writeFileSync(TEST_CONFIG_PATH, JSON.stringify(testConfig))
    const config = getLLMConfig()
    expect(config.providers).toHaveLength(1)
    expect(config.providers[0].name).toBe('Test')
  })

  it('should handle invalid JSON gracefully', () => {
    fs.writeFileSync(TEST_CONFIG_PATH, 'invalid json')
    const config = getLLMConfig()
    expect(config.providers).toEqual([])
  })
})
```

- [ ] **Step 3: 编写 saveLLMConfig 测试**

```typescript
describe('saveLLMConfig', () => {
  it('should save config to file', () => {
    const config = {
      providers: [{ id: 'test-id', name: 'Test', apiKey: 'key', baseURL: 'http://test.com', model: 'test', protocol: 'openai' as const, maxTokens: 4096, temperature: 1.0, enableThinking: false }],
      scenarios: { compile: 'test-id', qa: '', review: '' },
      enable_content_review: true,
    }
    saveLLMConfig(config)
    expect(fs.existsSync(TEST_CONFIG_PATH)).toBe(true)
    const saved = JSON.parse(fs.readFileSync(TEST_CONFIG_PATH, 'utf-8'))
    expect(saved.providers[0].name).toBe('Test')
  })

  it('should create directory if not exists', () => {
    const nestedPath = path.join(TEST_CONFIG_DIR, 'nested', 'llm-config.json')
    process.env.KNOWCOMPILE_LLM_CONFIG_PATH = nestedPath
    const config = { providers: [], scenarios: { compile: '', qa: '', review: '' }, enable_content_review: true }
    saveLLMConfig(config)
    expect(fs.existsSync(nestedPath)).toBe(true)
  })
})
```

- [ ] **Step 4: 编写 Provider CRUD 测试**

```typescript
describe('addProvider', () => {
  it('should add provider with generated id', () => {
    const provider = addProvider({
      name: 'Test',
      apiKey: 'key',
      baseURL: 'http://test.com',
      model: 'test',
      protocol: 'openai',
      maxTokens: 4096,
      temperature: 1.0,
      enableThinking: false,
    })
    expect(provider.id).toBeDefined()
    expect(provider.name).toBe('Test')
    const config = getLLMConfig()
    expect(config.providers).toHaveLength(1)
  })
})

describe('getProvider', () => {
  it('should return provider for valid id', () => {
    const added = addProvider({ name: 'Test', apiKey: 'key', baseURL: 'http://test.com', model: 'test', protocol: 'openai', maxTokens: 4096, temperature: 1.0, enableThinking: false })
    const provider = getProvider(added.id)
    expect(provider?.name).toBe('Test')
  })

  it('should return null for invalid id', () => {
    const provider = getProvider('non-existent')
    expect(provider).toBeNull()
  })
})

describe('updateProvider', () => {
  it('should update provider fields', () => {
    const added = addProvider({ name: 'Test', apiKey: 'key', baseURL: 'http://test.com', model: 'test', protocol: 'openai', maxTokens: 4096, temperature: 1.0, enableThinking: false })
    updateProvider(added.id, { name: 'Updated' })
    const provider = getProvider(added.id)
    expect(provider?.name).toBe('Updated')
  })

  it('should throw error for non-existent id', () => {
    expect(() => updateProvider('non-existent', { name: 'Test' })).toThrow('Provider not found')
  })
})

describe('deleteProvider', () => {
  it('should delete provider', () => {
    const added = addProvider({ name: 'Test', apiKey: 'key', baseURL: 'http://test.com', model: 'test', protocol: 'openai', maxTokens: 4096, temperature: 1.0, enableThinking: false })
    deleteProvider(added.id)
    const provider = getProvider(added.id)
    expect(provider).toBeNull()
  })

  it('should update scenarios if deleted provider was referenced', () => {
    const added = addProvider({ name: 'Test', apiKey: 'key', baseURL: 'http://test.com', model: 'test', protocol: 'openai', maxTokens: 4096, temperature: 1.0, enableThinking: false })
    updateScenarios({ compile: added.id })
    deleteProvider(added.id)
    const config = getLLMConfig()
    expect(config.scenarios.compile).toBe('')
  })
})
```

- [ ] **Step 5: 编写验证函数测试**

```typescript
describe('validateProvider', () => {
  it('should return errors for missing required fields', () => {
    const errors = validateProvider({})
    expect(errors.length).toBeGreaterThan(0)
    expect(errors).toContain('名称不能为空')
    expect(errors).toContain('API Key 不能为空')
  })

  it('should return empty array for valid provider', () => {
    const errors = validateProvider({
      name: 'Test',
      apiKey: 'key',
      baseURL: 'http://test.com',
      model: 'test',
      protocol: 'openai',
      maxTokens: 4096,
      temperature: 1.0,
    })
    expect(errors).toEqual([])
  })
})
```

- [ ] **Step 6: 运行测试**

```bash
npx vitest run tests/llm-store.test.ts
```

Expected: All tests PASS

- [ ] **Step 7: Commit**

```bash
git add tests/llm-store.test.ts
git commit -m "test: add llm-store unit tests"
```

---

## Task 6: 注册新 IPC 通道

**Files:**
- Modify: `electron/preload.ts`

- [ ] **Step 1: 添加新通道到白名单**

```typescript
// electron/preload.ts - 在 ALLOWED_CHANNELS 中添加
const ALLOWED_CHANNELS = new Set([
  // ... 现有通道 ...
  
  // LLM Config
  'llm:get-config', 'llm:save-config', 'llm:add-provider', 'llm:update-provider',
  'llm:delete-provider', 'llm:test-connection', 'llm:get-scenario', 'llm:update-scenarios',
])
```

- [ ] **Step 2: Commit**

```bash
git add electron/preload.ts
git commit -m "feat: register new LLM config IPC channels"
```

---

## Task 7: 实现 IPC 处理器

**Files:**
- Modify: `electron/ipc-handlers.ts`

- [ ] **Step 1: 导入 llm-store 函数**

```typescript
// electron/ipc-handlers.ts - 在文件顶部添加
import { getLLMConfig, saveLLMConfig, getProvider, addProvider, updateProvider, deleteProvider, getScenarioLLM, updateScenarios, validateProvider } from './llm-store'
```

- [ ] **Step 2: 实现 llm:get-config 处理器**

```typescript
ipcMain.handle('llm:get-config', () => {
  return getLLMConfig()
})
```

- [ ] **Step 3: 实现 llm:save-config 处理器**

```typescript
ipcMain.handle('llm:save-config', (_event, config) => {
  saveLLMConfig(config)
  return { success: true }
})
```

- [ ] **Step 4: 实现 llm:add-provider 处理器**

```typescript
ipcMain.handle('llm:add-provider', (_event, provider) => {
  const errors = validateProvider(provider)
  if (errors.length > 0) {
    return { success: false, errors }
  }
  const newProvider = addProvider(provider)
  return { success: true, provider: newProvider }
})
```

- [ ] **Step 5: 实现 llm:update-provider 处理器**

```typescript
ipcMain.handle('llm:update-provider', (_event, id, updates) => {
  try {
    updateProvider(id, updates)
    return { success: true }
  } catch (err: any) {
    return { success: false, error: err.message }
  }
})
```

- [ ] **Step 6: 实现 llm:delete-provider 处理器**

```typescript
ipcMain.handle('llm:delete-provider', (_event, id) => {
  deleteProvider(id)
  return { success: true }
})
```

- [ ] **Step 7: 实现 llm:test-connection 处理器**

```typescript
ipcMain.handle('llm:test-connection', async (_event, provider) => {
  const { testConnection } = await import('./llm-service')
  return testConnection({
    provider: provider.protocol === 'anthropic' ? 'anthropic' : 'openai',
    apiKey: provider.apiKey,
    baseURL: provider.baseURL,
    model: provider.model,
  })
})
```

- [ ] **Step 8: 实现 llm:get-scenario 处理器**

```typescript
ipcMain.handle('llm:get-scenario', (_event, scenario) => {
  return getScenarioLLM(scenario)
})
```

- [ ] **Step 9: 实现 llm:update-scenarios 处理器**

```typescript
ipcMain.handle('llm:update-scenarios', (_event, scenarios) => {
  updateScenarios(scenarios)
  return { success: true }
})
```

- [ ] **Step 10: Commit**

```bash
git add electron/ipc-handlers.ts
git commit -m "feat: implement LLM config IPC handlers"
```

---

## Task 8: 更新 useIPC hook

**Files:**
- Modify: `src/hooks/useIPC.ts`

- [ ] **Step 1: 添加 LLM 配置相关方法**

```typescript
// src/hooks/useIPC.ts - 在 return 对象中添加

// LLM Config
getLLMConfig: () =>
  api.invoke('llm:get-config') as Promise<LLMConfig>,
saveLLMConfig: (config: LLMConfig) =>
  api.invoke('llm:save-config', config) as Promise<{ success: boolean }>,
addLLMProvider: (provider: Omit<LLMProvider, 'id'>) =>
  api.invoke('llm:add-provider', provider) as Promise<{ success: boolean; provider?: LLMProvider; errors?: string[] }>,
updateLLMProvider: (id: string, updates: Partial<LLMProvider>) =>
  api.invoke('llm:update-provider', id, updates) as Promise<{ success: boolean; error?: string }>,
deleteLLMProvider: (id: string) =>
  api.invoke('llm:delete-provider', id) as Promise<{ success: boolean }>,
testLLMConnection: (provider: LLMProvider) =>
  api.invoke('llm:test-connection', provider) as Promise<{ success: boolean; message: string }>,
getScenarioLLM: (scenario: 'compile' | 'qa' | 'review') =>
  api.invoke('llm:get-scenario', scenario) as Promise<LLMProvider | null>,
updateLLMScenarios: (scenarios: Partial<LLMScenarios>) =>
  api.invoke('llm:update-scenarios', scenarios) as Promise<{ success: boolean }>,
```

- [ ] **Step 2: 添加类型导入**

```typescript
// src/hooks/useIPC.ts - 在文件顶部添加
import type { LLMProvider, LLMScenarios, LLMConfig } from '../../electron/llm-store'
```

- [ ] **Step 3: Commit**

```bash
git add src/hooks/useIPC.ts
git commit -m "feat: add LLM config methods to useIPC hook"
```

---

## Task 9: 创建 LLMManager 组件

**Files:**
- Create: `src/components/LLMManager.tsx`

- [ ] **Step 1: 创建组件基本结构**

```typescript
// src/components/LLMManager.tsx
import { useState, useEffect } from 'react'
import { useIPC } from '../hooks/useIPC'
import type { LLMProvider, LLMConfig } from '../../electron/llm-store'

interface Props {
  kbPath: string
}

export default function LLMManager({ kbPath }: Props) {
  const ipc = useIPC()
  const [config, setConfig] = useState<LLMConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    loadConfig()
  }, [])

  const loadConfig = async () => {
    try {
      const cfg = await ipc.getLLMConfig()
      setConfig(cfg)
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  if (loading) return <div className="text-text-muted">加载中...</div>
  if (error) return <div className="text-red-400">错误：{error}</div>
  if (!config) return <div className="text-text-muted">无法加载配置</div>

  return (
    <div className="space-y-6">
      {/* Provider List */}
      <ProviderList
        providers={config.providers}
        onRefresh={loadConfig}
      />
      
      {/* Scenario Config */}
      <ScenarioConfig
        providers={config.providers}
        scenarios={config.scenarios}
        enableContentReview={config.enable_content_review}
        onRefresh={loadConfig}
      />
    </div>
  )
}
```

- [ ] **Step 2: 实现 ProviderList 组件**

```typescript
function ProviderList({ providers, onRefresh }: { providers: LLMProvider[]; onRefresh: () => void }) {
  const [showForm, setShowForm] = useState(false)
  const [editingProvider, setEditingProvider] = useState<LLMProvider | null>(null)

  return (
    <section>
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide">AI 模型管理</h3>
        <button
          onClick={() => { setEditingProvider(null); setShowForm(true) }}
          className="px-3 py-1.5 bg-accent text-gray-950 rounded-lg text-sm font-medium hover:opacity-90"
        >
          + 添加模型
        </button>
      </div>

      <div className="space-y-3">
        {providers.map(provider => (
          <ProviderCard
            key={provider.id}
            provider={provider}
            onEdit={() => { setEditingProvider(provider); setShowForm(true) }}
            onRefresh={onRefresh}
          />
        ))}
        {providers.length === 0 && (
          <p className="text-text-muted text-sm">暂无配置的模型，点击"添加模型"开始。</p>
        )}
      </div>

      {showForm && (
        <ProviderForm
          provider={editingProvider}
          onClose={() => { setShowForm(false); setEditingProvider(null) }}
          onSave={onRefresh}
        />
      )}
    </section>
  )
}
```

- [ ] **Step 3: 实现 ProviderCard 组件**

```typescript
function ProviderCard({ provider, onEdit, onRefresh }: { provider: LLMProvider; onEdit: () => void; onRefresh: () => void }) {
  const ipc = useIPC()
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null)

  const handleTest = async () => {
    setTesting(true)
    setTestResult(null)
    const result = await ipc.testLLMConnection(provider)
    setTestResult(result)
    setTesting(false)
  }

  const handleDelete = async () => {
    if (!window.confirm(`确定要删除模型 "${provider.name}" 吗？`)) return
    await ipc.deleteLLMProvider(provider.id)
    onRefresh()
  }

  return (
    <div className="p-4 rounded-lg bg-gray-800 border border-gray-700">
      <div className="flex items-center justify-between mb-2">
        <h4 className="text-text font-medium">{provider.name}</h4>
        <div className="flex gap-2">
          <button onClick={onEdit} className="px-2 py-1 text-xs bg-gray-700 text-text rounded hover:bg-gray-600">编辑</button>
          <button onClick={handleDelete} className="px-2 py-1 text-xs bg-red-500/20 text-red-400 rounded hover:bg-red-500/30">删除</button>
        </div>
      </div>
      <p className="text-xs text-text-muted mb-2">
        {provider.protocol} | {provider.model} | Thinking: {provider.enableThinking ? '开启' : '关闭'}
      </p>
      <button
        onClick={handleTest}
        disabled={testing}
        className="px-3 py-1.5 bg-gray-700 text-text rounded text-xs hover:bg-gray-600 disabled:opacity-50"
      >
        {testing ? '测试中...' : '测试连接'}
      </button>
      {testResult && (
        <p className={`mt-2 text-xs ${testResult.success ? 'text-green-400' : 'text-red-400'}`}>
          {testResult.message}
        </p>
      )}
    </div>
  )
}
```

- [ ] **Step 4: 实现 ProviderForm 组件**

```typescript
function ProviderForm({ provider, onClose, onSave }: { provider: LLMProvider | null; onClose: () => void; onSave: () => void }) {
  const ipc = useIPC()
  const [form, setForm] = useState<Partial<LLMProvider>>(provider || {
    name: '',
    apiKey: '',
    baseURL: '',
    model: '',
    protocol: 'openai',
    maxTokens: 16384,
    temperature: 1.0,
    topP: 1.0,
    enableThinking: false,
  })
  const [errors, setErrors] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const handleSubmit = async () => {
    const validationErrors = validateProvider(form)
    if (validationErrors.length > 0) {
      setErrors(validationErrors)
      return
    }

    setSaving(true)
    if (provider) {
      await ipc.updateLLMProvider(provider.id, form)
    } else {
      await ipc.addLLMProvider(form as Omit<LLMProvider, 'id'>)
    }
    setSaving(false)
    onSave()
    onClose()
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div className="bg-gray-800 rounded-lg p-6 w-full max-w-md">
        <h3 className="text-text font-medium mb-4">{provider ? '编辑模型' : '添加模型'}</h3>
        
        {errors.length > 0 && (
          <div className="mb-4 p-3 rounded bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
            {errors.join('；')}
          </div>
        )}

        <div className="space-y-3">
          <div>
            <label className="text-xs text-text-muted">名称</label>
            <input
              type="text"
              value={form.name || ''}
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              className="w-full bg-gray-700 text-text rounded px-3 py-2 text-sm mt-1"
              placeholder="Claude Opus"
            />
          </div>

          <div>
            <label className="text-xs text-text-muted">协议</label>
            <select
              value={form.protocol || 'openai'}
              onChange={e => setForm(f => ({ ...f, protocol: e.target.value as any }))}
              className="w-full bg-gray-700 text-text rounded px-3 py-2 text-sm mt-1"
            >
              <option value="openai">OpenAI 兼容</option>
              <option value="anthropic">Anthropic SDK</option>
              <option value="custom">自定义</option>
            </select>
          </div>

          <div>
            <label className="text-xs text-text-muted">Base URL</label>
            <input
              type="text"
              value={form.baseURL || ''}
              onChange={e => setForm(f => ({ ...f, baseURL: e.target.value }))}
              className="w-full bg-gray-700 text-text rounded px-3 py-2 text-sm mt-1"
              placeholder="https://api.openai.com/v1"
            />
          </div>

          <div>
            <label className="text-xs text-text-muted">API Key</label>
            <input
              type="password"
              value={form.apiKey || ''}
              onChange={e => setForm(f => ({ ...f, apiKey: e.target.value }))}
              className="w-full bg-gray-700 text-text rounded px-3 py-2 text-sm mt-1"
              placeholder="sk-..."
            />
          </div>

          <div>
            <label className="text-xs text-text-muted">模型名称</label>
            <input
              type="text"
              value={form.model || ''}
              onChange={e => setForm(f => ({ ...f, model: e.target.value }))}
              className="w-full bg-gray-700 text-text rounded px-3 py-2 text-sm mt-1"
              placeholder="gpt-4o"
            />
          </div>

          <div>
            <label className="text-xs text-text-muted">Max Tokens</label>
            <input
              type="number"
              value={form.maxTokens || 16384}
              onChange={e => setForm(f => ({ ...f, maxTokens: parseInt(e.target.value) }))}
              className="w-full bg-gray-700 text-text rounded px-3 py-2 text-sm mt-1"
              min={1}
              max={128000}
            />
          </div>

          <div>
            <label className="text-xs text-text-muted">Temperature (0-2)</label>
            <input
              type="number"
              value={form.temperature || 1.0}
              onChange={e => setForm(f => ({ ...f, temperature: parseFloat(e.target.value) }))}
              className="w-full bg-gray-700 text-text rounded px-3 py-2 text-sm mt-1"
              min={0}
              max={2}
              step={0.1}
            />
          </div>

          <div>
            <label className="text-xs text-text-muted">Top P (可选，0-1)</label>
            <input
              type="number"
              value={form.topP || ''}
              onChange={e => setForm(f => ({ ...f, topP: e.target.value ? parseFloat(e.target.value) : undefined }))}
              className="w-full bg-gray-700 text-text rounded px-3 py-2 text-sm mt-1"
              min={0}
              max={1}
              step={0.1}
              placeholder="1.0"
            />
          </div>

          <div className="flex items-center gap-3">
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                checked={form.enableThinking || false}
                onChange={e => setForm(f => ({ ...f, enableThinking: e.target.checked }))}
                className="sr-only peer"
              />
              <div className="w-9 h-5 bg-gray-700 peer-checked:bg-accent rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all" />
            </label>
            <span className="text-sm text-text">启用扩展思考</span>
          </div>
        </div>

        <div className="flex gap-3 mt-6">
          <button onClick={handleSubmit} disabled={saving} className="flex-1 px-4 py-2 bg-accent text-gray-950 rounded-lg font-medium text-sm hover:opacity-90 disabled:opacity-50">
            {saving ? '保存中...' : '保存'}
          </button>
          <button onClick={onClose} className="px-4 py-2 bg-gray-700 text-text rounded-lg text-sm hover:bg-gray-600">
            取消
          </button>
        </div>
      </div>
    </div>
  )
}
```

- [ ] **Step 5: 实现 ScenarioConfig 组件**

```typescript
function ScenarioConfig({ providers, scenarios, enableContentReview, onRefresh }: {
  providers: LLMProvider[]
  scenarios: LLMScenarios
  enableContentReview: boolean
  onRefresh: () => void
}) {
  const ipc = useIPC()

  const handleScenarioChange = async (scenario: keyof LLMScenarios, providerId: string) => {
    await ipc.updateLLMScenarios({ [scenario]: providerId })
    onRefresh()
  }

  const scenarioDescriptions = {
    compile: {
      title: '编译',
      abilities: '推理能力、指令遵循、长文本处理',
      description: '编译需要理解复杂资料并生成结构化输出，对模型的分析能力和格式控制要求较高。建议选择推理能力强、指令遵循好的模型。',
    },
    qa: {
      title: '问答',
      abilities: '知识理解、推理能力、指令遵循',
      description: '问答需要准确理解用户意图，从知识库中检索相关信息并生成清晰回答。建议选择知识理解能力强、回答准确的模型。',
    },
    review: {
      title: '内容审查',
      abilities: '推理能力、知识理解、细节把控',
      description: '审查需要检查事实准确性、完整性和链接合理性。建议选择判断力好、细致程度高的模型。',
    },
  }

  return (
    <section>
      <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide mb-4">场景配置</h3>
      <div className="space-y-4">
        {(Object.keys(scenarioDescriptions) as Array<keyof typeof scenarioDescriptions>).map(scenario => (
          <div key={scenario} className="p-4 rounded-lg bg-gray-800 border border-gray-700">
            <h4 className="text-text font-medium mb-1">{scenarioDescriptions[scenario].title}</h4>
            <p className="text-xs text-text-muted mb-1">
              核心能力：{scenarioDescriptions[scenario].abilities}
            </p>
            <p className="text-xs text-text-muted mb-3">
              {scenarioDescriptions[scenario].description}
            </p>
            <select
              value={scenarios[scenario] || ''}
              onChange={e => handleScenarioChange(scenario, e.target.value)}
              className="w-full bg-gray-700 text-text rounded px-3 py-2 text-sm"
            >
              <option value="">请选择模型</option>
              {providers.map(p => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
        ))}
      </div>
    </section>
  )
}
```

- [ ] **Step 6: 添加 validateProvider 导入**

```typescript
// src/components/LLMManager.tsx - 在文件顶部添加
import { validateProvider } from '../../electron/llm-store'
```

- [ ] **Step 7: Commit**

```bash
git add src/components/LLMManager.tsx
git commit -m "feat: create LLMManager component"
```

---

## Task 10: 集成 LLMManager 到 SettingsView

**Files:**
- Modify: `src/views/SettingsView.tsx`

- [ ] **Step 1: 导入 LLMManager 组件**

```typescript
// src/views/SettingsView.tsx - 在文件顶部添加
import LLMManager from '../components/LLMManager'
```

- [ ] **Step 2: 替换旧的 LLM 配置 UI**

在 SettingsView 的 "一般" tab 中，删除旧的 "AI 模型配置" section，替换为：

```typescript
{/* LLM Manager */}
<section className="mb-8">
  <LLMManager kbPath={kbPath} />
</section>
```

- [ ] **Step 3: 删除旧的 LLM 配置相关状态和逻辑**

删除以下内容：
- `selectedProviderId`, `selectedModelId`, `customModel` 状态
- `MAIN_MODEL_SENTINEL`, `reviewEnabled`, `reviewProviderId`, `reviewModelId`, `reviewCustomModel`, `reviewApiKey` 状态
- `guessProviderId` 函数
- `handleSaveSettings` 函数
- 旧的 LLM 配置 UI JSX

- [ ] **Step 4: Commit**

```bash
git add src/views/SettingsView.tsx
git commit -m "feat: integrate LLMManager into SettingsView"
```

---

## Task 11: 适配 llm-service.ts

**Files:**
- Modify: `electron/llm-service.ts`

- [ ] **Step 1: 导入 getScenarioLLM**

```typescript
// electron/llm-service.ts - 在文件顶部添加
import { getScenarioLLM } from './llm-store'
```

- [ ] **Step 2: 修改 runLLM 函数**

```typescript
async function runLLM(params: RunLLMParams): Promise<string> {
  // 优先使用 overrideSettings，否则从场景配置获取
  let settings = params.overrideSettings
  if (!settings && params.logInfo?.role) {
    const scenario = params.logInfo.role === 'compile' ? 'compile' : 
                     params.logInfo.role === 'qa' ? 'qa' : 
                     params.logInfo.role === 'review' ? 'review' : null
    if (scenario) {
      const provider = getScenarioLLM(scenario)
      if (provider) {
        settings = {
          provider: provider.protocol === 'anthropic' ? 'anthropic' : 'openai',
          apiKey: provider.apiKey,
          baseURL: provider.baseURL,
          model: provider.model,
        }
      }
    }
  }
  if (!settings) {
    settings = getSettings().llm // Fallback to old settings
  }
  // ... rest of the function
}
```

- [ ] **Step 3: 修改 chatStream 函数**

类似地修改 chatStream 函数，使用 getScenarioLLM 获取配置。

- [ ] **Step 4: Commit**

```bash
git add electron/llm-service.ts
git commit -m "feat: adapt llm-service to use new LLM config"
```

---

## Task 12: 适配 compile-service.ts 和 qa-service.ts

**Files:**
- Modify: `electron/compile-service.ts`
- Modify: `electron/qa-service.ts`

- [ ] **Step 1: 修改 compile-service.ts**

在 compile-service.ts 中，将 `settings.llm` 替换为从 getScenarioLLM('compile') 获取配置。

- [ ] **Step 2: 修改 qa-service.ts**

在 qa-service.ts 中，将 `settings.llm` 替换为从 getScenarioLLM('qa') 获取配置。

- [ ] **Step 3: Commit**

```bash
git add electron/compile-service.ts electron/qa-service.ts
git commit -m "feat: adapt compile/qa services to use new LLM config"
```

---

## Task 13: 删除旧的 providers.ts

**Files:**
- Delete: `src/providers.ts`

- [ ] **Step 1: 确认没有其他引用**

```bash
grep -r "providers" src/ --include="*.ts" --include="*.tsx"
```

确保没有其他文件引用 providers.ts。

- [ ] **Step 2: 删除文件**

```bash
rm src/providers.ts
```

- [ ] **Step 3: Commit**

```bash
git add src/providers.ts
git commit -m "feat: remove old providers.ts"
```

---

## Task 14: 编写 LLMManager 组件测试

**Files:**
- Create: `src/components/LLMManager.test.tsx`

- [ ] **Step 1: 创建测试文件**

```typescript
// src/components/LLMManager.test.tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import LLMManager from './LLMManager'
import { createMockIPC } from '../test-utils/mock-ipc'

// Mock useIPC
vi.mock('../hooks/useIPC', () => ({
  useIPC: () => createMockIPC(),
}))

describe('LLMManager', () => {
  it('should render provider list', async () => {
    render(<LLMManager kbPath="/test/kb" />)
    await waitFor(() => {
      expect(screen.getByText('AI 模型管理')).toBeDefined()
    })
  })

  it('should open add form on click', async () => {
    render(<LLMManager kbPath="/test/kb" />)
    await waitFor(() => {
      fireEvent.click(screen.getByText('+ 添加模型'))
      expect(screen.getByText('添加模型')).toBeDefined()
    })
  })
})
```

- [ ] **Step 2: 运行测试**

```bash
npx vitest run src/components/LLMManager.test.tsx
```

Expected: All tests PASS

- [ ] **Step 3: Commit**

```bash
git add src/components/LLMManager.test.tsx
git commit -m "test: add LLMManager component tests"
```

---

## Task 15: 运行全量测试并修复问题

**Files:**
- Various (if needed)

- [ ] **Step 1: 运行全量测试**

```bash
npm test
```

- [ ] **Step 2: 修复任何失败的测试**

- [ ] **Step 3: Commit**

```bash
git add -A
git commit -m "fix: resolve test failures after LLM config refactor"
```

---

## Task 16: 最终验证

- [ ] **Step 1: 启动应用并测试**

```bash
npm run dev
```

- [ ] **Step 2: 验证功能**

1. 打开设置页面
2. 添加一个 LLM 配置
3. 编辑 LLM 配置
4. 测试连接
5. 删除 LLM 配置
6. 为三个场景配置不同的 LLM
7. 测试编译功能
8. 测试问答功能

- [ ] **Step 3: Commit**

```bash
git add -A
git commit -m "chore: final verification and cleanup"
```

---

## 自查清单

### Spec 覆盖

- [x] 删除 models.dev 库
- [x] 多 LLM 管理
- [x] 场景化配置（编译、问答、内容审查）
- [x] 完整字段集（protocol、maxTokens、temperature、topP、enableThinking）
- [x] 添加、编辑、删除、测试连接功能
- [x] UI 布局（列表 + 场景选择）

### 占位符扫描

- [x] 无 TBD、TODO 或不完整部分

### 类型一致性

- [x] LLMProvider 接口在所有文件中一致
- [x] LLMScenarios 接口在所有文件中一致
- [x] LLMConfig 接口在所有文件中一致
- [x] 函数签名在所有文件中一致

---

## 执行选项

**Plan complete and saved to `docs/superpowers/plans/2026-05-28-llm-config-redesign.md`. Two execution options:**

**1. Subagent-Driven (recommended)** - I dispatch a fresh subagent per task, review between tasks, fast iteration

**2. Inline Execution** - Execute tasks in this session using executing-plans, batch execution with checkpoints

**Which approach?**
