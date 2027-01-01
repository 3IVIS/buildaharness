// LangGraph.js, plain interrupt(): the record changes between the question and the yes. No API key, no model.
import { Annotation, Command, END, interrupt, MemorySaver, START, StateGraph } from '@langchain/langgraph'

const record = { plan: 'free', email: 'old@example.com' }
const graph = new StateGraph(Annotation.Root({ done: Annotation() }))
  .addNode('write', () => {
    const yes = interrupt(`Change the email of a customer on the ${record.plan} plan?`)
    if (yes) record.email = 'new@example.com'
    return { done: yes }
  })
  .addEdge(START, 'write')
  .addEdge('write', END)
  .compile({ checkpointer: new MemorySaver() })

const config = { configurable: { thread_id: '1' } }
await graph.invoke({}, config)
console.log('LangGraph.js: asked when plan =', record.plan)
record.plan = 'enterprise'
await graph.invoke(new Command({ resume: true }), config)
console.log('LangGraph.js: plan is now', record.plan + ', then approved; email =', record.email)
