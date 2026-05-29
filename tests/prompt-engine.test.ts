/**
 * Prompt 模板引擎测试
 *
 * 测试 loadTemplate、renderTemplate、listTemplates、saveTemplate、resetTemplate
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs/promises'
import * as path from 'path'
import * as os from 'os'
import {
  loadTemplate,
  renderTemplate,
  listTemplates,
  saveTemplate,
  resetTemplate,
} from '../electron/prompt-engine'
import type { PromptTemplateMeta } from '../electron/prompt-engine'

describe('prompt-engine', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'prompt-engine-test-'))
  })

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  // ---------------------------------------------------------------------------
  // Helper: 创建测试模板目录结构
  // ---------------------------------------------------------------------------
  async function createTestTemplate(templateId: string, overrides?: {
    meta?: Partial<PromptTemplateMeta>
    messages?: Record<string, string>
  }) {
    const tplDir = path.join(tmpDir, 'schema', 'prompts', templateId)
    await fs.mkdir(tplDir, { recursive: true })

    const meta: PromptTemplateMeta = {
      id: templateId,
      name: `Test ${templateId}`,
      description: 'Test template',
      scenario: 'compile',
      variables: [
        { name: 'var1', type: 'string', required: true },
      ],
      ...overrides?.meta,
    }

    await fs.writeFile(path.join(tplDir, 'meta.json'), JSON.stringify(meta, null, 2))

    const messages = overrides?.messages ?? {
      'system.md': 'You are a helpful assistant.',
      'user.md': 'Hello {{var1}}',
    }

    for (const [filename, content] of Object.entries(messages)) {
      await fs.writeFile(path.join(tplDir, filename), content)
    }

    return { tplDir, meta, messages }
  }

  // ===========================================================================
  // loadTemplate
  // ===========================================================================
  describe('loadTemplate', () => {
    it('加载 meta.json + .md 文件', async () => {
      await createTestTemplate('test-tpl')

      const result = loadTemplate(tmpDir, 'test-tpl')

      expect(result.meta.id).toBe('test-tpl')
      expect(result.meta.name).toBe('Test test-tpl')
      expect(result.messages).toHaveLength(2)
      expect(result.messages[0].role).toBe('system')
      expect(result.messages[0].content).toBe('You are a helpful assistant.')
      expect(result.messages[1].role).toBe('user')
      expect(result.messages[1].content).toBe('Hello {{var1}}')
    })

    it('模板不存在时抛错', () => {
      expect(() => loadTemplate(tmpDir, 'nonexistent')).toThrow(/不存在|not found/i)
    })

    it('跳过缺失的 .md 文件', async () => {
      await createTestTemplate('partial-tpl', {
        messages: { 'system.md': 'System only' },
      })

      const result = loadTemplate(tmpDir, 'partial-tpl')

      expect(result.messages).toHaveLength(1)
      expect(result.messages[0].role).toBe('system')
    })

    it('跳过空文件', async () => {
      await createTestTemplate('empty-tpl', {
        messages: {
          'system.md': 'Has content',
          'user.md': '',
        },
      })

      const result = loadTemplate(tmpDir, 'empty-tpl')

      expect(result.messages).toHaveLength(1)
      expect(result.messages[0].role).toBe('system')
    })

    it('加载所有支持的角色文件', async () => {
      await createTestTemplate('all-roles', {
        messages: {
          'system.md': 'System',
          'user.md': 'User',
          'assistant.md': 'Assistant',
          'tool.md': 'Tool',
        },
      })

      const result = loadTemplate(tmpDir, 'all-roles')

      expect(result.messages).toHaveLength(4)
      const roles = result.messages.map(m => m.role)
      expect(roles).toContain('system')
      expect(roles).toContain('user')
      expect(roles).toContain('assistant')
      expect(roles).toContain('tool')
    })
  })

  // ===========================================================================
  // renderTemplate
  // ===========================================================================
  describe('renderTemplate', () => {
    it('替换 string 变量', async () => {
      await createTestTemplate('str-tpl', {
        messages: { 'user.md': 'Hello {{name}}, welcome to {{place}}!' },
      })
      const tpl = loadTemplate(tmpDir, 'str-tpl')

      const result = renderTemplate(tpl, { name: 'Alice', place: 'Wonderland' })

      expect(result[0].content).toBe('Hello Alice, welcome to Wonderland!')
    })

    it('数组循环 {{#items}}...{{/items}}', async () => {
      await createTestTemplate('arr-tpl', {
        messages: {
          'user.md': `List:\n{{#items}}\n- {{title}}: {{desc}}\n{{/items}}`,
        },
      })
      const tpl = loadTemplate(tmpDir, 'arr-tpl')

      const result = renderTemplate(tpl, {
        items: [
          { title: 'Item1', desc: 'First' },
          { title: 'Item2', desc: 'Second' },
        ],
      })

      expect(result[0].content).toContain('- Item1: First')
      expect(result[0].content).toContain('- Item2: Second')
    })

    it('保留未解析变量', async () => {
      await createTestTemplate('unresolved-tpl', {
        messages: { 'user.md': 'Hello {{name}}, {{missing}} is here' },
      })
      const tpl = loadTemplate(tmpDir, 'unresolved-tpl')

      const result = renderTemplate(tpl, { name: 'Bob' })

      expect(result[0].content).toBe('Hello Bob, {{missing}} is here')
    })

    it('转义 \\{{literal}}', async () => {
      await createTestTemplate('escape-tpl', {
        messages: { 'user.md': 'Use \\{{literal}} syntax' },
      })
      const tpl = loadTemplate(tmpDir, 'escape-tpl')

      const result = renderTemplate(tpl, {})

      expect(result[0].content).toBe('Use {{literal}} syntax')
    })

    it('忽略多余变量', async () => {
      await createTestTemplate('extra-tpl', {
        messages: { 'user.md': 'Hello {{name}}' },
      })
      const tpl = loadTemplate(tmpDir, 'extra-tpl')

      const result = renderTemplate(tpl, { name: 'Alice', extra: 'ignored' })

      expect(result[0].content).toBe('Hello Alice')
    })

    it('处理空数组', async () => {
      await createTestTemplate('empty-arr-tpl', {
        messages: { 'user.md': 'Before{{#items}}\n- {{.}}\n{{/items}}After' },
      })
      const tpl = loadTemplate(tmpDir, 'empty-arr-tpl')

      const result = renderTemplate(tpl, { items: [] })

      expect(result[0].content).toBe('BeforeAfter')
    })
  })

  // ===========================================================================
  // listTemplates
  // ===========================================================================
  describe('listTemplates', () => {
    it('返回所有模板元数据', async () => {
      await createTestTemplate('tpl-a')
      await createTestTemplate('tpl-b')

      const result = listTemplates(tmpDir)

      expect(result).toHaveLength(2)
      const ids = result.map(t => t.id)
      expect(ids).toContain('tpl-a')
      expect(ids).toContain('tpl-b')
    })

    it('空目录返回空数组', async () => {
      // 创建空的 prompts 目录
      await fs.mkdir(path.join(tmpDir, 'schema', 'prompts'), { recursive: true })

      const result = listTemplates(tmpDir)

      expect(result).toHaveLength(0)
    })
  })

  // ===========================================================================
  // saveTemplate
  // ===========================================================================
  describe('saveTemplate', () => {
    it('保存消息内容到文件', async () => {
      await createTestTemplate('save-msg')

      saveTemplate(tmpDir, 'save-msg', {
        messages: { 'system.md': 'Updated system', 'user.md': 'Updated user' },
      })

      const result = loadTemplate(tmpDir, 'save-msg')
      expect(result.messages.find(m => m.role === 'system')?.content).toBe('Updated system')
      expect(result.messages.find(m => m.role === 'user')?.content).toBe('Updated user')
    })

    it('保存 meta 更新', async () => {
      await createTestTemplate('save-meta')

      saveTemplate(tmpDir, 'save-meta', {
        meta: { description: 'Updated description' },
      })

      const result = loadTemplate(tmpDir, 'save-meta')
      expect(result.meta.description).toBe('Updated description')
      // 其他字段保持不变
      expect(result.meta.id).toBe('save-meta')
      expect(result.meta.name).toBe('Test save-meta')
    })

    it('同时保存 meta 和消息', async () => {
      await createTestTemplate('save-both')

      saveTemplate(tmpDir, 'save-both', {
        meta: { name: 'New Name' },
        messages: { 'user.md': 'New content' },
      })

      const result = loadTemplate(tmpDir, 'save-both')
      expect(result.meta.name).toBe('New Name')
      expect(result.messages.find(m => m.role === 'user')?.content).toBe('New content')
    })
  })

  // ===========================================================================
  // resetTemplate
  // ===========================================================================
  describe('resetTemplate', () => {
    it('重置模板为内置默认值', async () => {
      // 先创建一个修改过的模板
      await createTestTemplate('compile-analysis', {
        messages: { 'system.md': 'Modified system', 'user.md': 'Modified user' },
      })

      // 重置
      resetTemplate(tmpDir, 'compile-analysis')

      // 验证恢复到默认值
      const result = loadTemplate(tmpDir, 'compile-analysis')
      expect(result.meta.id).toBe('compile-analysis')
      // 默认模板的 system.md 包含 "# 系统指令"
      expect(result.messages.find(m => m.role === 'system')?.content).toContain('# 系统指令')
    })

    it('不存在的模板 ID 抛错', () => {
      expect(() => resetTemplate(tmpDir, 'nonexistent')).toThrow(/不存在|not found/i)
    })
  })
})
