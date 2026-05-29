import { useState, useEffect, useCallback, useRef } from 'react'
import { useIPC } from '../hooks/useIPC'

// ---------------------------------------------------------------------------
// Types (mirror electron types for renderer)
// ---------------------------------------------------------------------------
interface PromptVariable {
  name: string
  type: 'string' | 'string[]' | 'array'
  required: boolean
  description?: string
  itemFields?: Array<{ name: string; type: string }>
}

interface PromptTemplateMeta {
  id: string
  name: string
  description: string
  scenario: 'compile' | 'review' | 'qa' | 'utility'
  variables: PromptVariable[]
}

interface ParsedTemplate {
  meta: PromptTemplateMeta
  messages: { role: string; content: string }[]
}

// ---------------------------------------------------------------------------
// Scenario metadata
// ---------------------------------------------------------------------------
const SCENARIO_LABELS: Record<string, string> = {
  compile: '编译',
  qa: '问答',
  review: '审查',
  utility: '工具',
}

const SCENARIO_COLORS: Record<string, string> = {
  compile: 'bg-blue-900/50 text-blue-300 border-blue-700/30',
  qa: 'bg-green-900/50 text-green-300 border-green-700/30',
  review: 'bg-yellow-900/50 text-yellow-300 border-yellow-700/30',
  utility: 'bg-[#313244] text-[#6e6e8a] border-[#45475a]',
}

// Role display names
const ROLE_LABELS: Record<string, string> = {
  system: 'System',
  user: 'User',
  assistant: 'Assistant',
  tool: 'Tool',
}

// ---------------------------------------------------------------------------
// Shared Tailwind classes (consistent with LLMManager)
// ---------------------------------------------------------------------------
const btnPrimary = 'px-4 py-2 bg-[#cba6f7] text-[#1e1e2e] rounded-xl text-sm font-medium hover:opacity-90 transition-all disabled:opacity-50'
const btnDanger = 'px-4 py-2 bg-red-500/20 text-red-400 rounded-xl text-sm hover:bg-red-500/30 transition-colors disabled:opacity-50'

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------
interface Props {
  kbPath: string
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------
export default function PromptTemplateManager({ kbPath }: Props) {
  const ipc = useIPC()

  // List state
  const [templates, setTemplates] = useState<PromptTemplateMeta[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Selection state
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedTemplate, setSelectedTemplate] = useState<ParsedTemplate | null>(null)
  const [loadingDetail, setLoadingDetail] = useState(false)

  // Edit state
  const [activeRole, setActiveRole] = useState<string>('system')
  const [editContents, setEditContents] = useState<Record<string, string>>({})
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [resetting, setResetting] = useState(false)

  // Notification
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message })
    setTimeout(() => setToast(null), 3000)
  }, [])

  // Original content for dirty detection
  const originalContentsRef = useRef<Record<string, string>>({})

  // -- Load template list --
  const loadTemplates = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const list = await ipc.listPromptTemplates(kbPath)
      setTemplates(list)
    } catch (err) {
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }, [ipc, kbPath])

  useEffect(() => { loadTemplates() }, [loadTemplates])

  // -- Load template detail --
  const loadDetail = useCallback(async (templateId: string) => {
    try {
      setLoadingDetail(true)
      const tpl = await ipc.getPromptTemplate(kbPath, templateId)
      setSelectedTemplate(tpl)

      // Build contents map from messages
      const contents: Record<string, string> = {}
      for (const msg of tpl.messages) {
        contents[msg.role] = msg.content
      }
      setEditContents(contents)
      originalContentsRef.current = { ...contents }
      setDirty(false)

      // Set active role to first available role
      const roles = tpl.messages.map((m: { role: string }) => m.role)
      if (roles.length > 0) {
        setActiveRole(roles[0])
      }
    } catch (err) {
      showToast('error', `加载模板失败：${String(err)}`)
    } finally {
      setLoadingDetail(false)
    }
  }, [ipc, kbPath, showToast])

  // -- Handle template selection --
  const handleSelect = useCallback((templateId: string) => {
    if (dirty) {
      if (!window.confirm('当前修改未保存，是否放弃？')) return
    }
    setSelectedId(templateId)
    loadDetail(templateId)
  }, [dirty, loadDetail])

  // -- Handle content change --
  const handleContentChange = useCallback((role: string, value: string) => {
    setEditContents(prev => ({ ...prev, [role]: value }))
    setDirty(true)
  }, [])

  // -- Handle role tab switch with dirty check --
  const handleRoleSwitch = useCallback((role: string) => {
    if (dirty && role !== activeRole) {
      if (!window.confirm('当前修改未保存，是否切换？')) return
      // Revert to original
      setEditContents(prev => ({
        ...prev,
        [activeRole]: originalContentsRef.current[activeRole] ?? prev[activeRole],
      }))
      setDirty(false)
    }
    setActiveRole(role)
  }, [dirty, activeRole])

  // -- Save --
  const handleSave = useCallback(async () => {
    if (!selectedTemplate) return
    try {
      setSaving(true)
      // Build messages array from editContents, preserving role order
      const messages = selectedTemplate.messages.map(m => ({
        role: m.role,
        content: editContents[m.role] ?? m.content,
      }))
      const result = await ipc.savePromptTemplate(kbPath, selectedId!, { messages })
      if (result.success) {
        showToast('success', '已保存')
        originalContentsRef.current = { ...editContents }
        setDirty(false)
      } else {
        showToast('error', '保存失败')
      }
    } catch (err) {
      showToast('error', `保存失败：${String(err)}`)
    } finally {
      setSaving(false)
    }
  }, [ipc, kbPath, selectedId, selectedTemplate, editContents, showToast])

  // -- Reset --
  const handleReset = useCallback(async () => {
    if (!window.confirm('确定要将此模板重置为默认内容吗？当前修改将丢失。')) return
    try {
      setResetting(true)
      const result = await ipc.resetPromptTemplate(kbPath, selectedId!)
      if (result.success) {
        showToast('success', '已重置为默认')
        await loadDetail(selectedId!)
      } else {
        showToast('error', '重置失败')
      }
    } catch (err) {
      showToast('error', `重置失败：${String(err)}`)
    } finally {
      setResetting(false)
    }
  }, [ipc, kbPath, selectedId, showToast, loadDetail])

  // -- Available roles from selected template --
  const availableRoles = selectedTemplate?.messages.map(m => m.role) ?? []
  const currentContent = editContents[activeRole] ?? ''

  // -- Render --

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="w-5 h-5 border border-[#cba6f7] border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="p-6 text-red-400 text-sm bg-red-500/10 rounded-xl border border-red-500/20">
        加载失败：{error}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Toast */}
      {toast && (
        <div className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-xl text-sm shadow-lg border ${
          toast.type === 'success'
            ? 'bg-[#4ade80]/10 text-[#4ade80] border-[#4ade80]/20'
            : 'bg-red-500/10 text-red-400 border-red-500/20'
        }`}>
          {toast.message}
        </div>
      )}

      {/* Header */}
      <div>
        <h3 className="text-sm font-semibold text-[#6e6e8a] uppercase tracking-wide">Prompt 模板</h3>
        <p className="text-xs text-[#6e6e8a] mt-1">查看和编辑各场景的 Prompt 模板，控制 LLM 的行为和输出风格</p>
      </div>

      {/* Template card grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {templates.map(tpl => (
          <TemplateCard
            key={tpl.id}
            template={tpl}
            selected={selectedId === tpl.id}
            onSelect={() => handleSelect(tpl.id)}
          />
        ))}
      </div>

      {templates.length === 0 && (
        <div className="p-8 rounded-xl bg-[#181825] border border-[#313244] text-center">
          <p className="text-[#6e6e8a] text-sm">暂无 Prompt 模板</p>
        </div>
      )}

      {/* Detail panel */}
      {selectedId && (
        <div className="rounded-xl bg-[#181825] border border-[#313244] overflow-hidden">
          {loadingDetail ? (
            <div className="flex items-center justify-center py-12">
              <div className="w-5 h-5 border border-[#cba6f7] border-t-transparent rounded-full animate-spin" />
            </div>
          ) : selectedTemplate && (
            <>
              {/* Template info header */}
              <div className="px-5 py-4 border-b border-[#313244]">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-[#cdd6f4] font-medium">{selectedTemplate.meta.name}</span>
                  <span className={`px-2 py-0.5 text-[10px] rounded-full border ${SCENARIO_COLORS[selectedTemplate.meta.scenario]}`}>
                    {SCENARIO_LABELS[selectedTemplate.meta.scenario]}
                  </span>
                  {dirty && (
                    <span className="px-2 py-0.5 text-[10px] rounded-full bg-yellow-900/50 text-yellow-300 border border-yellow-700/30">
                      未保存
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#6e6e8a]">{selectedTemplate.meta.description}</p>
              </div>

              {/* Variables panel */}
              {selectedTemplate.meta.variables.length > 0 && (
                <div className="px-5 py-3 border-b border-[#313244]">
                  <p className="text-xs text-[#6e6e8a] mb-2 font-medium">可用变量</p>
                  <div className="space-y-1">
                    {selectedTemplate.meta.variables.map(v => (
                      <div key={v.name} className="flex items-center gap-2 text-xs">
                        <code className="px-1.5 py-0.5 rounded bg-[#313244] text-[#cba6f7] font-mono text-[11px]">
                          {`{{${v.name}}}`}
                        </code>
                        {v.description && (
                          <span className="text-[#6e6e8a]">{'—'} {v.description}</span>
                        )}
                        <span className={`ml-auto text-[10px] ${v.required ? 'text-red-400' : 'text-[#6e6e8a]'}`}>
                          {v.required ? '必填' : '可选'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Role tabs */}
              <div className="flex gap-0 px-5 pt-3 border-b border-[#313244]">
                {availableRoles.map(role => (
                  <button
                    key={role}
                    onClick={() => handleRoleSwitch(role)}
                    className={`px-4 py-2 text-xs font-medium rounded-t-lg transition-colors ${
                      activeRole === role
                        ? 'bg-[#1e1e2e] text-[#cdd6f4] border-b-2 border-[#cba6f7]'
                        : 'text-[#6e6e8a] hover:text-[#cdd6f4] hover:bg-[#1e1e2e]/50'
                    }`}
                  >
                    {ROLE_LABELS[role] ?? role}
                  </button>
                ))}
              </div>

              {/* Content editor */}
              <div className="p-5">
                <textarea
                  value={currentContent}
                  onChange={e => handleContentChange(activeRole, e.target.value)}
                  className="w-full h-64 bg-[#1e1e2e] text-[#cdd6f4] rounded-xl px-4 py-3 text-sm font-mono outline-none focus:ring-2 focus:ring-[#cba6f7] border border-[#313244] resize-y leading-relaxed"
                  spellCheck={false}
                />
              </div>

              {/* Actions */}
              <div className="px-5 pb-4 flex items-center gap-3">
                <button onClick={handleSave} disabled={saving || !dirty} className={btnPrimary}>
                  {saving ? '保存中...' : '保存'}
                </button>
                <button onClick={handleReset} disabled={resetting} className={btnDanger}>
                  {resetting ? '重置中...' : '重置为默认'}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

// ===========================================================================
// TemplateCard
// ===========================================================================
function TemplateCard({
  template,
  selected,
  onSelect,
}: {
  template: PromptTemplateMeta
  selected: boolean
  onSelect: () => void
}) {
  return (
    <button
      onClick={onSelect}
      className={`text-left p-4 rounded-xl border transition-all ${
        selected
          ? 'bg-[#1e1e2e] border-[#cba6f7]/50 ring-1 ring-[#cba6f7]/20'
          : 'bg-[#181825] border-[#313244] hover:border-[#45475a]'
      }`}
    >
      <div className="flex items-center gap-2 mb-1.5">
        <span className="text-[#cdd6f4] font-medium text-sm truncate">{template.name}</span>
      </div>
      <p className="text-xs text-[#6e6e8a] line-clamp-2 mb-2">{template.description}</p>
      <span className={`inline-block px-2 py-0.5 text-[10px] rounded-full border ${SCENARIO_COLORS[template.scenario]}`}>
        {SCENARIO_LABELS[template.scenario]}
      </span>
    </button>
  )
}
