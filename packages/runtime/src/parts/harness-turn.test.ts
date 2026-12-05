import { describe, it, expect } from 'vitest'
import { InMemoryExperienceStore, EscalationHalt, makeSurfaceBlocker, saveHarnessCheckpoint, loadHarnessCheckpoint } from '@buildaharness/harness'
import type { HarnessCheckpoint } from '@buildaharness/harness'
import { InMemoryAdapter } from '../memory/in-memory'
import { runHarnessTurn, discardPausedHarnessRun, harnessTurnStatus, clearHarnessTurn, harnessTurnRunId, resumeAttemptsKey, RESUME_ATTEMPT_CAP } from './harness-turn'

// The part against a scripted runtime: the counter, the cap, the cleanup and the hooks. The real harness is exercised by
// aielia's differential gate (harness-bridge.differential.test.ts), which drives it through the bridge on top of this part.
const cp = (runId: string): HarnessCheckpoint => ({ runId, progress: { stepsUsed: 1, nodeExecutionOrder: ['a'] }, runState: { taskGraph: { tasks: [] } } }) as unknown as HarnessCheckpoint

function rig(script: { run?: (opts: any) => Promise<any>; resume?: (c: HarnessCheckpoint, opts: any) => Promise<any> }) {
  const calls: string[] = []
  const checkpointStore = new InMemoryAdapter({ scope: 'thread', namespace: 'checkpoints' })
  const memory = new InMemoryAdapter()
  const runtime = {
    run: async (objective: string, criteria: string[], opts: any) => { calls.push(`run:${objective}:${criteria.join('|')}:${opts.runId}`); return script.run!(opts) },
    resume: async (c: HarnessCheckpoint, opts: any) => { calls.push(`resume:${c.runId}`); return script.resume!(c, opts) },
  }
  return { calls, checkpointStore, memory, runtime: runtime as never }
}
const done = { status: 'completed', result: { finalResult: 'x' } }

describe('runHarnessTurn', () => {
  it('runs fresh, keeps the checkpoint written each iteration out of the way when it completes, and returns the collected reports', async () => {
    const r = rig({ run: async (opts) => { await opts.onCheckpoint(cp('turn:s')); opts.onLayerActivity({ layer: 'a', fired: true, reason: 'r' }); opts.onVerification({ has_critical_failure: false }); return done } })
    const seen: string[] = []
    const out = await runHarnessTurn({ sessionId: 's', objective: 'o', successCriteria: ['c'], checkpointStore: r.checkpointStore, memory: r.memory, runtime: r.runtime, options: () => ({ onLayerActivity: (e: any) => seen.push(e.layer) }) as never, onCheckpoint: (c) => seen.push(`cp:${c.runId}`) })
    expect(out).toMatchObject({ status: 'completed', layerActivity: [{ layer: 'a' }], lastVerification: { has_critical_failure: false } })
    expect(seen).toEqual(['cp:turn:s', 'a'])
    expect(r.calls).toEqual(['run:o:c:turn:s'])
    expect(await loadHarnessCheckpoint(r.checkpointStore, 'turn:s')).toBeUndefined()
  })

  it('a pause keeps the checkpoint; the next call resumes it, counts the attempt first, and clears the counter when the resume returns', async () => {
    const r = rig({
      run: async (opts) => { await opts.onCheckpoint(cp('turn:s')); return { status: 'paused', checkpoint: cp('turn:s') } },
      resume: async () => { expect(await r.memory.get(resumeAttemptsKey('s'))).toBe(1); return done },
    })
    const base = { sessionId: 's', objective: 'o', successCriteria: [], checkpointStore: r.checkpointStore, memory: r.memory, runtime: r.runtime, options: () => ({}) as never }
    const first = await runHarnessTurn(base)
    expect(first.status).toBe('paused')
    expect(await loadHarnessCheckpoint(r.checkpointStore, 'turn:s')).toBeDefined()
    const second = await runHarnessTurn(base)
    expect(second.status).toBe('completed')
    expect(r.calls).toEqual(['run:o::turn:s', 'resume:turn:s'])
    expect(await r.memory.get(resumeAttemptsKey('s'))).toBeUndefined()
    expect(await loadHarnessCheckpoint(r.checkpointStore, 'turn:s')).toBeUndefined()
  })

  it('at the cap the checkpoint is discarded, the hook hears of it, and the turn starts fresh', async () => {
    const r = rig({ run: async () => done })
    await saveHarnessCheckpoint(r.checkpointStore, cp('turn:s'))
    await r.memory.set(resumeAttemptsKey('s'), RESUME_ATTEMPT_CAP)
    const discarded: number[] = []
    const out = await runHarnessTurn({ sessionId: 's', objective: 'o', successCriteria: [], checkpointStore: r.checkpointStore, memory: r.memory, runtime: r.runtime, options: () => ({}) as never, onCheckpointDiscarded: (n) => discarded.push(n) })
    expect(out.status).toBe('completed')
    expect(discarded).toEqual([RESUME_ATTEMPT_CAP])
    expect(r.calls).toEqual(['run:o::turn:s'])
  })

  it('a throw is rethrown and cleans up; keepCheckpointOnError keeps the checkpoint', async () => {
    const halt = new EscalationHalt(makeSurfaceBlocker('REPEATED_FAILURE' as never, [], 's'))
    for (const keep of [false, true]) {
      const r = rig({ run: async (opts) => { await opts.onCheckpoint(cp('turn:s')); throw halt } })
      await expect(runHarnessTurn({ sessionId: 's', objective: 'o', successCriteria: [], checkpointStore: r.checkpointStore, memory: r.memory, runtime: r.runtime, options: () => ({}) as never, keepCheckpointOnError: (e) => keep && e === halt })).rejects.toBe(halt)
      expect(!!(await loadHarnessCheckpoint(r.checkpointStore, 'turn:s'))).toBe(keep)
    }
  })

  it('a throw while building the options still cleans up; proposer and experience store are put into the options', async () => {
    const r = rig({ run: async (opts) => { expect(typeof opts.toolExecutors.default).toBe('function'); expect(opts.experienceStore).toBe(store); return done } })
    const store = new InMemoryExperienceStore()
    await saveHarnessCheckpoint(r.checkpointStore, cp('turn:s'))
    await expect(runHarnessTurn({ sessionId: 's', objective: 'o', successCriteria: [], checkpointStore: r.checkpointStore, memory: r.memory, runtime: r.runtime, options: () => { throw new Error('bad options') } })).rejects.toThrow('bad options')
    expect(await loadHarnessCheckpoint(r.checkpointStore, 'turn:s')).toBeUndefined()
    await runHarnessTurn({ sessionId: 's', objective: 'o', successCriteria: [], checkpointStore: r.checkpointStore, memory: r.memory, runtime: r.runtime, options: () => ({}) as never, proposer: () => 'x', experienceStore: store })
  })

  it('names and the stored formats', async () => {
    expect(harnessTurnRunId('s')).toBe('turn:s')
    expect(resumeAttemptsKey('s')).toBe('resume-attempts:s')
    expect(RESUME_ATTEMPT_CAP).toBe(2)
    const r = rig({})
    await saveHarnessCheckpoint(r.checkpointStore, cp('turn:s'))
    await r.memory.set(resumeAttemptsKey('s'), 1)
    await discardPausedHarnessRun(r, 's')
    expect(await loadHarnessCheckpoint(r.checkpointStore, 'turn:s')).toBeUndefined()
    expect(await r.memory.get(resumeAttemptsKey('s'))).toBeUndefined()
  })
})

describe('looking at and dropping a stuck run', () => {
  it('status reports whether a checkpoint is kept and how many resumes failed, without changing anything; clear drops both and says what it dropped', async () => {
    const r = rig({})
    expect(await harnessTurnStatus(r, 's')).toEqual({ present: false, stepsUsed: undefined, currentNode: undefined, failedResumeAttempts: 0 })
    expect(await clearHarnessTurn(r, 's')).toEqual({ cleared: false })
    await saveHarnessCheckpoint(r.checkpointStore, cp('turn:s'))
    await r.memory.set(resumeAttemptsKey('s'), 2)
    expect(await harnessTurnStatus(r, 's')).toEqual({ present: true, stepsUsed: 1, currentNode: 'a', failedResumeAttempts: 2 })
    expect(await loadHarnessCheckpoint(r.checkpointStore, 'turn:s')).toBeDefined() // looking changed nothing
    expect(await clearHarnessTurn(r, 's')).toEqual({ cleared: true, stepsUsed: 1, currentNode: 'a' })
    expect(await loadHarnessCheckpoint(r.checkpointStore, 'turn:s')).toBeUndefined()
    expect(await r.memory.get(resumeAttemptsKey('s'))).toBeUndefined()
  })
})
