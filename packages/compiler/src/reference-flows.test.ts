// @vitest-environment node
// What matters in the code generated for the reference flows, per runtime. The golden files pin every byte; this says
// which parts must survive an intended change to them.
// Ported from the compile tests of adapter/tests/test_rag_flow.py, test_content_moderation_flow.py,
// test_parallel_risk_assessment_flow.py and test_debate_agent_a2a_flow.py.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileCrewAI } from './crewai'
import { compileLangGraph } from './langgraph'
import { compileMaf } from './maf'
import { compileMastra } from './mastra'
import type { CompileResult, RawSpec } from './types'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..')

const COMPILERS: Record<string, (spec: RawSpec) => CompileResult> = {
  langgraph: compileLangGraph,
  crewai: compileCrewAI,
  mastra: compileMastra,
  maf: compileMaf,
}

interface Expected {
  contains: string[]
  absent?: string[]
  /** Each warning must hold the text given for it, in order; none given means no warnings at all. */
  warnings?: string[]
}

const edges = (...pairs: Array<[string, string]>) => pairs.map(([a, b]) => `add_edge(${a}, ${b})`)
const q = (id: string) => `'${id}'`

const FLOWS: Record<string, Record<string, Expected>> = {
  '01-rag-agent-flow': {
    langgraph: {
      contains: [
        'node_retrieve', 'knowledge_base', 'memory_read', 'node_format_context', 'rag_utils', 'format_chunks', 'node_generate',
        'mistral:latest', 'Answer using only the provided context', 'node_cache_qa', 'qa_cache', 'MemorySaver', 'checkpointer',
        'question', 'retrieved_chunks', 'formatted_context', 'answer',
        ...edges(['START', q('retrieve')], [q('retrieve'), q('format_context')], [q('format_context'), q('generate')], [q('generate'), q('cache_qa')], [q('cache_qa'), 'END']),
      ],
    },
    crewai: {
      contains: ['task_retrieve', 'knowledge_base', 'task_format_context', 'rag_utils:format_chunks', 'task_generate', 'Answer using only the provided context', 'task_cache_qa', 'qa_cache', 'crew.kickoff', 'mistral:latest'],
    },
    mastra: {
      contains: ['retrieveStep', 'formatContextStep', 'retrieved_chunks', 'formatted_context', 'generateStep', 'mistral:latest', 'Answer using only the provided context', 'cacheQaStep', 'qa_cache', 'createStep', 'z.object', 'import'],
    },
    maf: {
      contains: ['node_retrieve', 'knowledge_base', 'node_format_context', 'format_chunks', 'node_generate', 'mistral:latest', 'node_cache_qa', 'qa_cache', 'semantic_kernel', 'Kernel', 'opentelemetry'],
    },
  },
  '02-content-moderation-hitl-flow': {
    langgraph: {
      contains: [
        'node_classify', 'content moderation classifier', 'route_route', q('human_review'), q('auto_respond'),
        // the router resolves the path, not the whole expression
        "_resolve(state, '$.state.classification.severity')",
        'interrupt(', 'reviewer_outcome', 'resume_schema_fields', 'node_auto_respond', q('response'), 'severity', 'low', 'medium', 'high',
        'content', 'classification', 'MemorySaver', 'checkpointer',
        ...edges(['START', q('classify')], [q('human_review'), 'END'], [q('auto_respond'), 'END']),
      ],
    },
    crewai: {
      contains: ['task_classify', 'severity', 'task_human_review', 'human_input=True', 'task_auto_respond', 'crew.kickoff', 'gpt-4o'],
      warnings: ["condition 'route'"],
    },
    mastra: {
      contains: ['classifyStep', 'generateObject', 'severity', 'humanReviewStep', 'suspend', 'reviewer_outcome', 'resumeData', 'autoRespondStep', 'response', 'createStep', 'z.object', 'import'],
    },
    maf: {
      contains: [
        'async def node_classify', 'class _HitlPause', 'node_id', "node_id='human_review'", 'raise _HitlPause', 'def route_route',
        "_resolve(state, '$.state.classification.severity')", q('human_review'), q('auto_respond'), 'node_auto_respond', q('response'), 'opentelemetry',
      ],
    },
  },
  '03-parallel-risk-assessment-flow': {
    langgraph: {
      contains: [
        'node_fork', 'return {}  # passthrough', 'node_assess_legal', 'node_assess_financial', 'node_assess_technical', 'create_react_agent',
        q('legal_risk'), q('financial_risk'), q('technical_risk'), '$.state.legal_risk', '$.state.financial_risk', '$.state.technical_risk',
        q('risk_report'), 'MemorySaver', 'checkpointer', '_lf_observe', 'LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY', 'LANGFUSE_HOST',
        ...edges(
          [q('fork'), q('assess_legal')], [q('fork'), q('assess_financial')], [q('fork'), q('assess_technical')],
          [q('assess_legal'), q('join')], [q('assess_financial'), q('join')], [q('assess_technical'), q('join')],
          [q('join'), q('synthesise')], [q('synthesise'), 'END'],
        ),
      ],
      warnings: ['agent_role', 'agent_role', 'agent_role'],
    },
    crewai: {
      contains: ['Legal Risk Analyst', 'Financial Risk Analyst', 'Technical Risk Analyst', 'task_assess_legal', 'task_assess_financial', 'task_assess_technical', 'async_execution=True', 'task_synthesise', 'crew.kickoff'],
    },
    mastra: {
      contains: ['assessLegalStep', 'assessFinancialStep', 'assessTechnicalStep', '.parallel(', 'synthesiseStep', 'createStep', 'z.object', 'import'],
    },
    maf: {
      contains: [
        'asyncio.gather', 'async def node_assess_legal', 'async def node_assess_financial', 'async def node_assess_technical', 'ChatCompletionAgent',
        q('legal_risk'), q('financial_risk'), q('technical_risk'), 'async def node_synthesise', q('risk_report'), 'parallel_join',
        // telemetry reads the Langfuse keys and endpoint from the environment and sends them as Basic auth
        '_setup_telemetry', 'LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY', 'LANGFUSE_HOST', '/api/public/otel/v1/traces', 'Authorization',
        '_b64.b64encode(f"{_lf_pk}:{_lf_sk}".encode()).decode()', 'f"Basic {_auth}"',
      ],
      absent: ['async def node_join'],
    },
  },
  '05-debate-agent-a2a-flow': {
    langgraph: {
      contains: [
        'node_prepare_position', 'node_debate', 'for _round in range', 'for _ref in', 'VERDICT','advocate', 'devil_advocate', 'judge',
        q('debate_transcript'), 'node_format_output', '_resolve', 'proposition', 'advocate_position', 'verdict', 'MemorySaver', 'checkpointer', 'gpt-4o',
        ...edges(['START', q('prepare_position')], [q('prepare_position'), q('debate')], [q('debate'), q('format_output')], [q('format_output'), 'END']),
      ],
      warnings: ['agent_role', 'agent_debate'],
    },
    crewai: {
      contains: ['task_prepare_position', 'Crew(', 'Debate Advocate', 'crew.kickoff', 'gpt-4o'],
      warnings: ['agent_debate'],
    },
    mastra: {
      contains: ['preparePositionStep', 'advocateModel', 'devilAdvocateModel', 'judgeModel', 'generateText', 'transcript', 'VERDICT', 'createStep', 'z.object', 'import'],
      warnings: ['agent_debate'],
    },
    maf: {
      contains: [
        'ChatCompletionAgent', 'advocate_agent', 'devil_advocate_agent', 'judge_agent', 'judge_kernel', 'AgentGroupChat', 'termination_strategy',
        'KernelFunctionTerminationStrategy', 'KernelFunctionFromPrompt', 'VERDICT', 'async def node_debate', 'group_chat.invoke()',
        q('debate_transcript'), 'async def node_prepare_position', 'node_format_output', '_resolve', 'opentelemetry',
      ],
      warnings: ['AgentGroupChat'],
    },
  },
}

describe.each(Object.entries(FLOWS))('%s', (flow, runtimes) => {
  const spec = JSON.parse(readFileSync(join(ROOT, 'flows', `${flow}.json`), 'utf8')) as RawSpec

  it.each(Object.entries(runtimes))('%s', (runtime, { contains, absent = [], warnings = [] }) => {
    const result = COMPILERS[runtime]!(spec)
    expect(contains.filter((piece) => !result.code.includes(piece)), 'missing from the generated code').toEqual([])
    expect(absent.filter((piece) => result.code.includes(piece)), 'must not be generated').toEqual([])
    expect(result.warnings, result.warnings.join('\n')).toHaveLength(warnings.length)
    warnings.forEach((piece, i) => expect(result.warnings[i]).toContain(piece))
  })
})

// Bug, in the LangGraph and Mastra outputs: the quotes of "$.last_message contains 'VERDICT'" stay part of the text
// searched for, so a debate only ends early if a speaker writes VERDICT with the quotes around it. The CrewAI and
// Microsoft Agent Framework outputs strip them. The Python test only checked that VERDICT reached the transcript,
// which it does with or without the early exit.
describe('debate termination keyword (reference flow 05)', () => {
  const spec = JSON.parse(readFileSync(join(ROOT, 'flows/05-debate-agent-a2a-flow.json'), 'utf8')) as RawSpec

  it('CrewAI searches for the bare word', () => {
    expect(compileCrewAI(spec).code).toContain("'VERDICT' in (_resolve('$.last_message') or '')")
  })

  it('Microsoft Agent Framework asks about the bare word', () => {
    expect(compileMaf(spec).code).toContain("termination_keyword='VERDICT'")
  })

  it.fails('LangGraph searches for the bare word', () => {
    expect(compileLangGraph(spec).code).toContain("if 'VERDICT' in _last:")
  })

  it.fails('Mastra searches for the bare word', () => {
    expect(compileMastra(spec).code).toContain('lastMessage.includes("VERDICT")')
  })
})
