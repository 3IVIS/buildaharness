// A flow of registered nodes is shown, not edited: the panel has to say what each step is and how it is wired.
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseFlowSpec, type FlowSpec } from '../spec/schema'
import { useCanvasStore } from '../store'
import { ConfigPanel } from './ConfigPanel'

const flow: unknown = JSON.parse(readFileSync(resolve(process.cwd(), 'packages/node-service/src/review-example/flow.json'), 'utf8'))

function open(id: string) {
  useCanvasStore.getState().loadFlow(parseFlowSpec(flow).data as FlowSpec)
  useCanvasStore.setState({ selectedNodeId: id, isPanelOpen: true })
  return render(<ConfigPanel />)
}

describe('ConfigPanel: registered nodes', () => {
  afterEach(() => cleanup())

  it('names the node and its wiring, with nothing to edit', () => {
    const { container } = open('select')
    expect(screen.getByText('docs.select@1')).toBeTruthy()
    expect(screen.getByText('batchSize ← $.state.batchSize')).toBeTruthy()
    expect(screen.getByText('batches → batches')).toBeTruthy()
    expect(container.querySelectorAll('input, textarea, select')).toHaveLength(0)
  })

  it('lists every step of a map node in order', () => {
    const { container } = open('review')
    expect(screen.getByText('1. judge')).toBeTruthy()
    expect(screen.getByText('2. record')).toBeTruthy()
    expect(screen.getByText('docs.judge@1')).toBeTruthy()
    expect(screen.getByText('docs.record@1')).toBeTruthy()
    expect(screen.getByText('entries ← $.steps.judge.entries')).toBeTruthy()
    expect(screen.queryByText(/No config panel/)).toBeNull()
    expect(container.querySelectorAll('input, textarea, select')).toHaveLength(0)
  })
})
