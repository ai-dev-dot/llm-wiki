# LLM 配置模块重构设计

**日期**：2026-05-28
**状态**：已批准
**作者**：Claude Code

---

## 概述

重构 KnowCompile 的 AI 模型配置模块，从硬编码的供应商列表改为用户完全自定义的 LLM 配置管理。

### 核心变更

1. **删除 models.dev 库**：移除 `providers.ts` 中的硬编码供应商列表
2. **多 LLM 管理**：用户可以维护多个 LLM 配置
3. **场景化配置**：为编译、问答、内容审查三个场景分别配置 LLM
4. **完整字段集**：支持 protocol、maxTokens、temperature、topP、enableThinking 等参数

---

## 数据结构

### LLMProvider 接口

```typescript
interface LLMProvider {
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
```

### LLMScenarios 接口

```typescript
interface LLMScenarios {
  compile: string   // LLMProvider.id
  qa: string        // LLMProvider.id
  review: string    // LLMProvider.id
}
```

### 完整配置结构

```typescript
interface LLMConfig {
  providers: LLMProvider[]
  scenarios: LLMScenarios
  enable_content_review: boolean
}
```

### 字段说明

| 字段 | 必填 | 默认值 | 说明 |
|------|:---:|--------|------|
| id | 是 | 自动生成 | UUID，用于引用 |
| name | 是 | - | 用户自定义显示名称 |
| apiKey | 是 | - | API 密钥 |
| baseURL | 是 | - | API 端点地址 |
| model | 是 | - | 模型名称 |
| protocol | 是 | 'openai' | 协议类型 |
| maxTokens | 否 | 16384 | 最大输出 token 数 (1-128000) |
| temperature | 否 | 1.0 | 生成随机性 (0-2) |
| topP | 否 | 1.0 | 核采样 (0-1)，高级选项 |
| enableThinking | 否 | false | 是否开启扩展思考 |

---

## 后端架构

### 新建文件：`electron/llm-store.ts`

**职责**：专门管理 LLM 配置的读取、保存、验证

**核心函数**：

```typescript
// 获取完整 LLM 配置
export function getLLMConfig(): LLMConfig

// 保存完整 LLM 配置
export function saveLLMConfig(config: LLMConfig): void

// 获取指定场景的 LLM 配置（用于 compile-service、qa-service 等）
export function getScenarioLLM(scenario: 'compile' | 'qa' | 'review'): LLMProvider | null

// 获取单个 Provider
export function getProvider(id: string): LLMProvider | null

// 添加 Provider
export function addProvider(provider: Omit<LLMProvider, 'id'>): LLMProvider

// 更新 Provider
export function updateProvider(id: string, updates: Partial<LLMProvider>): void

// 删除 Provider
export function deleteProvider(id: string): void

// 验证 Provider 配置（检查必填字段）
export function validateProvider(provider: Partial<LLMProvider>): string[]
```

**数据存储**：
- 配置文件路径：`%APPDATA%/knowcompile/llm-config.json`
- 与 settings.json 分离，职责清晰

**错误处理**：
- 配置文件不存在：返回空配置
- JSON 解析失败：返回空配置并记录错误
- Provider ID 引用无效：返回 null

---

## 前端组件

### 新建文件：`src/components/LLMManager.tsx`

**职责**：管理 LLM 配置的 UI 组件

**组件结构**：

```
LLMManager
├── ProviderList          // LLM 列表
│   ├── ProviderCard      // 单个 LLM 卡片
│   │   ├── 基本信息显示
│   │   ├── 编辑按钮
│   │   ├── 删除按钮
│   │   └── 测试连接按钮
│   └── 添加按钮
├── ProviderForm          // 添加/编辑表单
│   ├── 名称输入
│   ├── 协议选择
│   ├── Base URL 输入
│   ├── API Key 输入
│   ├── 模型名称输入
│   ├── Max Tokens 输入
│   ├── Temperature 滑块
│   ├── Top P 输入（高级选项）
│   └── Thinking 开关
└── ScenarioConfig        // 场景配置
    ├── 编译场景选择器 + 能力说明
    ├── 问答场景选择器 + 能力说明
    └── 内容审查场景选择器 + 能力说明
```

**UI 布局**：

```
┌─────────────────────────────────────────────────────────────┐
│ AI 模型管理                                      [+ 添加模型] │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│ ┌─────────────────────────────────────────────────────────┐ │
│ │ Claude Opus 4.7                              [编辑] [删除] │ │
│ │ Anthropic | claude-opus-4-7 | Thinking: 关闭            │ │
│ │ [测试连接]                                               │ │
│ └─────────────────────────────────────────────────────────┘ │
│ ┌─────────────────────────────────────────────────────────┐ │
│ │ GPT-4o                                     [编辑] [删除] │ │
│ │ OpenAI | gpt-4o | Thinking: 关闭                        │ │
│ │ [测试连接]                                               │ │
│ └─────────────────────────────────────────────────────────┘ │
│                                                             │
├─────────────────────────────────────────────────────────────┤
│ 场景配置                                                     │
├─────────────────────────────────────────────────────────────┤
│                                                             │
│ 编译                                                         │
│ 核心能力：推理能力、指令遵循、长文本处理                         │
│ 编译需要理解复杂资料并生成结构化输出，对模型的分析能力和格式控制    │
│ 要求较高。建议选择推理能力强、指令遵循好的模型。                    │
│ [Claude Opus 4.7 ▼]                                         │
│                                                             │
│ 问答                                                         │
│ 核心能力：知识理解、推理能力、指令遵循                           │
│ 问答需要准确理解用户意图，从知识库中检索相关信息并生成清晰回答。    │
│ 建议选择知识理解能力强、回答准确的模型。                          │
│ [GPT-4o ▼]                                                  │
│                                                             │
│ 内容审查                                                     │
│ 核心能力：推理能力、知识理解、细节把控                           │
│ 审查需要检查事实准确性、完整性和链接合理性。                      │
│ 建议选择判断力好、细致程度高的模型。                              │
│ [Claude Opus 4.7 ▼]                                         │
│                                                             │
│ [保存配置]                                                   │
└─────────────────────────────────────────────────────────────┘
```

**场景能力说明**：

| 场景 | 核心能力 | 说明 |
|------|----------|------|
| 编译 | 推理能力、指令遵循、长文本处理 | 理解复杂资料并生成结构化输出 |
| 问答 | 知识理解、推理能力、指令遵循 | 准确理解意图，检索并生成清晰回答 |
| 内容审查 | 推理能力、知识理解、细节把控 | 检查事实准确性、完整性和链接合理性 |

**交互流程**：

1. **添加模型**：点击"添加模型" → 弹出表单 → 填写配置 → 测试连接 → 保存
2. **编辑模型**：点击"编辑" → 弹出表单（预填） → 修改 → 保存
3. **删除模型**：点击"删除" → 确认对话框 → 删除
4. **测试连接**：点击"测试连接" → 发送测试请求 → 显示结果
5. **场景配置**：选择下拉框 → 自动保存

**表单验证**：
- 名称：必填，1-50 字符
- API Key：必填
- Base URL：必填，必须是有效 URL
- 模型名称：必填
- Max Tokens：1-128000
- Temperature：0-2
- Top P：0-1

---

## IPC 通道

### 新增通道

| 通道 | 方向 | 说明 |
|------|------|------|
| `llm:get-config` | 渲染 → 主 | 获取完整 LLM 配置 |
| `llm:save-config` | 渲染 → 主 | 保存完整 LLM 配置 |
| `llm:add-provider` | 渲染 → 主 | 添加 Provider |
| `llm:update-provider` | 渲染 → 主 | 更新 Provider |
| `llm:delete-provider` | 渲染 → 主 | 删除 Provider |
| `llm:test-connection` | 渲染 → 主 | 测试连接 |
| `llm:get-scenario` | 渲染 → 主 | 获取指定场景的 LLM 配置 |

### 接口定义

```typescript
// 获取完整 LLM 配置
llm:get-config → LLMConfig

// 保存完整 LLM 配置
llm:save-config(config: LLMConfig) → { success: boolean }

// 添加 Provider
llm:add-provider(provider: Omit<LLMProvider, 'id'>) → LLMProvider

// 更新 Provider
llm:update-provider(id: string, updates: Partial<LLMProvider>) → { success: boolean }

// 删除 Provider
llm:delete-provider(id: string) → { success: boolean }

// 测试连接
llm:test-connection(provider: LLMProvider) → { success: boolean; message: string }

// 获取指定场景的 LLM 配置
llm:get-scenario(scenario: 'compile' | 'qa' | 'review') → LLMProvider | null
```

### 向后兼容

- 保留现有 `settings:get`, `settings:save` 通道
- LLM 配置迁移到新通道
- 其他设置（如高级参数）仍使用旧通道

---

## 测试策略

### 测试层次

| 层次 | 测试内容 | 环境 |
|------|----------|------|
| 单元测试 | llm-store.ts 函数 | node |
| 组件测试 | LLMManager.tsx | jsdom |
| 集成测试 | IPC 通道 + 真实 LLM | node |

### 单元测试（llm-store.ts）

```typescript
// tests/llm-store.test.ts

describe('llm-store', () => {
  describe('getLLMConfig', () => {
    it('should return empty config when file not exists')
    it('should return parsed config from file')
    it('should handle invalid JSON gracefully')
  })

  describe('saveLLMConfig', () => {
    it('should save config to file')
    it('should create directory if not exists')
  })

  describe('getScenarioLLM', () => {
    it('should return provider for valid scenario')
    it('should return null for invalid provider id')
  })

  describe('addProvider', () => {
    it('should add provider with generated id')
    it('should validate required fields')
  })

  describe('updateProvider', () => {
    it('should update provider fields')
    it('should throw error for non-existent id')
  })

  describe('deleteProvider', () => {
    it('should delete provider')
    it('should update scenarios if deleted provider was referenced')
  })

  describe('validateProvider', () => {
    it('should return errors for missing required fields')
    it('should return empty array for valid provider')
  })
})
```

### 组件测试（LLMManager.tsx）

```typescript
// src/components/LLMManager.test.tsx

describe('LLMManager', () => {
  it('should render provider list')
  it('should open add form on click')
  it('should open edit form with pre-filled data')
  it('should delete provider after confirmation')
  it('should test connection and show result')
  it('should save scenario configuration')
})
```

### 集成测试

```typescript
// tests/llm-integration.test.ts

describe('LLM Integration', () => {
  it('should save and load config via IPC')
  it('should test connection with real API')
  it('should use correct LLM for each scenario')
})
```

### 测试覆盖目标

- 单元测试：90%+ 覆盖率
- 组件测试：80%+ 覆盖率
- 集成测试：关键路径覆盖

---

## 向后兼容

**方案**：放弃兼容，直接使用新格式

**理由**：
- 简化代码，避免新旧逻辑混杂
- 用户需要重新配置，但配置过程更清晰
- 避免迁移代码的维护负担

**影响**：
- 旧设置丢失，用户需重新配置 LLM
- 首次启动时显示引导，提示用户配置 LLM

---

## 实现计划

### 阶段 1：后端实现

1. 新建 `electron/llm-store.ts`
2. 实现所有核心函数
3. 编写单元测试

### 阶段 2：IPC 通道

1. 在 `preload.ts` 注册新通道
2. 在 `ipc-handlers.ts` 实现处理器
3. 更新 `useIPC.ts` 添加新方法

### 阶段 3：前端组件

1. 新建 `src/components/LLMManager.tsx`
2. 实现 ProviderList、ProviderForm、ScenarioConfig
3. 集成到 SettingsView.tsx

### 阶段 4：集成与测试

1. 修改 `llm-service.ts` 适配新配置
2. 修改 `compile-service.ts` 适配新配置
3. 修改 `qa-service.ts` 适配新配置
4. 编写组件测试和集成测试

### 阶段 5：清理

1. 删除 `src/providers.ts`
2. 清理旧的 LLM 配置相关代码
3. 更新文档

---

## 文件变更清单

### 新建文件

- `electron/llm-store.ts` — LLM 配置管理
- `src/components/LLMManager.tsx` — LLM 管理 UI 组件
- `src/components/LLMManager.test.tsx` — 组件测试
- `tests/llm-store.test.ts` — 单元测试
- `tests/llm-integration.test.ts` — 集成测试

### 修改文件

- `electron/preload.ts` — 注册新 IPC 通道
- `electron/ipc-handlers.ts` — 实现新通道处理器
- `src/hooks/useIPC.ts` — 添加新方法
- `src/views/SettingsView.tsx` — 集成 LLMManager 组件
- `electron/llm-service.ts` — 适配新配置
- `electron/compile-service.ts` — 适配新配置
- `electron/qa-service.ts` — 适配新配置

### 删除文件

- `src/providers.ts` — 硬编码供应商列表

---

## 风险与缓解

| 风险 | 影响 | 缓解措施 |
|------|------|----------|
| 旧设置丢失 | 用户需重新配置 | 首次启动显示引导 |
| 测试连接失败 | 用户无法验证配置 | 提供详细错误信息 |
| 配置文件损坏 | 应用无法启动 | 返回空配置，允许重新配置 |

---

## 成功标准

1. 用户可以添加、编辑、删除多个 LLM 配置
2. 用户可以为编译、问答、内容审查分别配置 LLM
3. 用户可以测试 LLM 连接
4. 所有测试通过
5. 代码清晰，职责分离
