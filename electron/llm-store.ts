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

const DEFAULT_CONFIG: LLMConfig = {
  providers: [],
  scenarios: {
    compile: '',
    qa: '',
    review: '',
  },
  enable_content_review: true,
}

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

export function saveLLMConfig(config: LLMConfig): void {
  const p = getConfigPath()
  const dir = path.dirname(p)
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  fs.writeFileSync(p, JSON.stringify(config, null, 2), 'utf-8')
}

export function getProvider(id: string): LLMProvider | null {
  const config = getLLMConfig()
  return config.providers.find(p => p.id === id) || null
}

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

export function updateProvider(id: string, updates: Partial<LLMProvider>): void {
  const config = getLLMConfig()
  const index = config.providers.findIndex(p => p.id === id)
  if (index === -1) {
    throw new Error(`Provider not found: ${id}`)
  }
  // Prevent id from being overwritten
  const { id: _ignored, ...safeUpdates } = updates
  config.providers[index] = { ...config.providers[index], ...safeUpdates }
  saveLLMConfig(config)
}

export function deleteProvider(id: string): void {
  const config = getLLMConfig()
  config.providers = config.providers.filter(p => p.id !== id)
  // Update scenarios if deleted provider was referenced
  if (config.scenarios.compile === id) config.scenarios.compile = ''
  if (config.scenarios.qa === id) config.scenarios.qa = ''
  if (config.scenarios.review === id) config.scenarios.review = ''
  saveLLMConfig(config)
}

export function getScenarioLLM(scenario: 'compile' | 'qa' | 'review'): LLMProvider | null {
  const config = getLLMConfig()
  const providerId = config.scenarios[scenario]
  if (!providerId) return null
  return config.providers.find(p => p.id === providerId) || null
}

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

export function updateScenarios(scenarios: Partial<LLMScenarios>): void {
  const config = getLLMConfig()
  config.scenarios = { ...config.scenarios, ...scenarios }
  saveLLMConfig(config)
}
