import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DEFAULT_CONFIG, type AssistantConfig } from '@buildaharness/aielia'
import { ANTHROPIC_DEFAULT_MODEL, OPENAI_DEFAULT_MODEL } from '@buildaharness/runtime'
import { SettingsScreen } from './SettingsScreen'
import { DialogProvider } from '../shared-ui/dialogs'
import { OPENROUTER_DEFAULT_MODEL } from '@buildaharness/runtime'

function renderSettings(overrides: Partial<React.ComponentProps<typeof SettingsScreen>> = {}) {
  const onSave = vi.fn(async () => {})
  const onCancel = vi.fn()
  const result = render(
    <SettingsScreen
      config={DEFAULT_CONFIG}
      overriddenKeys={new Set()}
      isDesktop={false}
      apiKeyMigrationNotice={false}
      busy={false}
      onSave={onSave}
      onCancel={onCancel}
      transcriptLength={0}
      memorySummary={null}
      healthChecks={null}
      {...overrides}
    />,
    // Delete all asks through the page's dialogs.
    { wrapper: DialogProvider },
  )
  return { onSave, onCancel, ...result }
}

describe('SettingsScreen', () => {
  it('says a change is not saved when it is shown again after the screen was left another way', async () => {
    const first = renderSettings()
    expect(screen.queryByText('Not saved yet')).toBeNull()
    await userEvent.click(screen.getByRole('checkbox', { name: /Search the web/i }))
    first.unmount()
    renderSettings()
    expect(screen.getByRole('checkbox', { name: /Search the web/i })).toBeChecked()
    expect(screen.getByText('Not saved yet')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  })

  it('renders the currently resolved config values on open', () => {
    renderSettings({ config: { ...DEFAULT_CONFIG, proxyUrl: 'http://example:1234' } })
    expect(screen.getByDisplayValue('http://example:1234')).toBeInTheDocument()
  })

  it('shows the Provider section on the browser path', () => {
    renderSettings({ isDesktop: false })
    expect(screen.getByText('Provider')).toBeInTheDocument()
  })

  it('shows the Provider section on the desktop path too', () => {
    renderSettings({ isDesktop: true })
    expect(screen.getByText('Provider')).toBeInTheDocument()
  })

  it('never offers "Claude CLI" as a backend option, on the browser or desktop path', () => {
    const { unmount } = renderSettings({ isDesktop: false })
    expect(screen.queryByRole('option', { name: /Claude CLI/ })).not.toBeInTheDocument()
    unmount()

    renderSettings({ isDesktop: true })
    expect(screen.queryByRole('option', { name: /Claude CLI/ })).not.toBeInTheDocument()
  })

  it('shows "Claude CLI" read-only, not as a choice, when the env var set it', () => {
    renderSettings({
      isDesktop: true,
      config: { ...DEFAULT_CONFIG, llmBackend: 'claude-cli' },
      overriddenKeys: new Set(['llmBackend']),
    })
    expect(screen.getByLabelText('LLM backend')).toBeDisabled()
    expect(screen.getByLabelText('LLM backend')).toHaveValue('claude-cli')
    expect(screen.getByText(/ASSISTANT_LLM_BACKEND/)).toBeInTheDocument()
  })

  it('shows the Workspace section only on the desktop path', () => {
    const { rerender } = render(
      <SettingsScreen
        config={DEFAULT_CONFIG}
        overriddenKeys={new Set()}
        isDesktop={false}
        apiKeyMigrationNotice={false}
        busy={false}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        transcriptLength={0}
        memorySummary={null}
        healthChecks={null}
      />,
    )
    expect(screen.queryByText('Workspace')).not.toBeInTheDocument()
    rerender(
      <SettingsScreen
        config={DEFAULT_CONFIG}
        overriddenKeys={new Set()}
        isDesktop
        apiKeyMigrationNotice={false}
        busy={false}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        transcriptLength={0}
        memorySummary={null}
        healthChecks={null}
      />,
    )
    expect(screen.getByText('Workspace')).toBeInTheDocument()
  })

  it('shows the workspace folder the host is using, then a newly picked one', async () => {
    renderSettings({
      isDesktop: true,
      config: { ...DEFAULT_CONFIG, workspaceRoot: '/not/confirmed' },
      activeWorkspace: { root: '/dev/root', chosen: false },
      onPickWorkspaceDirectory: async () => '/picked/folder',
    })
    expect(screen.getByText('/dev/root (default)')).toBeInTheDocument()
    expect(screen.queryByText('/not/confirmed')).not.toBeInTheDocument()
    await userEvent.click(screen.getByText('Choose…'))
    expect(await screen.findByText('/picked/folder')).toBeInTheDocument()
  })

  it('shows the 30 s default shell timeout and a truthful approval-mode line', () => {
    renderSettings({ isDesktop: true, config: { ...DEFAULT_CONFIG, enableShell: true, shellTimeoutMs: undefined, dangerouslySkipPermissions: false } })
    expect(screen.getByDisplayValue('30000')).toBeInTheDocument()
    expect(screen.getByText(/Each command asks for your approval/)).toBeInTheDocument()
  })

  it('shows the plaintext warning (not the keychain one) for apiKey on the browser path', () => {
    renderSettings({ isDesktop: false, config: { ...DEFAULT_CONFIG, llmBackend: 'anthropic' } })
    expect(screen.getByText(/Stored in plain text on this device, not an OS keychain/)).toBeInTheDocument()
    expect(screen.queryByText(/Stored in your OS keychain/)).not.toBeInTheDocument()
  })

  it('shows the keychain warning (not the plaintext one) for apiKey on the desktop path', () => {
    renderSettings({ isDesktop: true, config: { ...DEFAULT_CONFIG, llmBackend: 'anthropic' } })
    expect(screen.getByText(/Stored in your OS keychain/)).toBeInTheDocument()
    expect(screen.queryByText(/Stored in plain text on this device, not an OS keychain/)).not.toBeInTheDocument()
  })

  it('shows the one-time migration notice only on desktop when apiKeyMigrationNotice is true', () => {
    const { unmount } = renderSettings({ isDesktop: true, apiKeyMigrationNotice: true, config: { ...DEFAULT_CONFIG, llmBackend: 'anthropic' } })
    expect(screen.getByText(/previously saved API key has been moved into your OS keychain/)).toBeInTheDocument()
    unmount()

    renderSettings({ isDesktop: true, apiKeyMigrationNotice: false, config: { ...DEFAULT_CONFIG, llmBackend: 'anthropic' } })
    expect(screen.queryByText(/previously saved API key has been moved into your OS keychain/)).not.toBeInTheDocument()
  })

  it('Brave API key field is hidden unless enableWeb is on', async () => {
    const user = userEvent.setup()
    renderSettings({ config: { ...DEFAULT_CONFIG, enableWeb: false } })
    expect(screen.queryByText(/Brave API key/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('checkbox', { name: /Enable web search/ }))
    expect(screen.getByText('Brave API key')).toBeInTheDocument()
  })

  it('has no Shell section in a browser tab, which cannot run commands', () => {
    renderSettings({ isDesktop: false })
    expect(screen.queryByText('Shell')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Enable shell commands')).not.toBeInTheDocument()
  })

  it('offers Delete all my data only when a handler is given (the browser), and calls it', async () => {
    const onDeleteAll = vi.fn()
    const { unmount } = renderSettings({ onDeleteAll })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Delete all my data' }))
    expect(onDeleteAll).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Delete everything' }))
    expect(onDeleteAll).toHaveBeenCalledTimes(1)
    unmount()
    renderSettings({})
    expect(screen.queryByRole('button', { name: 'Delete all my data' })).not.toBeInTheDocument()
  })

  it('opens Memory and Goals and downloads the conversation from Settings', async () => {
    const user = userEvent.setup()
    const onOpenMemory = vi.fn(); const onOpenGoals = vi.fn(); const onExport = vi.fn()
    renderSettings({ onOpenMemory, onOpenGoals, onExport, canExport: true })
    await user.click(screen.getByRole('button', { name: 'Review what Aielia remembers' }))
    await user.click(screen.getByRole('button', { name: 'Review goals for this session' }))
    await user.click(screen.getByRole('button', { name: 'Download this conversation' }))
    await user.click(screen.getByRole('menuitem', { name: 'Markdown (.md)' }))
    expect([onOpenMemory, onOpenGoals, onExport].map((f) => f.mock.calls.length)).toEqual([1, 1, 1])
  })

  it('explains the settings with hover hints', () => {
    renderSettings({ isDesktop: true })
    expect(screen.getByRole('img', { name: /Lets Aielia search the web/ })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: /Lets Aielia run terminal commands/ })).toBeInTheDocument()
  })

  it('an env-pinned field renders as a disabled input with a note', () => {
    renderSettings({ overriddenKeys: new Set<keyof AssistantConfig>(['proxyUrl']) })
    expect(screen.getByText(/pinned by/)).toBeInTheDocument()
    expect(screen.getByDisplayValue(DEFAULT_CONFIG.proxyUrl)).toBeDisabled()
  })

  it('Save calls onSave with only the changed keys and returns to chat view', async () => {
    const user = userEvent.setup()
    const { onSave } = renderSettings()
    const proxyInput = screen.getByDisplayValue(DEFAULT_CONFIG.proxyUrl)
    await user.clear(proxyInput)
    await user.type(proxyInput, 'http://changed:1')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith({ proxyUrl: 'http://changed:1' })
  })

  it('Limits: setting a cost limit, a call limit and the ambiguity guard saves just those keys; empty means no limit', async () => {
    const user = userEvent.setup()
    const { onSave } = renderSettings()
    await user.type(screen.getByLabelText('Session cost limit (USD)'), '2.5')
    await user.type(screen.getByLabelText('Session call limit'), '10')
    await user.selectOptions(screen.getByLabelText('Ambiguity guard'), 'enabled')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith({ sessionCostLimitUsd: 2.5, sessionCallLimit: 10, ambiguityGuardMode: 'enabled' })
  })

  it('Limits: an amount under a dollar is saved as typed, and what is not a number cannot be saved', async () => {
    const user = userEvent.setup()
    const { onSave } = renderSettings()
    const cost = screen.getByLabelText('Session cost limit (USD)')
    await user.type(cost, '0.05')
    expect(cost).toHaveValue('0.05')
    await user.type(screen.getByLabelText('Session call limit'), '1.5')
    expect(screen.getByLabelText('Session call limit')).toHaveValue('1.5')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(screen.getByText('Enter a whole number above 0, or leave it empty for no limit.')).toBeTruthy()
    expect(screen.getByText('To save, correct the session call limit.')).toBeTruthy()
    await user.clear(screen.getByLabelText('Session call limit'))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith({ sessionCostLimitUsd: 0.05 })
  })

  it('Limits: shows the saved limits, and the spend-cap status line when there is one', () => {
    renderSettings({ config: { ...DEFAULT_CONFIG, sessionCostLimitUsd: 3, sessionCallLimit: 7 }, spendCapLine: '$0.50 / $3.00 · 2 / 7 turns' })
    expect(screen.getByLabelText('Session cost limit (USD)')).toHaveValue('3')
    expect(screen.getByLabelText('Session call limit')).toHaveValue('7')
    expect(screen.getByText(/Spend cap: \$0.50/)).toBeInTheDocument()
  })

  it('offers no email settings: sending is CLI-only (D5)', () => {
    renderSettings({ isDesktop: true, config: { ...DEFAULT_CONFIG, enableEmail: true } })
    expect(screen.queryByText(/email|smtp|resend/i)).toBeNull()
  })

  it('stays usable while a turn is in flight: Back/Cancel work and Save is deferred, with a note', async () => {
    const user = userEvent.setup()
    const { onSave, onCancel } = renderSettings({ busy: true })
    expect(screen.getByText(/still replying/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save after reply' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: '← Back' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(2)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('shows the app version in Diagnostics only when the desktop shell provides one', () => {
    const { unmount } = renderSettings({ appVersion: '0.1.3' })
    expect(screen.getByText('Aielia 0.1.3')).toBeInTheDocument()
    unmount()
    renderSettings()
    expect(screen.queryByText(/^Aielia \d/)).toBeNull()
  })

  it('saves a chosen theme', async () => {
    const user = userEvent.setup()
    const { onSave } = renderSettings()
    expect(screen.getByRole('combobox', { name: 'Theme' })).toHaveValue('system')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Theme' }), 'light')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith({ theme: 'light' })
  })

  it('Cancel discards edits without calling onSave', async () => {
    const user = userEvent.setup()
    const { onSave, onCancel } = renderSettings()
    const proxyInput = screen.getByDisplayValue(DEFAULT_CONFIG.proxyUrl)
    await user.type(proxyInput, 'http://changed:1')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onSave).not.toHaveBeenCalled()
    expect(onCancel).toHaveBeenCalled()
  })

  describe('turning web search on', () => {
    it('picks the proxy route in a browser tab', async () => {
      const user = userEvent.setup()
      const { onSave } = renderSettings({ isDesktop: false, config: { ...DEFAULT_CONFIG, enableWeb: false, braveApiKey: 'b' } })
      await user.click(screen.getByRole('checkbox', { name: /Enable web search/ }))
      expect(screen.getByLabelText('Web backend')).toHaveValue('proxy')
      expect(screen.getByRole('button', { name: 'Test web search' })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /^Save/ }))
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ enableWeb: true, webBackend: 'proxy' }))
    })
  })

  describe('Web backend selection', () => {
    it('offers the Backend control only on the browser path', () => {
      const { unmount } = renderSettings({ isDesktop: false, config: { ...DEFAULT_CONFIG, enableWeb: true } })
      expect(screen.getByLabelText('Web backend')).toBeInTheDocument()
      unmount()

      renderSettings({ isDesktop: true, config: { ...DEFAULT_CONFIG, enableWeb: true } })
      expect(screen.queryByLabelText('Web backend')).not.toBeInTheDocument()
    })

    it('keeps showing the Brave API key field in proxy mode (sent fresh per request, not stored there)', async () => {
      const user = userEvent.setup()
      renderSettings({ isDesktop: false, config: { ...DEFAULT_CONFIG, enableWeb: true, braveApiKey: 'secret' } })
      expect(screen.getByText('Brave API key')).toBeInTheDocument()

      await user.selectOptions(screen.getByLabelText('Web backend'), 'proxy')
      expect(screen.getByText('Brave API key')).toBeInTheDocument()
      expect(screen.getByText(/route through the proxy/)).toBeInTheDocument()
      expect(screen.getByText(/never stored on the proxy/)).toBeInTheDocument()
    })

    it('shows the CORS caveat in direct mode on the browser path', () => {
      renderSettings({ isDesktop: false, config: { ...DEFAULT_CONFIG, enableWeb: true, webBackend: 'direct' } })
      expect(screen.getByText(/CORS-enabled for arbitrary origins/)).toBeInTheDocument()
    })

    it('still shows the Brave API key field on desktop regardless of webBackend', () => {
      renderSettings({ isDesktop: true, config: { ...DEFAULT_CONFIG, enableWeb: true, webBackend: 'proxy' } })
      expect(screen.getByText('Brave API key')).toBeInTheDocument()
    })
  })

  it('turning web search on without a Brave key shows a validation error and does not call onSave', async () => {
    const user = userEvent.setup()
    const { onSave } = renderSettings({ config: { ...DEFAULT_CONFIG, enableWeb: false } })
    await user.click(screen.getByLabelText(/Enable web search/i))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toHaveTextContent(/Web search needs a Brave API key/)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('an unrelated edit still saves when the build shipped with web search on and no Brave key (hosted /try)', async () => {
    const user = userEvent.setup()
    const { onSave } = renderSettings({ config: { ...DEFAULT_CONFIG, llmBackend: 'openrouter', apiKey: 'sk-or-v1-x', enableWeb: true } })
    await user.type(screen.getByPlaceholderText(OPENROUTER_DEFAULT_MODEL), 'deepseek/deepseek-v4-flash')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(onSave).toHaveBeenCalledWith({ model: 'deepseek/deepseek-v4-flash' })
  })

  describe('Provider backend selection', () => {
    it('shows Proxy URL/Auth token only for the "proxy" backend', async () => {
      const user = userEvent.setup()
      renderSettings()
      expect(screen.getByText('Proxy URL')).toBeInTheDocument()
      expect(screen.getByText('Auth token')).toBeInTheDocument()

      await user.selectOptions(screen.getByLabelText('LLM backend'), 'anthropic')
      expect(screen.queryByText('Proxy URL')).not.toBeInTheDocument()
      expect(screen.queryByText('Auth token')).not.toBeInTheDocument()
    })

    it.each(['anthropic', 'openai', 'openrouter'])('shows a masked API key field and a plaintext-storage warning for "%s"', async (backend) => {
      const user = userEvent.setup()
      renderSettings()
      await user.selectOptions(screen.getByLabelText('LLM backend'), backend)

      const apiKeyInput = screen.getByText('API key').closest('label')?.querySelector('input')
      expect(apiKeyInput).toHaveAttribute('type', 'password')
      expect(screen.getByText(/plain text on this device/)).toBeInTheDocument()
    })

    it('shows no Proxy URL/Auth token/API key fields for "claude-cli" — relies on the host session', async () => {
      renderSettings({ isDesktop: true, config: { ...DEFAULT_CONFIG, llmBackend: 'claude-cli' } })

      expect(screen.queryByText('Proxy URL')).not.toBeInTheDocument()
      expect(screen.queryByText('Auth token')).not.toBeInTheDocument()
      expect(screen.queryByText('API key')).not.toBeInTheDocument()
    })

    it('always shows the Model field, with a backend-specific placeholder', async () => {
      const user = userEvent.setup()
      renderSettings()
      expect(screen.getByPlaceholderText(ANTHROPIC_DEFAULT_MODEL)).toBeInTheDocument()

      await user.selectOptions(screen.getByLabelText('LLM backend'), 'openai')
      expect(screen.getByPlaceholderText(OPENAI_DEFAULT_MODEL)).toBeInTheDocument()
    })

    it("Save's changed-keys diff includes apiKey when switching to a direct backend", async () => {
      const user = userEvent.setup()
      const { onSave } = renderSettings()

      await user.selectOptions(screen.getByLabelText('LLM backend'), 'anthropic')
      await user.type(screen.getByText('API key').closest('label')!.querySelector('input')!, 'sk-ant-test')
      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(onSave).toHaveBeenCalledWith({ llmBackend: 'anthropic', apiKey: 'sk-ant-test' })
    })
  })

  describe('Diagnostics section', () => {
    it('shows "Loading…"/"Checking…" placeholders while memory/health data has not arrived yet', () => {
      renderSettings({ memorySummary: null, healthChecks: null })
      expect(screen.getByText('Loading…')).toBeInTheDocument()
      expect(screen.getByText('Checking…')).toBeInTheDocument()
    })

    it('renders memory summary once loaded', () => {
      renderSettings({
        memorySummary: {
          facts: [{ text: 'My name is Ali.', extractedAt: '2026-01-01T00:00:00.000Z', sourceTurn: 'turn:test', durable: true, source: 'user_asserted' }],
          reminders: [],
          pending: [],
          experience: { strategyWeights: {}, decompositions: [], recoverySequences: [] },
        },
      })
      expect(screen.getByText(/My name is Ali\./)).toBeInTheDocument()
    })

    it('renders session transcript length', () => {
      renderSettings({ transcriptLength: 4 })
      expect(screen.getByText(/4 messages this session/)).toBeInTheDocument()
    })

    it('renders health checks once loaded, including a failing one', () => {
      renderSettings({ healthChecks: [{ label: 'proxy reachable', ok: false, detail: 'timed out' }] })
      expect(screen.getByText(/proxy reachable — timed out/)).toBeInTheDocument()
    })

    it('renders usage/cost once a turn has completed', () => {
      renderSettings({
        lastTurnUsage: { inputTokens: 100, outputTokens: 50 },
        sessionUsage: { inputTokens: 100, outputTokens: 50 },
      })
      expect(screen.getAllByText(/100 in \/ 50 out tokens/)).toHaveLength(2)
    })
  })

  describe('Reasoning layers', () => {
    it('lists the switchable layers at their defaults and leaves the locked floor out', () => {
      renderSettings()
      expect(screen.getByRole('checkbox', { name: 'semantic_contradiction' })).toBeChecked()
      expect(screen.getByRole('checkbox', { name: 'decomposition_reframe' })).not.toBeChecked() // off by default since H1
      expect(screen.getByRole('checkbox', { name: 'semantic_compaction' })).toBeChecked() // on by default since H1
      expect(screen.getByRole('checkbox', { name: 'episodic_digest' })).toBeChecked() // on by default since H1
      expect(screen.getByRole('checkbox', { name: 'semantic_hypotheses' })).not.toBeChecked()
      expect(screen.queryByRole('checkbox', { name: 'approval_staging' })).not.toBeInTheDocument()
    })

    it('shows a floor layer with its caution and what follows it, but not approval staging', () => {
      renderSettings()
      expect(screen.getByRole('checkbox', { name: 'control_state' })).toBeChecked()
      expect(screen.getByText(/Caution: Off: the harness never blocks/)).toBeInTheDocument()
      expect(screen.getByText(/Also controls: diagnostics, hypothesis\./)).toBeInTheDocument()
      expect(screen.queryByRole('checkbox', { name: 'diagnostics' })).not.toBeInTheDocument()
    })

    it('keeps groups collapsed unless a layer in them was changed, is pinned or has an unmet need', () => {
      const { container } = renderSettings({ config: { ...DEFAULT_CONFIG, layers: { semantic_hypotheses: true } } })
      const open = Array.from(container.querySelectorAll<HTMLDetailsElement>('details.settings__layer-group')).map((d) => [d.querySelector('summary')!.textContent, d.open])
      expect(open).toEqual([
        [expect.stringContaining('Checks, on by default'), false],
        [expect.stringContaining('Other behaviours'), false],
        [expect.stringContaining('Off by default'), true],
        [expect.stringContaining('Safety floor'), false],
      ])
    })

    it('says when a switched-on layer needs one that is off', () => {
      renderSettings({ config: { ...DEFAULT_CONFIG, layers: { recall_tool: true, episodic_digest: false } } })
      expect(screen.getByText(/Needs episodic_digest, which is off/)).toBeInTheDocument()
    })

    it('updates the need note live when the layer it needs is toggled, including for a default-on layer', async () => {
      const user = userEvent.setup()
      renderSettings()
      expect(screen.queryByText(/Needs mandatory_verification/)).not.toBeInTheDocument()
      await user.click(screen.getByRole('checkbox', { name: 'mandatory_verification' }))
      expect(screen.getByText(/Needs mandatory_verification, which is off/)).toBeInTheDocument()
      await user.click(screen.getByRole('checkbox', { name: 'mandatory_verification' }))
      expect(screen.queryByText(/Needs mandatory_verification/)).not.toBeInTheDocument()
    })

    it('saves only the layers the user moved off their default', async () => {
      const user = userEvent.setup()
      const { onSave } = renderSettings()
      await user.click(screen.getByRole('checkbox', { name: 'semantic_hypotheses' }))
      await user.click(screen.getByRole('checkbox', { name: 'semantic_contradiction' }))
      await user.click(screen.getByRole('button', { name: 'Save' }))
      expect(onSave).toHaveBeenCalledWith({ layers: { semantic_hypotheses: true, semantic_contradiction: false } })
    })

    it('toggling back to the default removes the saved choice', async () => {
      const user = userEvent.setup()
      const { onSave } = renderSettings({ config: { ...DEFAULT_CONFIG, layers: { semantic_contradiction: false } } })
      await user.click(screen.getByRole('checkbox', { name: 'semantic_contradiction' }))
      await user.click(screen.getByRole('button', { name: 'Save' }))
      expect(onSave).toHaveBeenCalledWith({ layers: {} })
    })

    it('disables a layer whose flag is pinned outside Settings and says which', () => {
      renderSettings({ layerPins: new Set(['decomposition_reframe']) })
      expect(screen.getByRole('checkbox', { name: 'decomposition_reframe' })).toBeDisabled()
      expect(screen.getByText(/pinned by AUDIT_DECOMPOSITION/)).toBeInTheDocument()
    })
  })
})

describe('SettingsScreen: durable plans', () => {
  it('explains the choice, shows it off by default and saves turning it on', async () => {
    const user = userEvent.setup()
    const { onSave } = renderSettings()
    const select = screen.getByLabelText('Durable plans')
    expect(select).toHaveValue('legacy')
    expect(screen.getByText(/Durable plans are off by default/)).toBeInTheDocument()

    await user.selectOptions(select, 'gated')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith({ planMode: 'gated' })
  })

  it('is read-only when a build variable pins it', () => {
    renderSettings({ config: { ...DEFAULT_CONFIG, planMode: 'gated' }, overriddenKeys: new Set(['planMode']) })
    expect(screen.getByLabelText('Durable plans')).toBeDisabled()
  })
})

describe('SettingsScreen — how facts are kept', () => {
  it('is the current memory until the new one is chosen', async () => {
    const user = userEvent.setup()
    const { onSave } = renderSettings()
    const select = screen.getByLabelText('How facts are kept')
    expect(select).toHaveValue('classic')

    await user.selectOptions(select, 'package')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith({ memoryEngine: 'package' })
  })
})
