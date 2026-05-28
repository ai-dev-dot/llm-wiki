import { useState, useEffect, useCallback } from 'react'
import { useIPC } from '../hooks/useIPC'
import type { LLMProvider, LLMScenarios, LLMConfig } from '../../electron/llm-store'

// ---------------------------------------------------------------------------
// validateProvider — imported from electron/llm-store for form validation.
// We re-implement here to avoid importing Node.js code in the renderer.
// The logic mirrors the backend exactly.
// ---------------------------------------------------------------------------
function validateProvider(provider: Partial<LLMProvider>): string[] {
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

// ---------------------------------------------------------------------------
// Scenario metadata
// ---------------------------------------------------------------------------
const SCENARIO_META: Record<keyof LLMScenarios, { label: string; description: string; icon: string }> = {
  compile: {
    label: '编译',
    description: '将原始资料编译为结构化 Wiki 页面。需要较强的指令遵循能力和长文本处理能力。',
    icon: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8',
  },
  qa: {
    label: '问答',
    description: '基于 Wiki 知识库回答用户问题。需要良好的检索增强生成（RAG）能力和准确性。',
    icon: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  },
  review: {
    label: '审查',
    description: '编译完成后审查 Wiki 页面质量。可使用较廉价的模型以节约成本。',
    icon: 'M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
  },
}

// ---------------------------------------------------------------------------
// Shared Tailwind classes
// ---------------------------------------------------------------------------
const inputClass = 'w-full bg-[#181825] text-[#cdd6f4] rounded-xl px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#cba6f7] border border-[#313244] placeholder:text-[#3a3a4a]'
const labelClass = 'text-xs text-[#6e6e8a] mb-1.5 block'
const btnPrimary = 'px-4 py-2 bg-[#cba6f7] text-[#1e1e2e] rounded-xl text-sm font-medium hover:opacity-90 transition-all disabled:opacity-50'
const btnSecondary = 'px-4 py-2 bg-[#313244] text-[#cdd6f4] rounded-xl text-sm hover:bg-[#3a3a4a] transition-colors disabled:opacity-50'
const btnDanger = 'px-4 py-2 bg-red-500/20 text-red-400 rounded-xl text-sm hover:bg-red-500/30 transition-colors disabled:opacity-50'

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------
interface Props {
  /** Called after a successful save so the parent can refresh. */
  onSaved?: () => void
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------
export default function LLMManager({ onSaved }: Props) {
  const ipc = useIPC()
  const [config, setConfig] = useState<LLMConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Modal state
  const [editingProvider, setEditingProvider] = useState<LLMProvider | null>(null)
  const [showForm, setShowForm] = useState(false)

  // Notification
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  const showToast = useCallback((type: 'success' | 'error', message: string) => {
    setToast({ type, message })
    setTimeout(() => setToast(null), 3000)
  }, [])

  const loadConfig = useCallback(async () => {
    try {
      setLoading(true)
      const cfg = await ipc.getLLMConfig()
      setConfig(cfg)
    } catch (err) {
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }, [ipc])

  useEffect(() => { loadConfig() }, [loadConfig])

  // -- Handlers --

  const handleAdd = () => {
    setEditingProvider(null)
    setShowForm(true)
  }

  const handleEdit = (provider: LLMProvider) => {
    setEditingProvider(provider)
    setShowForm(true)
  }

  const handleDelete = async (id: string) => {
    if (!window.confirm('确定要删除此供应商配置吗？')) return
    const res = await ipc.deleteLLMProvider(id)
    if (res.success) {
      showToast('success', '已删除')
      await loadConfig()
    } else {
      showToast('error', '删除失败')
    }
  }

  const handleTest = async (provider: LLMProvider) => {
    const res = await ipc.testLLMConnection(provider)
    showToast(res.success ? 'success' : 'error', res.message)
  }

  const handleFormSave = async (data: Omit<LLMProvider, 'id'>, existingId?: string) => {
    if (existingId) {
      const res = await ipc.updateLLMProvider(existingId, data)
      if (res.success) {
        showToast('success', '已更新')
        setShowForm(false)
        await loadConfig()
        onSaved?.()
      } else {
        showToast('error', res.error || '更新失败')
      }
    } else {
      const res = await ipc.addLLMProvider(data)
      if (res.success) {
        showToast('success', '已添加')
        setShowForm(false)
        await loadConfig()
        onSaved?.()
      } else {
        showToast('error', res.errors?.join('; ') || '添加失败')
      }
    }
  }

  const handleScenarioChange = async (scenario: keyof LLMScenarios, providerId: string) => {
    if (!config) return
    const res = await ipc.updateLLMScenarios({ [scenario]: providerId })
    if (res.success) {
      setConfig(prev => prev ? {
        ...prev,
        scenarios: { ...prev.scenarios, [scenario]: providerId },
      } : null)
    }
  }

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

  const providers = config?.providers ?? []
  const scenarios = config?.scenarios ?? { compile: '', qa: '', review: '' }

  return (
    <div className="space-y-8">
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

      {/* Provider List Section */}
      <ProviderList
        providers={providers}
        onAdd={handleAdd}
        onEdit={handleEdit}
        onDelete={handleDelete}
        onTest={handleTest}
      />

      {/* Scenario Config Section */}
      <ScenarioConfig
        providers={providers}
        scenarios={scenarios}
        onChange={handleScenarioChange}
      />

      {/* Provider Form Modal */}
      {showForm && (
        <ProviderForm
          provider={editingProvider}
          onSave={handleFormSave}
          onClose={() => setShowForm(false)}
        />
      )}
    </div>
  )
}

// ===========================================================================
// ProviderList
// ===========================================================================
function ProviderList({
  providers,
  onAdd,
  onEdit,
  onDelete,
  onTest,
}: {
  providers: LLMProvider[]
  onAdd: () => void
  onEdit: (p: LLMProvider) => void
  onDelete: (id: string) => void
  onTest: (p: LLMProvider) => void
}) {
  return (
    <section>
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-sm font-semibold text-[#6e6e8a] uppercase tracking-wide">模型供应商</h3>
          <p className="text-xs text-[#6e6e8a] mt-1">管理 LLM 供应商配置，支持多个供应商并存</p>
        </div>
        <button onClick={onAdd} className={btnPrimary}>
          + 添加供应商
        </button>
      </div>

      {providers.length === 0 ? (
        <div className="p-8 rounded-xl bg-[#181825] border border-[#313244] text-center">
          <p className="text-[#6e6e8a] text-sm mb-3">尚未配置任何模型供应商</p>
          <button onClick={onAdd} className={btnPrimary}>
            添加第一个供应商
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {providers.map(p => (
            <ProviderCard
              key={p.id}
              provider={p}
              onEdit={() => onEdit(p)}
              onDelete={() => onDelete(p.id)}
              onTest={() => onTest(p)}
            />
          ))}
        </div>
      )}
    </section>
  )
}

// ===========================================================================
// ProviderCard
// ===========================================================================
function ProviderCard({
  provider,
  onEdit,
  onDelete,
  onTest,
}: {
  provider: LLMProvider
  onEdit: () => void
  onDelete: () => void
  onTest: () => void
}) {
  const [testing, setTesting] = useState(false)

  const handleTest = async () => {
    setTesting(true)
    await onTest()
    setTesting(false)
  }

  return (
    <div className="p-4 rounded-xl bg-[#181825] border border-[#313244] hover:border-[#45475a] transition-colors">
      <div className="flex items-start justify-between gap-4">
        {/* Info */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[#cdd6f4] font-medium text-sm truncate">{provider.name}</span>
            <span className="px-2 py-0.5 text-[10px] rounded-full bg-[#cba6f7]/10 text-[#cba6f7] border border-[#cba6f7]/20">
              {provider.protocol}
            </span>
          </div>
          <div className="text-xs text-[#6e6e8a] space-y-0.5">
            <p className="truncate">模型：{provider.model}</p>
            <p className="truncate">端点：{provider.baseURL}</p>
            <p>
              Tokens: {provider.maxTokens} | Temp: {provider.temperature}
              {provider.enableThinking ? ' | 思考模式' : ''}
            </p>
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            onClick={handleTest}
            disabled={testing}
            className={btnSecondary + ' text-xs px-3 py-1.5'}
          >
            {testing ? '测试中...' : '测试'}
          </button>
          <button onClick={onEdit} className={btnSecondary + ' text-xs px-3 py-1.5'}>
            编辑
          </button>
          <button onClick={onDelete} className={btnDanger + ' text-xs px-3 py-1.5'}>
            删除
          </button>
        </div>
      </div>
    </div>
  )
}

// ===========================================================================
// ProviderForm — modal overlay
// ===========================================================================
function ProviderForm({
  provider,
  onSave,
  onClose,
}: {
  provider: LLMProvider | null
  onSave: (data: Omit<LLMProvider, 'id'>, existingId?: string) => void
  onClose: () => void
}) {
  const isEdit = !!provider

  const [name, setName] = useState(provider?.name ?? '')
  const [apiKey, setApiKey] = useState(provider?.apiKey ?? '')
  const [baseURL, setBaseURL] = useState(provider?.baseURL ?? '')
  const [model, setModel] = useState(provider?.model ?? '')
  const [protocol, setProtocol] = useState<'openai' | 'anthropic' | 'custom'>(provider?.protocol ?? 'openai')
  const [maxTokens, setMaxTokens] = useState(String(provider?.maxTokens ?? 16384))
  const [temperature, setTemperature] = useState(String(provider?.temperature ?? 1.0))
  const [topP, setTopP] = useState(provider?.topP !== undefined ? String(provider.topP) : '')
  const [enableThinking, setEnableThinking] = useState(provider?.enableThinking ?? false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrors([])

    const data: Omit<LLMProvider, 'id'> = {
      name: name.trim(),
      apiKey: apiKey.trim(),
      baseURL: baseURL.trim(),
      model: model.trim(),
      protocol,
      maxTokens: parseInt(maxTokens, 10) || 16384,
      temperature: parseFloat(temperature) || 1.0,
      topP: topP !== '' ? parseFloat(topP) : undefined,
      enableThinking,
    }

    const validationErrors = validateProvider(data)
    if (validationErrors.length > 0) {
      setErrors(validationErrors)
      return
    }

    setSaving(true)
    await onSave(data, provider?.id)
    setSaving(false)
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center" onClick={onClose}>
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />

      {/* Modal */}
      <div
        className="relative w-[520px] max-h-[85vh] overflow-y-auto bg-[#1e1e2e] rounded-2xl border border-[#313244] shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 bg-[#1e1e2e] px-6 pt-5 pb-4 border-b border-[#313244]">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold text-[#cdd6f4]">
              {isEdit ? '编辑供应商' : '添加供应商'}
            </h3>
            <button
              onClick={onClose}
              className="w-8 h-8 flex items-center justify-center rounded-lg text-[#6e6e8a] hover:text-[#cdd6f4] hover:bg-[#313244] transition-colors"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-4 h-4">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="px-6 py-5 space-y-4">
          {/* Validation errors */}
          {errors.length > 0 && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm space-y-1">
              {errors.map((err, i) => <p key={i}>{err}</p>)}
            </div>
          )}

          {/* Name */}
          <div>
            <label className={labelClass}>名称</label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="如：DeepSeek V3"
              className={inputClass}
            />
          </div>

          {/* Protocol */}
          <div>
            <label className={labelClass}>协议类型</label>
            <select
              value={protocol}
              onChange={e => setProtocol(e.target.value as 'openai' | 'anthropic' | 'custom')}
              className={inputClass}
            >
              <option value="openai">OpenAI 兼容</option>
              <option value="anthropic">Anthropic</option>
              <option value="custom">自定义</option>
            </select>
          </div>

          {/* Base URL */}
          <div>
            <label className={labelClass}>Base URL</label>
            <input
              type="text"
              value={baseURL}
              onChange={e => setBaseURL(e.target.value)}
              placeholder="https://api.example.com/v1"
              className={inputClass}
            />
          </div>

          {/* Model */}
          <div>
            <label className={labelClass}>模型名称</label>
            <input
              type="text"
              value={model}
              onChange={e => setModel(e.target.value)}
              placeholder="如：deepseek-chat"
              className={inputClass}
            />
          </div>

          {/* API Key */}
          <div>
            <label className={labelClass}>API Key</label>
            <input
              type="password"
              value={apiKey}
              onChange={e => setApiKey(e.target.value)}
              placeholder="sk-..."
              className={inputClass}
            />
          </div>

          {/* Advanced toggle */}
          <button
            type="button"
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="text-xs text-[#6e6e8a] hover:text-[#cba6f7] transition-colors flex items-center gap-1"
          >
            <svg
              viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              className={`w-3 h-3 transition-transform ${showAdvanced ? 'rotate-90' : ''}`}
            >
              <path d="M9 18l6-6-6-6" />
            </svg>
            高级选项
          </button>

          {showAdvanced && (
            <div className="space-y-4 pl-2 border-l-2 border-[#313244]">
              {/* Max Tokens */}
              <div>
                <label className={labelClass}>Max Tokens (1-128000)</label>
                <input
                  type="number"
                  value={maxTokens}
                  onChange={e => setMaxTokens(e.target.value)}
                  min={1}
                  max={128000}
                  className={inputClass}
                />
              </div>

              {/* Temperature */}
              <div>
                <label className={labelClass}>Temperature (0-2)</label>
                <input
                  type="number"
                  value={temperature}
                  onChange={e => setTemperature(e.target.value)}
                  min={0}
                  max={2}
                  step={0.1}
                  className={inputClass}
                />
              </div>

              {/* Top P */}
              <div>
                <label className={labelClass}>Top P (0-1，可选)</label>
                <input
                  type="number"
                  value={topP}
                  onChange={e => setTopP(e.target.value)}
                  min={0}
                  max={1}
                  step={0.05}
                  placeholder="留空使用默认值"
                  className={inputClass}
                />
              </div>

              {/* Enable Thinking */}
              <div className="flex items-center gap-3">
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableThinking}
                    onChange={e => setEnableThinking(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-9 h-5 bg-[#313244] peer-checked:bg-[#cba6f7] rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all" />
                </label>
                <span className="text-sm text-[#cdd6f4]">启用扩展思考</span>
              </div>
            </div>
          )}

          {/* Footer */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#313244]">
            <button type="button" onClick={onClose} className={btnSecondary}>
              取消
            </button>
            <button type="submit" disabled={saving} className={btnPrimary}>
              {saving ? '保存中...' : isEdit ? '保存修改' : '添加'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ===========================================================================
// ScenarioConfig
// ===========================================================================
function ScenarioConfig({
  providers,
  scenarios,
  onChange,
}: {
  providers: LLMProvider[]
  scenarios: LLMScenarios
  onChange: (scenario: keyof LLMScenarios, providerId: string) => void
}) {
  const scenarioKeys = Object.keys(SCENARIO_META) as (keyof LLMScenarios)[]

  return (
    <section>
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-[#6e6e8a] uppercase tracking-wide">场景配置</h3>
        <p className="text-xs text-[#6e6e8a] mt-1">为不同使用场景选择最合适的模型</p>
      </div>

      <div className="space-y-3">
        {scenarioKeys.map(key => {
          const meta = SCENARIO_META[key]
          const currentId = scenarios[key]

          return (
            <div
              key={key}
              className="p-4 rounded-xl bg-[#181825] border border-[#313244]"
            >
              <div className="flex items-start gap-3">
                {/* Icon */}
                <div className="w-9 h-9 rounded-lg bg-[#cba6f7]/10 border border-[#cba6f7]/20 flex items-center justify-center flex-shrink-0 mt-0.5">
                  <svg viewBox="0 0 24 24" fill="none" stroke="#cba6f7" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="w-4.5 h-4.5">
                    <path d={meta.icon} />
                  </svg>
                </div>

                {/* Info + selector */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-4 mb-1">
                    <span className="text-[#cdd6f4] font-medium text-sm">{meta.label}</span>
                    <select
                      value={currentId}
                      onChange={e => onChange(key, e.target.value)}
                      className="bg-[#1e1e2e] text-[#cdd6f4] rounded-lg px-3 py-1.5 text-xs border border-[#313244] outline-none focus:ring-2 focus:ring-[#cba6f7] min-w-[160px]"
                    >
                      <option value="">未配置</option>
                      {providers.map(p => (
                        <option key={p.id} value={p.id}>{p.name} ({p.model})</option>
                      ))}
                    </select>
                  </div>
                  <p className="text-xs text-[#6e6e8a] leading-relaxed">{meta.description}</p>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
