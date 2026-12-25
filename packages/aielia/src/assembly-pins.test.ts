import { describe, it, expect } from 'vitest'
import type { ILLMClient } from '@buildaharness/runtime'
import { DEFAULT_CONFIG, type AssistantConfig } from './config.js'
import { buildAssistantOptions, CLI_FEATURES, DESKTOP_FEATURES, WEB_FEATURES, type AssistantFeatures } from './assistant-options.js'
import { formatDoctorReport, type DoctorCheck } from './cli-session.js'
import { redactUrlCredentials } from '@buildaharness/runtime'
import { AIELIA_IDENTITY } from './config-identity.js'

// Pins taken from the code before app_assembly, doctor and redaction became shared parts. They must pass unchanged after.

const llmClient = {} as ILLMClient
const platform = { llmClient, workspaceRoot: '/ws' }
const sets: Record<string, [AssistantConfig, AssistantFeatures]> = {
  'default cli': [DEFAULT_CONFIG, CLI_FEATURES],
  'default desktop': [DEFAULT_CONFIG, DESKTOP_FEATURES],
  'limits web': [{ ...DEFAULT_CONFIG, llmBackend: 'openai', sessionCallLimit: 3, activeProject: 'p', goalGraphSuggestMode: 'disabled' } as AssistantConfig, WEB_FEATURES],
  'no features': [{ ...DEFAULT_CONFIG, sessionCostLimitUsd: 1 } as AssistantConfig, { spendCap: false, ambiguityGuard: false, activeProject: false, consolidateOnNewSession: false, limitsInSettings: false }],
}

describe('pinned: buildAssistantOptions values', () => {
  it('passes the same options for sample configs', () => {
    const out = Object.fromEntries(Object.entries(sets).map(([n, [c, f]]) => [n, buildAssistantOptions(c, { ...platform, features: f })]))
    expect(JSON.parse(JSON.stringify(out))).toMatchInlineSnapshot(`
      {
        "default cli": {
          "activeProject": "/ws",
          "consolidateOnNewSession": true,
          "dangerouslySkipPermissions": false,
          "goalGraphSuggestMode": "enabled",
          "llmClient": {},
          "model": "claude-sonnet-5",
        },
        "default desktop": {
          "activeProject": "/ws",
          "dangerouslySkipPermissions": false,
          "goalGraphSuggestMode": "enabled",
          "llmClient": {},
          "model": "claude-sonnet-5",
        },
        "limits web": {
          "activeProject": "p",
          "dangerouslySkipPermissions": false,
          "goalGraphSuggestMode": "disabled",
          "llmClient": {},
          "model": "gpt-5-mini",
          "spendCap": {
            "raiseIn": "settings",
            "sessionCallLimit": 3,
          },
        },
        "no features": {
          "dangerouslySkipPermissions": false,
          "goalGraphSuggestMode": "enabled",
          "llmClient": {},
          "model": "claude-sonnet-5",
        },
      }
    `)
  })
  it('omits undefined keys and keeps the platform objects by identity', () => {
    const memory = {} as never
    const o = buildAssistantOptions(DEFAULT_CONFIG, { ...platform, memory, features: CLI_FEATURES })
    expect(o.memory).toBe(memory)
    expect('fileTools' in o).toBe(false)
  })
})

describe('pinned: doctor report text', () => {
  const checks: DoctorCheck[] = [
    { label: 'proxy reachable (http://localhost:8787/health)', ok: true },
    { label: 'claude binary (claude)', ok: false, detail: 'not found' },
    { label: 'workspace root exists (/ws)', ok: false },
    { label: 'data dir writable (/d)', ok: true, detail: 'ignored when ok' },
  ]
  it('renders the list', () => {
    expect(formatDoctorReport(checks)).toMatchInlineSnapshot(`
      "  ✓ proxy reachable (http://localhost:8787/health)
        ✗ claude binary (claude) — not found
        ✗ workspace root exists (/ws)
        ✓ data dir writable (/d)"
    `)
    expect(formatDoctorReport([])).toBe('')
  })
})

describe('pinned: redaction', () => {
  const table = ['http://u:pw@localhost:8787', 'https://h/p?key=abc&x=1', 'https://h/p?key=a%20b', 'http://localhost:8787', 'not a url', 'sk-ant-abc123', '', 'https://:tok@h/', 'ftp://user@h/x#frag', 'https://h/?a=***']
  it('masks credentials and query values, leaves the rest', () => {
    expect(table.map(redactUrlCredentials)).toMatchInlineSnapshot(`
      [
        "http://***:***@localhost:8787/",
        "https://h/p?key=***&x=***",
        "https://h/p?key=***",
        "http://localhost:8787",
        "not a url",
        "sk-ant-abc123",
        "",
        "https://:***@h/",
        "ftp://***@h/x#frag",
        "https://h/?a=***",
      ]
    `)
  })
})

describe('pinned: identity', () => {
  it('keeps the legacy names', () => {
    expect({ ...AIELIA_IDENTITY, version: 'x' }).toMatchInlineSnapshot(`
      {
        "envPrefix": "ASSISTANT",
        "homepage": "https://myaielia.com",
        "id": "aielia",
        "legacy": {
          "dataDirName": "personal-assistant",
          "storageNamespace": "personal-assistant",
        },
        "name": "Aielia",
        "version": "x",
      }
    `)
  })
})

describe('shared doctor part agrees with the CLI formatter', () => {
  it('renders the same text for results without warnings', async () => {
    const { formatDoctorReport: shared } = await import('@buildaharness/runtime')
    const checks: DoctorCheck[] = [{ label: 'a', ok: true }, { label: 'b', ok: false, detail: 'x' }, { label: 'c', ok: false }, { label: 'd', ok: true, detail: 'hidden' }]
    expect(shared(checks)).toBe(formatDoctorReport(checks))
  })
})
