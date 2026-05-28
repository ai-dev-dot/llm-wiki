// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '../test-utils/render'
import LLMManager from './LLMManager'
import type { LLMConfig } from '../../electron/llm-store'

// ---------------------------------------------------------------------------
// Helper: configure window.electronAPI.invoke to return LLM config data
// ---------------------------------------------------------------------------
function mockInvokeWithConfig(config: LLMConfig | null = null) {
  const defaultConfig: LLMConfig = {
    providers: [],
    scenarios: { compile: '', qa: '', review: '' },
  }
  const cfg = config ?? defaultConfig

  ;(window.electronAPI.invoke as ReturnType<typeof vi.fn>).mockImplementation(
    (channel: string, ...args: unknown[]) => {
      switch (channel) {
        case 'llm:get-config':
          return Promise.resolve(cfg)
        case 'llm:add-provider':
          return Promise.resolve({
            success: true,
            provider: {
              id: 'new-provider-1',
              name: args[0]?.name ?? 'New Provider',
              apiKey: 'sk-test',
              baseURL: 'https://api.test.com/v1',
              model: 'test-model',
              protocol: 'openai',
              maxTokens: 16384,
              temperature: 1.0,
            },
          })
        case 'llm:update-provider':
          return Promise.resolve({ success: true })
        case 'llm:delete-provider':
          return Promise.resolve({ success: true })
        case 'llm:test-connection':
          return Promise.resolve({ success: true, message: '连接成功' })
        case 'llm:update-scenarios':
          return Promise.resolve({ success: true })
        default:
          return Promise.resolve(undefined)
      }
    },
  )
}

// ---------------------------------------------------------------------------
// Sample provider for tests
// ---------------------------------------------------------------------------
const sampleProvider = {
  id: 'provider-1',
  name: 'DeepSeek V3',
  apiKey: 'sk-test-key',
  baseURL: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  protocol: 'openai' as const,
  maxTokens: 16384,
  temperature: 1.0,
}

const sampleConfig: LLMConfig = {
  providers: [sampleProvider],
  scenarios: { compile: 'provider-1', qa: '', review: '' },
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('LLMManager', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    mockInvokeWithConfig()
  })

  // -- Loading & basic render --

  it('should render provider list section after loading', async () => {
    render(<LLMManager />)
    await waitFor(() => {
      expect(screen.getByText('模型供应商')).toBeDefined()
    })
  })

  it('should render scenario config section', async () => {
    render(<LLMManager />)
    await waitFor(() => {
      expect(screen.getByText('场景配置')).toBeDefined()
    })
  })

  it('should show empty state when no providers configured', async () => {
    render(<LLMManager />)
    await waitFor(() => {
      expect(screen.getByText('尚未配置任何模型供应商')).toBeDefined()
    })
  })

  // -- Provider list with data --

  it('should render provider cards when providers exist', async () => {
    mockInvokeWithConfig(sampleConfig)
    render(<LLMManager />)
    await waitFor(() => {
      expect(screen.getByText('DeepSeek V3')).toBeDefined()
      // model appears in provider card + scenario selects, use getAllByText
      const modelEls = screen.getAllByText(/deepseek-chat/)
      expect(modelEls.length).toBeGreaterThanOrEqual(1)
    })
  })

  // -- Add form --

  it('should open add form when clicking add button', async () => {
    mockInvokeWithConfig(sampleConfig)
    render(<LLMManager />)
    await waitFor(() => {
      expect(screen.getByText('DeepSeek V3')).toBeDefined()
    })

    // Click the add button in the header area
    fireEvent.click(screen.getByText('+ 添加供应商'))
    // The form modal title should appear
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '添加供应商' })).toBeDefined()
    })
  })

  it('should close add form when clicking cancel', async () => {
    mockInvokeWithConfig(sampleConfig)
    render(<LLMManager />)
    await waitFor(() => {
      expect(screen.getByText('DeepSeek V3')).toBeDefined()
    })

    fireEvent.click(screen.getByText('+ 添加供应商'))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '添加供应商' })).toBeDefined()
    })

    fireEvent.click(screen.getByText('取消'))
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '添加供应商' })).toBeNull()
    })
  })

  // -- Edit form --

  it('should open edit form when clicking edit button', async () => {
    mockInvokeWithConfig(sampleConfig)
    render(<LLMManager />)
    await waitFor(() => {
      expect(screen.getByText('DeepSeek V3')).toBeDefined()
    })

    const editButtons = screen.getAllByText('编辑')
    fireEvent.click(editButtons[0])
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '编辑供应商' })).toBeDefined()
    })
  })

  // -- Test connection --

  it('should call test connection when clicking test button', async () => {
    mockInvokeWithConfig(sampleConfig)
    render(<LLMManager />)
    await waitFor(() => {
      expect(screen.getByText('DeepSeek V3')).toBeDefined()
    })

    const testButtons = screen.getAllByText('测试')
    fireEvent.click(testButtons[0])

    await waitFor(() => {
      expect(window.electronAPI.invoke).toHaveBeenCalledWith(
        'llm:test-connection',
        expect.objectContaining({ id: 'provider-1' }),
      )
    })
  })

  // -- Scenario config --

  it('should render scenario selectors for compile, qa, review', async () => {
    mockInvokeWithConfig(sampleConfig)
    render(<LLMManager />)
    await waitFor(() => {
      expect(screen.getByText('编译')).toBeDefined()
      expect(screen.getByText('问答')).toBeDefined()
      expect(screen.getByText('审查')).toBeDefined()
    })
  })

  it('should have scenario select with provider options', async () => {
    mockInvokeWithConfig(sampleConfig)
    render(<LLMManager />)
    await waitFor(() => {
      const selects = screen.getAllByRole('combobox')
      // 3 scenario selectors
      expect(selects.length).toBeGreaterThanOrEqual(3)
    })
  })

  // -- Toast notifications --

  it('should show success toast after test connection succeeds', async () => {
    mockInvokeWithConfig(sampleConfig)
    render(<LLMManager />)
    await waitFor(() => {
      expect(screen.getByText('DeepSeek V3')).toBeDefined()
    })

    const testButtons = screen.getAllByText('测试')
    fireEvent.click(testButtons[0])

    await waitFor(() => {
      expect(screen.getByText('连接成功')).toBeDefined()
    })
  })

  // -- Form validation --

  it('should show validation errors when submitting empty form', async () => {
    mockInvokeWithConfig(sampleConfig)
    render(<LLMManager />)
    await waitFor(() => {
      expect(screen.getByText('DeepSeek V3')).toBeDefined()
    })

    // Open add form
    fireEvent.click(screen.getByText('+ 添加供应商'))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '添加供应商' })).toBeDefined()
    })

    // Submit without filling anything — click the "添加" submit button in the form footer
    const submitButtons = screen.getAllByText('添加')
    // The last one is the form submit button
    fireEvent.click(submitButtons[submitButtons.length - 1])

    await waitFor(() => {
      expect(screen.getByText('名称不能为空')).toBeDefined()
      expect(screen.getByText('API Key 不能为空')).toBeDefined()
      expect(screen.getByText('Base URL 不能为空')).toBeDefined()
      expect(screen.getByText('模型名称不能为空')).toBeDefined()
    })
  })

  // -- Delete --

  it('should call delete provider when confirmed', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    mockInvokeWithConfig(sampleConfig)

    render(<LLMManager />)
    await waitFor(() => {
      expect(screen.getByText('DeepSeek V3')).toBeDefined()
    })

    const deleteButtons = screen.getAllByText('删除')
    fireEvent.click(deleteButtons[0])

    await waitFor(() => {
      expect(window.electronAPI.invoke).toHaveBeenCalledWith(
        'llm:delete-provider',
        'provider-1',
      )
    })
  })

  it('should not call delete provider when cancelled', async () => {
    mockInvokeWithConfig(sampleConfig)
    ;(window as any).confirm = vi.fn().mockReturnValue(false)

    render(<LLMManager />)
    await waitFor(() => {
      expect(screen.getByText('DeepSeek V3')).toBeDefined()
    })

    // Record invoke calls before clicking delete
    const callsBefore = (window.electronAPI.invoke as ReturnType<typeof vi.fn>).mock.calls.length

    const deleteButtons = screen.getAllByText('删除')
    fireEvent.click(deleteButtons[0])

    // Wait briefly then check no new delete-provider calls were made
    await new Promise(r => setTimeout(r, 100))
    const callsAfter = (window.electronAPI.invoke as ReturnType<typeof vi.fn>).mock.calls
    const newDeleteCalls = callsAfter.slice(callsBefore)
      .filter(([ch]: [string]) => ch === 'llm:delete-provider')
    expect(newDeleteCalls).toHaveLength(0)
  })

  // -- onSaved callback --

  it('should call onSaved after adding a provider', async () => {
    const onSaved = vi.fn()
    mockInvokeWithConfig(sampleConfig)
    render(<LLMManager onSaved={onSaved} />)

    await waitFor(() => {
      expect(screen.getByText('DeepSeek V3')).toBeDefined()
    })

    // Open add form
    fireEvent.click(screen.getByText('+ 添加供应商'))
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: '添加供应商' })).toBeDefined()
    })

    // Fill in required fields using placeholder text (labels lack htmlFor)
    fireEvent.change(screen.getByPlaceholderText('如：DeepSeek V3'), { target: { value: 'New Provider' } })
    fireEvent.change(screen.getByPlaceholderText('https://api.example.com/v1'), { target: { value: 'https://api.new.com/v1' } })
    fireEvent.change(screen.getByPlaceholderText('如：deepseek-chat'), { target: { value: 'new-model' } })
    fireEvent.change(screen.getByPlaceholderText('sk-...'), { target: { value: 'sk-new' } })

    // Submit
    const submitButtons = screen.getAllByText('添加')
    fireEvent.click(submitButtons[submitButtons.length - 1])

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled()
    })
  })
})
