/**
 * Prompt 模板引擎
 *
 * 负责加载、解析、渲染模板。
 * 模板目录：<kbPath>/schema/prompts/<templateId>/
 */

import * as fs from 'fs'
import * as path from 'path'
import type { PromptTemplateMeta } from './prompt-defaults'
import { getDefaultTemplate } from './prompt-defaults'

export type { PromptTemplateMeta }

export interface ParsedTemplate {
  meta: PromptTemplateMeta
  messages: { role: 'system' | 'user' | 'assistant' | 'tool'; content: string }[]
}

// ---------------------------------------------------------------------------
// 角色文件名映射
// ---------------------------------------------------------------------------

const ROLE_FILES: Record<string, 'system' | 'user' | 'assistant' | 'tool'> = {
  'system.md': 'system',
  'user.md': 'user',
  'assistant.md': 'assistant',
  'tool.md': 'tool',
}

// ---------------------------------------------------------------------------
// 内部工具函数
// ---------------------------------------------------------------------------

/** 获取模板目录路径 */
function getTemplateDir(kbPath: string, templateId: string): string {
  return path.join(kbPath, 'schema', 'prompts', templateId)
}

/** 读取并解析 meta.json */
function readMeta(tplDir: string): PromptTemplateMeta {
  const metaPath = path.join(tplDir, 'meta.json')
  if (!fs.existsSync(metaPath)) {
    throw new Error(`模板 meta.json 不存在: ${metaPath}`)
  }
  const content = fs.readFileSync(metaPath, 'utf-8')
  return JSON.parse(content) as PromptTemplateMeta
}

/** 读取所有 .md 消息文件 */
function readMessages(tplDir: string): { role: 'system' | 'user' | 'assistant' | 'tool'; content: string }[] {
  const messages: { role: 'system' | 'user' | 'assistant' | 'tool'; content: string }[] = []

  for (const [filename, role] of Object.entries(ROLE_FILES)) {
    const filePath = path.join(tplDir, filename)
    if (!fs.existsSync(filePath)) {
      continue // 跳过缺失的文件
    }
    const content = fs.readFileSync(filePath, 'utf-8').trim()
    if (!content) {
      continue // 跳过空文件
    }
    messages.push({ role, content })
  }

  return messages
}

/** 写入 meta.json */
function writeMeta(tplDir: string, meta: PromptTemplateMeta): void {
  const metaPath = path.join(tplDir, 'meta.json')
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf-8')
}

/** 写入消息文件 */
function writeMessages(tplDir: string, messages: Record<string, string>): void {
  for (const [filename, content] of Object.entries(messages)) {
    if (!ROLE_FILES[filename]) {
      continue // 跳过非标准文件名
    }
    const filePath = path.join(tplDir, filename)
    fs.writeFileSync(filePath, content, 'utf-8')
  }
}

// ---------------------------------------------------------------------------
// 模板渲染引擎
// ---------------------------------------------------------------------------

/**
 * 渲染模板内容：替换 {{variable}} 和 {{#array}}...{{/array}} 循环
 *
 * 规则：
 * 1. {{variable}} — 替换为 string 值
 * 2. {{#array}}...{{/array}} — Mustache 数组循环
 * 3. \{{literal}} — 转义，输出 {{literal}} 字面量
 * 4. 未提供变量 — 保留原始 {{variableName}} 不替换
 * 5. 多余变量 — 忽略
 */
function renderContent(
  content: string,
  variables: Record<string, string | Record<string, string>[]>
): string {
  // 第一步：处理转义 \{{ → 临时占位符
  const ESCAPE_PLACEHOLDER = '\x00ESCAPED_BRACE\x00'
  let result = content.replace(/\\{{/g, ESCAPE_PLACEHOLDER)

  // 第二步：处理数组循环 {{#array}}...{{/array}}
  result = result.replace(
    /\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g,
    (match, arrayName: string, innerTemplate: string) => {
      const arr = variables[arrayName]
      if (!Array.isArray(arr)) {
        return '' // 非数组或未提供，移除整个块
      }

      return arr
        .map((item: Record<string, string>) => {
          // 替换内部的 {{.}} (当前元素) 和 {{field}} (字段访问)
          let rendered = innerTemplate
          // {{.}} 替换为当前元素（字符串直接输出，对象用 JSON）
          rendered = rendered.replace(/\{\{\.\}\}/g, typeof item === 'string' ? item : JSON.stringify(item))
          // {{field}} 替换为 item[field]
          rendered = rendered.replace(/\{\{(\w+)\}\}/g, (fieldMatch, fieldName: string) => {
            return item[fieldName] ?? fieldMatch
          })
          return rendered
        })
        .join('')
    }
  )

  // 第三步：替换简单变量 {{variable}}
  result = result.replace(/\{\{(\w+)\}\}/g, (match, varName: string) => {
    const value = variables[varName]
    if (typeof value === 'string') {
      return value
    }
    return match // 未提供或非 string，保留原样
  })

  // 第四步：恢复转义的花括号
  result = result.replace(new RegExp(ESCAPE_PLACEHOLDER, 'g'), '{{')

  return result
}

// ---------------------------------------------------------------------------
// 公共 API
// ---------------------------------------------------------------------------

/** 加载单个模板：读取 meta.json + 所有 .md 消息文件 */
export function loadTemplate(kbPath: string, templateId: string): ParsedTemplate {
  const tplDir = getTemplateDir(kbPath, templateId)
  if (!fs.existsSync(tplDir)) {
    throw new Error(`模板不存在: ${templateId}`)
  }

  const meta = readMeta(tplDir)
  const messages = readMessages(tplDir)

  return { meta, messages }
}

/** 渲染模板：替换 {{variable}} 和 {{#array}}...{{/array}} 循环 */
export function renderTemplate(
  template: ParsedTemplate,
  variables: Record<string, string | Record<string, string>[]>
): { role: string; content: string }[] {
  return template.messages.map(msg => ({
    role: msg.role,
    content: renderContent(msg.content, variables),
  }))
}

/** 列出所有模板的元数据 */
export function listTemplates(kbPath: string): PromptTemplateMeta[] {
  const promptsDir = path.join(kbPath, 'schema', 'prompts')
  if (!fs.existsSync(promptsDir)) {
    return []
  }

  const entries = fs.readdirSync(promptsDir, { withFileTypes: true })
  const metas: PromptTemplateMeta[] = []

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const metaPath = path.join(promptsDir, entry.name, 'meta.json')
    if (!fs.existsSync(metaPath)) continue
    try {
      const content = fs.readFileSync(metaPath, 'utf-8')
      metas.push(JSON.parse(content) as PromptTemplateMeta)
    } catch {
      // 跳过解析失败的 meta.json
    }
  }

  return metas
}

/** 保存模板内容（meta 和/或消息） */
export function saveTemplate(
  kbPath: string,
  templateId: string,
  data: { meta?: Partial<PromptTemplateMeta>; messages?: Record<string, string> }
): void {
  const tplDir = getTemplateDir(kbPath, templateId)
  if (!fs.existsSync(tplDir)) {
    fs.mkdirSync(tplDir, { recursive: true })
  }

  // 保存 meta（合并更新）
  if (data.meta) {
    const existingMeta = fs.existsSync(path.join(tplDir, 'meta.json'))
      ? readMeta(tplDir)
      : { id: templateId, name: templateId, description: '', scenario: 'utility' as const, variables: [] }
    const mergedMeta = { ...existingMeta, ...data.meta } as PromptTemplateMeta
    writeMeta(tplDir, mergedMeta)
  }

  // 保存消息
  if (data.messages) {
    writeMessages(tplDir, data.messages)
  }
}

/** 重置模板为内置默认值 */
export function resetTemplate(kbPath: string, templateId: string): void {
  const defaults = getDefaultTemplate(templateId)
  if (!defaults) {
    throw new Error(`内置模板不存在: ${templateId}`)
  }

  const tplDir = getTemplateDir(kbPath, templateId)
  if (!fs.existsSync(tplDir)) {
    fs.mkdirSync(tplDir, { recursive: true })
  }

  // 写入默认 meta
  writeMeta(tplDir, defaults.meta)

  // 写入默认消息
  writeMessages(tplDir, defaults.messages)
}
