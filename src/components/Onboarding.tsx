import { useState } from 'react'
import { useIPC } from '../hooks/useIPC'

interface Props {
  onComplete: (kbPath: string) => void
}

// Preset templates for common providers (not a stored list — just UX defaults)
const PRESETS = [
  { id: 'openai', name: 'OpenAI', protocol: 'openai' as const, baseURL: 'https://api.openai.com/v1', model: 'gpt-4o' },
  { id: 'anthropic', name: 'Anthropic (Claude)', protocol: 'anthropic' as const, baseURL: '', model: 'claude-sonnet-4-6' },
  { id: 'deepseek', name: 'DeepSeek', protocol: 'openai' as const, baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { id: 'qwen', name: '通义千问 (Alibaba)', protocol: 'openai' as const, baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-max' },
  { id: 'google', name: 'Google (Gemini)', protocol: 'openai' as const, baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-pro' },
  { id: 'custom', name: '自定义 (Custom)', protocol: 'openai' as const, baseURL: '', model: '' },
]

export default function Onboarding({ onComplete }: Props) {
  const [step, setStep] = useState(0)

  // LLM config — derived from selected preset
  const [presetId, setPresetId] = useState('openai')
  const [baseURL, setBaseURL] = useState('https://api.openai.com/v1')
  const [model, setModel] = useState('gpt-4o')
  const [protocol, setProtocol] = useState<'openai' | 'anthropic' | 'custom'>('openai')
  const [apiKey, setApiKey] = useState('')

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null)

  const ipc = useIPC()

  const handlePresetChange = (id: string) => {
    setPresetId(id)
    setTestResult(null)
    const p = PRESETS.find(pr => pr.id === id)
    if (p) {
      setBaseURL(p.baseURL)
      setModel(p.model)
      setProtocol(p.protocol)
    }
  }

  const handleSaveLLM = async () => {
    if (!apiKey.trim()) return
    await ipc.saveSettings({
      llm: {
        provider: protocol === 'anthropic' ? 'anthropic' : 'openai',
        apiKey: apiKey.trim(),
        baseURL: protocol === 'anthropic' ? '' : baseURL.trim(),
        model: model.trim() || 'gpt-4o',
      },
    })
  }

  const handleNext = async () => {
    if (step === 1 && apiKey.trim()) {
      await handleSaveLLM()
    }
    setStep(step + 1)
  }

  const handleSkip = () => {
    setStep(step + 1)
  }

  const handleSelectDir = async (loadSamples = false) => {
    setLoading(true)
    setError(null)
    try {
      const path = await ipc.selectKBPath()
      if (path) {
        await handleSaveLLM()
        await ipc.initKB(path)
        await ipc.setKBPath(path)
        if (loadSamples) {
          await ipc.loadSamples(path)
        }
        onComplete(path)
      }
    } catch (err) {
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="h-screen flex items-center justify-center bg-[#1e1e2e]">
      <div className="w-[440px]">

        {/* Progress line */}
        <div className="h-0.5 bg-[#313244] rounded-full mb-10 overflow-hidden">
          <div className="h-full bg-[#cba6f7] transition-all duration-500 ease-out" style={{ width: `${((step + 1) / 3) * 100}%` }} />
        </div>

        {/* Step 0: Welcome */}
        {step === 0 && (
          <div className="text-center">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#cba6f7]/20 to-[#cba6f7]/5 border border-[#cba6f7]/20 flex items-center justify-center mx-auto mb-6">
              <svg viewBox="0 0 24 24" fill="none" stroke="#cba6f7" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="w-7 h-7">
                <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
              </svg>
            </div>
            <h1 className="text-2xl font-bold text-[#cdd6f4] mb-3 tracking-tight">欢迎使用 KnowCompile</h1>
            <p className="text-[#6e6e8a] leading-relaxed mb-8 text-sm">
              知识的<span className="text-[#cba6f7]">编译器</span>，把资料编译成你的第二大脑
            </p>
            <button
              onClick={handleNext}
              className="px-8 py-3 bg-[#cba6f7] text-[#1e1e2e] rounded-xl font-medium hover:opacity-90 transition-all text-sm"
            >
              开始使用
            </button>
          </div>
        )}

        {/* Step 1: LLM Config */}
        {step === 1 && (
          <div>
            <h2 className="text-xl font-semibold text-[#cdd6f4] mb-1">配置 AI 模型</h2>
            <p className="text-[#6e6e8a] text-sm mb-6">只需填写 API Key，其他选填。</p>

            <div className="space-y-4">
              {/* Provider preset dropdown */}
              <div>
                <label className="text-xs text-[#6e6e8a] mb-1.5 block">模型服务商</label>
                <select
                  value={presetId}
                  onChange={(e) => handlePresetChange(e.target.value)}
                  className="w-full bg-[#181825] text-[#cdd6f4] rounded-xl px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#cba6f7] border border-[#313244]"
                >
                  {PRESETS.map(p => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>

              {/* Base URL (hidden for Anthropic) */}
              {protocol !== 'anthropic' && (
                <div>
                  <label className="text-xs text-[#6e6e8a] mb-1.5 block">API 地址</label>
                  <input
                    type="text"
                    value={baseURL}
                    onChange={(e) => setBaseURL(e.target.value)}
                    placeholder="https://api.example.com/v1"
                    className="w-full bg-[#181825] text-[#cdd6f4] rounded-xl px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#cba6f7] border border-[#313244] placeholder:text-[#3a3a4a]"
                  />
                </div>
              )}

              {/* Model */}
              <div>
                <label className="text-xs text-[#6e6e8a] mb-1.5 block">模型</label>
                <input
                  type="text"
                  value={model}
                  onChange={(e) => { setModel(e.target.value); setTestResult(null) }}
                  placeholder="如 gpt-4o"
                  className="w-full bg-[#181825] text-[#cdd6f4] rounded-xl px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#cba6f7] border border-[#313244] placeholder:text-[#3a3a4a]"
                />
              </div>

              {/* API Key */}
              <div>
                <label className="text-xs text-[#6e6e8a] mb-1.5 block">API Key</label>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => { setApiKey(e.target.value); setTestResult(null) }}
                  placeholder="sk-..."
                  className="w-full bg-[#181825] text-[#cdd6f4] rounded-xl px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-[#cba6f7] border border-[#313244] placeholder:text-[#3a3a4a]"
                />
              </div>
            </div>

            {/* Test connection */}
            <div className="mt-4">
              <button
                onClick={async () => {
                  if (!apiKey.trim() || !model.trim()) {
                    setTestResult({ success: false, message: '请先填写 API Key 和模型名称' })
                    return
                  }
                  setTesting(true)
                  setTestResult(null)
                  const r = await ipc.testLLM({
                    provider: protocol === 'anthropic' ? 'anthropic' : 'openai',
                    apiKey: apiKey.trim(),
                    baseURL: protocol === 'anthropic' ? '' : baseURL.trim(),
                    model: model.trim(),
                  })
                  setTestResult(r)
                  setTesting(false)
                }}
                disabled={testing}
                className="px-4 py-2 bg-[#313244] text-[#cdd6f4] rounded-lg text-sm hover:bg-[#3a3a4a] disabled:opacity-50 transition-colors"
              >
                {testing ? '测试中...' : '测试连接'}
              </button>
              {testResult && (
                <span className={`ml-3 text-sm ${testResult.success ? 'text-[#4ade80]' : 'text-red-400'}`}>
                  {testResult.message}
                </span>
              )}
            </div>

            <div className="flex gap-3 mt-6">
              <button
                onClick={() => setStep(0)}
                className="px-6 py-2.5 bg-[#181825] text-[#6e6e8a] rounded-xl text-sm hover:text-[#cdd6f4] hover:bg-[#252535] transition-all border border-[#313244]"
              >
                上一步
              </button>
              <button
                onClick={handleSkip}
                className="px-6 py-2.5 text-[#6e6e8a] rounded-xl text-sm hover:text-[#cdd6f4] transition-colors"
              >
                跳过，稍后配置
              </button>
              <button
                onClick={handleNext}
                className="px-6 py-2.5 bg-[#cba6f7] text-[#1e1e2e] rounded-xl text-sm font-medium hover:opacity-90 disabled:opacity-50 transition-all ml-auto"
              >
                下一步
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Select KB Directory */}
        {step === 2 && (
          <div className="text-center">
            <div className="w-14 h-14 rounded-2xl bg-[#181825] border border-[#313244] flex items-center justify-center mx-auto mb-5">
              <svg viewBox="0 0 24 24" fill="none" stroke="#6e6e8a" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="w-7 h-7">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
              </svg>
            </div>
            <h2 className="text-xl font-semibold text-[#cdd6f4] mb-2">选择知识库目录</h2>
            <p className="text-[#6e6e8a] text-sm mb-6">
              选择一个空文件夹作为知识库存储位置
            </p>

            <div className="space-y-3">
              <button
                onClick={() => handleSelectDir(false)}
                disabled={loading}
                className="w-full px-6 py-3 bg-[#cba6f7] text-[#1e1e2e] rounded-xl font-medium hover:opacity-90 disabled:opacity-50 transition-all text-sm"
              >
                {loading ? '初始化中...' : '选择目录'}
              </button>
              <button
                onClick={() => handleSelectDir(true)}
                disabled={loading}
                className="w-full px-6 py-3 bg-[#252535] text-[#cdd6f4] rounded-xl hover:bg-[#2a2a3e] disabled:opacity-50 transition-all text-sm border border-[#313244]"
              >
                加载示例数据并开始
              </button>
            </div>

            {error && (
              <p className="mt-4 text-sm text-red-400 bg-red-400/10 rounded-xl px-4 py-2">{error}</p>
            )}

            <button
              onClick={() => setStep(1)}
              className="mt-6 px-6 py-2.5 bg-[#181825] text-[#6e6e8a] rounded-xl text-sm hover:text-[#cdd6f4] hover:bg-[#252535] transition-all border border-[#313244]"
              disabled={loading}
            >
              上一步
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
