// The step types of a routine as registered nodes, `routine.<type>`: a thin mapping onto the shared code and model steps. A step
// type that is not here (or given in `more`) fails the run by name. No node:* and no DOM imports: the host gives the
// ports (web, search, memory between runs, notifying, notes, a mailbox, and a model client, which the host caps).
import { createCodeSteps, createFunctionNodes, createModelSteps, createPartJudge } from '@buildaharness/runtime'
import { usesModel } from './checks.js'
import { createReadMailStep, createSendMailStep, notSentResult } from '@buildaharness/runtime/mail'
import type { ReadMailStepPorts, SendMailStepPorts } from '@buildaharness/runtime/mail'
import type { CodeStepPorts, FunctionNode, ModelStepPorts, NodeHost } from '@buildaharness/runtime'
import { routineNodeId } from './compile.js'
import type { Routine, RoutineRun, RoutineStepType } from './model.js'

export type RoutineStepPorts = Omit<CodeStepPorts, 'runId' | 'scope' | 'remember'> & {
  /** Absent where there is no model. */
  model?: ModelStepPorts
  /** Absent where mail cannot be read. */
  mailRead?: ReadMailStepPorts
  /** Absent where mail cannot be sent. */
  mailSend?: SendMailStepPorts
}

const MISSING = {
  web: 'reading web pages is not possible here',
  search: 'web search is not set up here',
  model: 'steps that use a model need your AI key',
  mailRead: 'reading mail is not possible here',
  send: 'sending email is not possible here',
}

/** A step this place has no means for fails in plain words when it is reached. */
const cannot = (reason: string): FunctionNode => ({ rerunSafe: true, run: async () => { throw new Error(reason) } })

/** A test never sends, so it needs no mail account. */
const notSent: FunctionNode = { rerunSafe: true, run: async (input, config) => notSentResult(input, config) }

/**
 * Why a run of this routine cannot get through here, in plain words; empty when it can. `send: false` also covers a place
 * that keeps a waiting email but can never send it; a test sends nothing and so does not need it.
 */
export function routineStepsMissingHere(
  routine: Pick<Routine, 'steps'>,
  can: Record<keyof typeof MISSING, boolean>,
  trigger: RoutineRun['trigger'],
): string[] {
  const needs: Partial<Record<RoutineStepType, keyof typeof MISSING>> = {
    fetch_page: 'web', web_search: 'search', ask_model: 'model', write_email: 'model', read_mail: 'mailRead',
    ...(trigger !== 'test' && { send_email: 'send' as const }),
  }
  const missing = new Set(routine.steps.flatMap((s) => { const need = needs[s.type] ?? (usesModel(s) ? 'model' as const : undefined); return need && !can[need] ? [need] : [] }))
  return [...missing].map((need) => MISSING[need])
}

function modelTypes(ports: ModelStepPorts): Partial<Record<RoutineStepType, FunctionNode>> {
  const model = createModelSteps(ports)
  return { ask_model: model.askModel, write_email: model.writeMessage }
}

export function createRoutineNodes(
  run: Pick<RoutineRun, 'id' | 'routineId' | 'trigger'>,
  ports: RoutineStepPorts,
  more: Partial<Record<RoutineStepType, FunctionNode>> = {},
): NodeHost {
  // a test run compares with what was seen and leaves it, so the next real run still reports the change
  // and, unless `assumeChanged: false`, it goes on as if something had changed, so that the steps after the question can be seen
  const test = run.trigger === 'test'
  const code = createCodeSteps({ ...ports, ...(ports.model && { partChanged: createPartJudge(ports.model) }), runId: run.id, scope: run.routineId, remember: !test, assumeChanged: test && ports.assumeChanged !== false })
  const types: Partial<Record<RoutineStepType, FunctionNode>> = {
    fetch_page: code.fetchPage,
    changed_since_last: code.changedSince,
    web_search: code.webSearch,
    notify: code.notify,
    save_note: code.saveNote,
    ...(ports.model ? modelTypes(ports.model) : { ask_model: cannot(MISSING.model), write_email: cannot(MISSING.model) }),
    read_mail: ports.mailRead ? createReadMailStep(ports.mailRead) : cannot(MISSING.mailRead),
    send_email: ports.mailSend ? createSendMailStep({ ...ports.mailSend, ...(test && { dryRun: true }) }) : test ? notSent : cannot(MISSING.send),
    ...more,
  }
  return createFunctionNodes(Object.fromEntries(Object.entries(types).map(([type, node]) => [routineNodeId(type as RoutineStepType), node])))
}
