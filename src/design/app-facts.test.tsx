import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import partsFile from '@buildaharness/nodes/parts.json'
import type { PartCatalogue } from '@buildaharness/flow-spec/design'
import { buildAppFacts } from '../studio/app-facts'
import { StepInspector } from './StepInspector'
import { describeParts, type Draft } from './design-state'

afterEach(cleanup)
const parts = describeParts(partsFile as unknown as PartCatalogue)
// A cut-down copy of the Support Triage design: two actions, a folder, one model question and a spending cap.
const draft = {
 "design_version": "0.1",
 "identity": {
  "id": "support-triage",
  "name": "Support triage",
  "version": "0.1.0",
  "envPrefix": "SUPPORTTRIAGE"
 },
 "model": {
  "backends": [
   "anthropic",
   "openai"
  ],
  "backend_setting": "provider",
  "key_setting": "apiKey",
  "cap_setting": "budgetUsd",
  "export_model": "gpt-5-mini"
 },
 "settings": {
  "budgetUsd": {
   "type": "positive",
   "default": 0.5,
   "env": "SUPPORTTRIAGE_BUDGET_USD",
   "help": "No model call starts once this much has been spent, in dollars."
  }
 },
 "ports": {
  "emails": {
   "kind": "folder",
   "root_setting": "emailsFolder"
  }
 },
 "judgements": {
  "urgent_or_not": {
   "source": {
    "port": "emails"
   }
  }
 },
 "actions": {
  "check": {
   "description": "Decide which support emails are urgent, with a one-line reason. Running it again looks only at emails that are new or changed.",
   "flow": {
    "nodes": [
     {
      "id": "start",
      "type": "input"
     },
     {
      "id": "find",
      "type": "registered_node",
      "node_id": "parts.documents",
      "config": {
       "operation": "listDocuments",
       "port": "emails"
      }
     },
     {
      "id": "sort",
      "type": "registered_node",
      "node_id": "parts.judge_batch",
      "config": {
       "operation": "judgeBatch",
       "judgement": "urgent_or_not"
      }
     },
     {
      "id": "done",
      "type": "output"
     }
    ],
    "edges": [
     {
      "type": "direct",
      "from": "start",
      "to": "find"
     },
     {
      "type": "direct",
      "from": "find",
      "to": "sort"
     },
     {
      "type": "direct",
      "from": "sort",
      "to": "done"
     }
    ]
   }
  },
  "emails": {
   "description": "The support emails found in the folder.",
   "flow": {
    "nodes": [
     {
      "id": "start",
      "type": "input"
     },
     {
      "id": "find",
      "type": "registered_node",
      "node_id": "parts.documents",
      "config": {
       "operation": "listDocuments",
       "port": "emails"
      }
     },
     {
      "id": "done",
      "type": "output"
     }
    ],
    "edges": [
     {
      "type": "direct",
      "from": "start",
      "to": "find"
     },
     {
      "type": "direct",
      "from": "find",
      "to": "done"
     }
    ]
   }
  }
 }
} as unknown as Draft

describe('the facts of an app', () => {
  it('lists each action with its start, its steps in order and its finish', () => {
    const facts = buildAppFacts(draft, parts)
    expect(facts.name).toBe('Support triage')
    const check = facts.lanes.find((l) => l.action === 'check')!
    expect(check.boxes.map((b) => b.id)).toEqual(['start', 'find', 'sort', 'done'])
    expect(check.boxes.find((b) => b.id === 'start')!.kind).toBe('start')
    expect(check.boxes.find((b) => b.id === 'done')!.kind).toBe('end')
    expect(check.boxes.find((b) => b.id === 'sort')!.title).toBe('Sort')
  })

  it('has no layout: it says what a step is, not where it is drawn', () => {
    const box = buildAppFacts(draft, parts).lanes[0]!.boxes[0]! as unknown as Record<string, unknown>
    for (const key of ['x', 'y', 'col', 'row']) expect(key in box).toBe(false)
    expect('links' in (buildAppFacts(draft, parts).lanes[0] as unknown as object)).toBe(false)
  })

  it('marks where a model is asked and where a folder is read, and gives the spending cap', () => {
    const facts = buildAppFacts(draft, parts)
    const check = facts.lanes.find((l) => l.action === 'check')!
    expect(check.boxes.find((b) => b.id === 'sort')!.marks.map((m) => m.text)).toContain('Asks a model: Urgent or not')
    expect(check.boxes.find((b) => b.id === 'find')!.marks.map((m) => m.text)).toContain('Reads folder: Emails')
    expect(facts.controls.map((c) => c.text)).toContain('Spending cap: no model call starts once $0.5 is spent')
  })

  it('warns when an app asks a model with no cap, and does not throw on a design with no actions', () => {
    const noCap = JSON.parse(JSON.stringify(draft)) as Draft & { model: Record<string, unknown> }
    delete noCap.model.cap_setting
    expect(buildAppFacts(noCap, parts).controls.map((c) => c.text)).toContain('This app asks a model but has no spending cap in its design')
    expect(buildAppFacts({ design_version: '0.1' } as Draft, parts).lanes).toEqual([])
  })

  it('names a decision as one, and does not hang on a loop', () => {
    const d = {
      design_version: '0.1', identity: { name: 'X' },
      actions: { go: { flow: { nodes: [{ id: 'in', type: 'input' }, { id: 'q', type: 'condition' }, { id: 'a', type: 'transform' }, { id: 'out', type: 'output' }],
        edges: [{ type: 'direct', from: 'in', to: 'a' }, { type: 'direct', from: 'a', to: 'a' }, { type: 'direct', from: 'a', to: 'out' }] } } },
    } as unknown as Draft
    const lane = buildAppFacts(d, parts).lanes[0]!
    expect(lane.boxes.map((b) => b.kind)).toEqual(['start', 'decision', 'step', 'end'])
    expect(lane.boxes.find((b) => b.id === 'q')!.title).toBe('Is it so? Q')
  })
})

describe('risks on a step', () => {
  it('marks a step that changes things, and says when nothing asks first', () => {
    const risks = [
      { action: 'check', step: 'sort', effect: 'irreversible', where: ['the folder'], unguarded: true },
      { action: 'check', step: 'find', effect: 'read', where: [], unguarded: false },
    ]
    const check = buildAppFacts(draft, parts, risks).lanes.find((l) => l.action === 'check')!
    expect(check.boxes.find((b) => b.id === 'sort')!.marks[0]).toEqual({ kind: 'risk', text: 'Changes things (the folder); cannot be put back; nothing asks first' })
    expect(check.boxes.find((b) => b.id === 'find')!.marks.some((m) => m.kind === 'risk')).toBe(false)
  })
})

describe('the inspector', () => {
  const map = buildAppFacts(draft, parts)
  const nodeOf = (action: string, id: string) => (draft.actions as never as Record<string, { flow: { nodes: { id: string }[] } }>)[action]!.flow.nodes.find((n) => n.id === id) as never

  it('says in words what the chosen step does, where a control acts, and what it is set to', () => {
    render(<StepInspector map={map} chosen={{ action: 'check', boxId: 'sort' }} nodeOf={nodeOf} send={() => {}} onClose={() => {}} />)
    const panel = screen.getByRole('complementary', { name: 'About this step' })
    expect(panel.textContent).toContain('Asks a model: Urgent or not')
    expect(panel.textContent).toContain('judgement')
    expect(panel.textContent).toContain('urgent_or_not')
  })

  it('changes a setting of the step through the same action as the form', () => {
    const sent: unknown[] = []
    const fields = [{ key: 'judgement', noun: 'judgement', current: 'urgent_or_not', options: ['urgent_or_not', 'other_question'], optional: false }]
    render(<StepInspector map={map} chosen={{ action: 'check', boxId: 'sort' }} nodeOf={nodeOf} send={(a) => sent.push(a)} onClose={() => {}} fields={fields} />)
    const select = screen.getByLabelText('Setting: judgement') as HTMLSelectElement
    expect(select.value).toBe('urgent_or_not')
    fireEvent.change(select, { target: { value: 'other_question' } })
    expect(sent).toEqual([{ type: 'setStepConfig', action: 'check', nodeId: 'sort', key: 'judgement', value: 'other_question' }])
    expect(screen.getByRole('complementary', { name: 'About this step' }).textContent).toContain('operation')
  })

  it('offers a setting the step takes but does not have yet, so a step just added can be finished', () => {
    const sent: unknown[] = []
    const bare = (action: string, id: string) => ({ ...(nodeOf(action, id) as object), config: { operation: 'judgeBatch' } }) as never
    const fields = [{ key: 'judgement', noun: 'judgement', current: '', options: ['urgent_or_not'], optional: false }]
    render(<StepInspector map={map} chosen={{ action: 'check', boxId: 'sort' }} nodeOf={bare} send={(a) => sent.push(a)} onClose={() => {}} fields={fields} />)
    const select = screen.getByLabelText('Setting: judgement') as HTMLSelectElement
    expect(select.value).toBe('')
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['choose a judgement', 'urgent_or_not'])
    fireEvent.change(select, { target: { value: 'urgent_or_not' } })
    expect(sent).toEqual([{ type: 'setStepConfig', action: 'check', nodeId: 'sort', key: 'judgement', value: 'urgent_or_not' }])
  })

  it('says where each input of a step comes from, and connects it to another key of the flow\'s state through the same action', () => {
    const sent: unknown[] = []
    const inputs = [{ key: 'items', required: true, current: 'documents', options: ['documents', 'skipped'] }, { key: 'again', required: false, current: '', options: [] }]
    render(<StepInspector map={map} chosen={{ action: 'check', boxId: 'sort' }} nodeOf={nodeOf} send={(a) => sent.push(a)} onClose={() => {}} inputs={inputs} />)
    const items = screen.getByLabelText('Input: items') as HTMLSelectElement
    expect(items.value).toBe('documents')
    expect(screen.getByText('items (needed)')).toBeTruthy()
    fireEvent.change(items, { target: { value: 'skipped' } })
    expect(sent).toEqual([{ type: 'wireInput', action: 'check', nodeId: 'sort', key: 'items', stateKey: 'skipped' }])
    expect((screen.getByLabelText('Input: again') as HTMLSelectElement).options[0]!.textContent).toBe('not connected')
    fireEvent.change(items, { target: { value: '' } })
    expect(sent[1]).toEqual({ type: 'wireInput', action: 'check', nodeId: 'sort', key: 'items', stateKey: undefined })
  })

  it('moves or removes a step through the same actions as the form, and offers nothing to do to the start', () => {
    const sent: unknown[] = []
    render(<StepInspector map={map} chosen={{ action: 'check', boxId: 'sort' }} nodeOf={nodeOf} send={(a) => sent.push(a)} onClose={() => sent.push('closed')} />)
    screen.getByRole('button', { name: 'Move earlier' }).click()
    screen.getByRole('button', { name: 'Remove this step' }).click()
    expect(sent).toEqual([{ type: 'moveStep', action: 'check', nodeId: 'sort', by: -1 }, { type: 'removeStep', action: 'check', nodeId: 'sort' }, 'closed'])
    cleanup()
    render(<StepInspector map={map} chosen={{ action: 'check', boxId: 'start' }} nodeOf={nodeOf} send={() => {}} onClose={() => {}} />)
    expect(screen.queryByRole('button', { name: 'Remove this step' })).toBeNull()
    expect(screen.getByRole('complementary', { name: 'About this step' }).textContent).toContain('Where this action begins')
  })
})
