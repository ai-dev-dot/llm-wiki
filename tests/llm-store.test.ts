/**
 * LLM Store unit tests — config persistence and provider CRUD.
 * Usage: npx vitest run tests/llm-store.test.ts
 */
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

function makeProvider(overrides: Partial<LLMProvider> = {}): Omit<LLMProvider, 'id'> {
  return {
    name: 'Test',
    apiKey: 'key',
    baseURL: 'http://test.com',
    model: 'test',
    protocol: 'openai',
    maxTokens: 4096,
    temperature: 1.0,
    enableThinking: false,
    ...overrides,
  }
}

beforeEach(() => {
  process.env.KNOWCOMPILE_LLM_CONFIG_PATH = TEST_CONFIG_PATH
  if (fs.existsSync(TEST_CONFIG_PATH)) {
    fs.unlinkSync(TEST_CONFIG_PATH)
  }
  if (!fs.existsSync(TEST_CONFIG_DIR)) {
    fs.mkdirSync(TEST_CONFIG_DIR, { recursive: true })
  }
})

afterEach(() => {
  delete process.env.KNOWCOMPILE_LLM_CONFIG_PATH
  if (fs.existsSync(TEST_CONFIG_PATH)) {
    fs.unlinkSync(TEST_CONFIG_PATH)
  }
})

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
    expect(config.scenarios.compile).toBe('test-id')
    expect(config.enable_content_review).toBe(false)
  })

  it('should handle invalid JSON gracefully', () => {
    fs.writeFileSync(TEST_CONFIG_PATH, 'invalid json')
    const config = getLLMConfig()
    expect(config.providers).toEqual([])
    expect(config.scenarios).toEqual({ compile: '', qa: '', review: '' })
  })

  it('should fill missing scenario keys with defaults', () => {
    const testConfig = {
      providers: [],
      scenarios: { compile: 'x' },
    }
    fs.writeFileSync(TEST_CONFIG_PATH, JSON.stringify(testConfig))
    const config = getLLMConfig()
    expect(config.scenarios).toEqual({ compile: 'x', qa: '', review: '' })
  })
})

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
    // cleanup nested dir
    fs.rmSync(path.join(TEST_CONFIG_DIR, 'nested'), { recursive: true, force: true })
  })

  it('should overwrite existing config', () => {
    const config1 = { providers: [], scenarios: { compile: '', qa: '', review: '' }, enable_content_review: true }
    saveLLMConfig(config1)
    const config2 = {
      providers: [makeProvider()],
      scenarios: { compile: '', qa: '', review: '' },
      enable_content_review: false,
    }
    saveLLMConfig(config2)
    const saved = JSON.parse(fs.readFileSync(TEST_CONFIG_PATH, 'utf-8'))
    expect(saved.providers).toHaveLength(1)
    expect(saved.enable_content_review).toBe(false)
  })
})

describe('addProvider', () => {
  it('should add provider with generated id', () => {
    const provider = addProvider(makeProvider())
    expect(provider.id).toBeDefined()
    expect(typeof provider.id).toBe('string')
    expect(provider.id.length).toBeGreaterThan(0)
    expect(provider.name).toBe('Test')
    const config = getLLMConfig()
    expect(config.providers).toHaveLength(1)
  })

  it('should add multiple providers', () => {
    addProvider(makeProvider({ name: 'A' }))
    addProvider(makeProvider({ name: 'B' }))
    addProvider(makeProvider({ name: 'C' }))
    const config = getLLMConfig()
    expect(config.providers).toHaveLength(3)
  })

  it('should generate unique ids', () => {
    const p1 = addProvider(makeProvider({ name: 'A' }))
    const p2 = addProvider(makeProvider({ name: 'B' }))
    expect(p1.id).not.toBe(p2.id)
  })
})

describe('getProvider', () => {
  it('should return provider for valid id', () => {
    const added = addProvider(makeProvider())
    const provider = getProvider(added.id)
    expect(provider?.name).toBe('Test')
    expect(provider?.id).toBe(added.id)
  })

  it('should return null for invalid id', () => {
    const provider = getProvider('non-existent')
    expect(provider).toBeNull()
  })
})

describe('updateProvider', () => {
  it('should update provider fields', () => {
    const added = addProvider(makeProvider())
    updateProvider(added.id, { name: 'Updated', model: 'new-model' })
    const provider = getProvider(added.id)
    expect(provider?.name).toBe('Updated')
    expect(provider?.model).toBe('new-model')
    // Original fields should be preserved
    expect(provider?.apiKey).toBe('key')
  })

  it('should not allow id to be overwritten', () => {
    const added = addProvider(makeProvider())
    updateProvider(added.id, { id: 'hacked-id', name: 'Updated' })
    const provider = getProvider(added.id)
    expect(provider?.id).toBe(added.id)
    expect(provider?.name).toBe('Updated')
  })

  it('should throw error for non-existent id', () => {
    expect(() => updateProvider('non-existent', { name: 'Test' })).toThrow('Provider not found')
  })
})

describe('deleteProvider', () => {
  it('should delete provider', () => {
    const added = addProvider(makeProvider())
    deleteProvider(added.id)
    const provider = getProvider(added.id)
    expect(provider).toBeNull()
  })

  it('should update scenarios if deleted provider was referenced', () => {
    const added = addProvider(makeProvider())
    updateScenarios({ compile: added.id, qa: added.id, review: added.id })
    deleteProvider(added.id)
    const config = getLLMConfig()
    expect(config.scenarios.compile).toBe('')
    expect(config.scenarios.qa).toBe('')
    expect(config.scenarios.review).toBe('')
  })

  it('should not affect other providers', () => {
    const p1 = addProvider(makeProvider({ name: 'A' }))
    const p2 = addProvider(makeProvider({ name: 'B' }))
    deleteProvider(p1.id)
    const remaining = getProvider(p2.id)
    expect(remaining?.name).toBe('B')
  })

  it('should handle deleting non-existent id gracefully', () => {
    addProvider(makeProvider())
    deleteProvider('non-existent')
    const config = getLLMConfig()
    expect(config.providers).toHaveLength(1)
  })
})

describe('getScenarioLLM', () => {
  it('should return null when no provider assigned', () => {
    expect(getScenarioLLM('compile')).toBeNull()
  })

  it('should return provider when assigned', () => {
    const added = addProvider(makeProvider({ name: 'Compile LLM' }))
    updateScenarios({ compile: added.id })
    const provider = getScenarioLLM('compile')
    expect(provider?.name).toBe('Compile LLM')
  })

  it('should return null if assigned provider was deleted', () => {
    const added = addProvider(makeProvider())
    updateScenarios({ compile: added.id })
    deleteProvider(added.id)
    expect(getScenarioLLM('compile')).toBeNull()
  })
})

describe('updateScenarios', () => {
  it('should merge scenarios with existing ones', () => {
    updateScenarios({ compile: 'id-1' })
    updateScenarios({ qa: 'id-2' })
    const config = getLLMConfig()
    expect(config.scenarios.compile).toBe('id-1')
    expect(config.scenarios.qa).toBe('id-2')
    expect(config.scenarios.review).toBe('')
  })

  it('should overwrite specific scenario', () => {
    updateScenarios({ compile: 'id-1' })
    updateScenarios({ compile: 'id-2' })
    const config = getLLMConfig()
    expect(config.scenarios.compile).toBe('id-2')
  })
})

describe('validateProvider', () => {
  it('should return errors for missing required fields', () => {
    const errors = validateProvider({})
    expect(errors.length).toBeGreaterThanOrEqual(4)
    expect(errors).toContain('名称不能为空')
    expect(errors).toContain('API Key 不能为空')
    expect(errors).toContain('Base URL 不能为空')
    expect(errors).toContain('模型名称不能为空')
    expect(errors).toContain('协议类型不能为空')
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

  it('should reject maxTokens out of range', () => {
    const errorsLow = validateProvider({
      name: 'Test', apiKey: 'key', baseURL: 'http://test.com',
      model: 'test', protocol: 'openai', maxTokens: 0, temperature: 1.0,
    })
    expect(errorsLow).toContain('Max Tokens 必须在 1-128000 之间')

    const errorsHigh = validateProvider({
      name: 'Test', apiKey: 'key', baseURL: 'http://test.com',
      model: 'test', protocol: 'openai', maxTokens: 999999, temperature: 1.0,
    })
    expect(errorsHigh).toContain('Max Tokens 必须在 1-128000 之间')
  })

  it('should reject temperature out of range', () => {
    const errors = validateProvider({
      name: 'Test', apiKey: 'key', baseURL: 'http://test.com',
      model: 'test', protocol: 'openai', maxTokens: 4096, temperature: 3.0,
    })
    expect(errors).toContain('Temperature 必须在 0-2 之间')
  })

  it('should reject topP out of range', () => {
    const errors = validateProvider({
      name: 'Test', apiKey: 'key', baseURL: 'http://test.com',
      model: 'test', protocol: 'openai', maxTokens: 4096, temperature: 1.0, topP: 1.5,
    })
    expect(errors).toContain('Top P 必须在 0-1 之间')
  })

  it('should not reject optional fields when undefined', () => {
    const errors = validateProvider({
      name: 'Test',
      apiKey: 'key',
      baseURL: 'http://test.com',
      model: 'test',
      protocol: 'openai',
    })
    expect(errors).toEqual([])
  })
})
