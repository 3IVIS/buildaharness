// The judge: one fixed model question as a definition.
import { anything, code, note, obj, optional, part, RUNTIME, str } from './schema'

export const judgeParts = [
  part({
    id: 'parts.judge',
    description: 'One fixed question to a model as a definition: prompt, answer shape, how to read it and the verdict when there is no usable answer, with a marker phrase for side-call policy.',
    kind: 'model',
    role: 'step',
    implementation: { import: RUNTIME, exports: ['defineJudge', 'judgeMarkers'], types: ['Judge', 'JudgeCall', 'JudgeDefinition'] },
    operations: [{
      export: 'defineJudge',
      description: 'Define a judge, then call it with an input and a model.',
      input: obj({ marker: str, system: str, schema: obj() }, ['marker', 'system', 'schema']),
      code: [
        code('input', 'Builds the user message from the input.'),
        code('read', 'Turns the parsed answer into the verdict; undefined or a throw means not usable.'),
        code('unusable', '{ failOpen } or { failClosed }: the verdict when there is no usable answer.'),
        optional('skip', 'A verdict that needs no call.'),
      ],
      output: anything,
    }],
    modelCalls: '1, none when skip answers',
    failure: { behaviour: 'caller', description: 'The definition states the fail-safe verdict; an abort always throws.', statuses: [], throws: ['TurnAbortedError'] },
    limits: 'The prompt and the reading of the answer are the definition\'s: a design needs a data form of `read`.',
    docs: note('Judge'),
  }),
]
