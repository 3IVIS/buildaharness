// MCP server tool + buildaharness: the tool asks the person, and only runs what was shown.
// No model: an MCP client calls the tool in-process, the way a host would.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { McpServer, acceptedContent, createMcpHandler, createRequestStateCodec, inputRequired } from '@modelcontextprotocol/server'
import { createApprovals, memoryStore } from '@buildaharness/runtime/approval'
import { z } from 'zod'

// ---- outside state ----
const prices = new Map([['mug', { price: 12, currency: 'EUR' }]])

// ---- approval ----
const approvals = createApprovals({
  store: memoryStore(),
  kinds: {
    set_price: {
      parse: (raw) => z.object({ sku: z.string(), price: z.number().positive() }).parse(raw),
      preview: async ({ sku, price }) => {
        const item = prices.get(sku)
        if (!item) throw new Error(`no item ${sku}`)
        return {
          shown: { summary: `Price of ${sku}: ${item.price} -> ${price}`, reversible: true },
          basis: { item }, // the fingerprint covers kind, payload and basis, not the summary
        }
      },
      apply: async ({ sku, price }) => {
        prices.get(sku).price = price
        return { sku, price }
      },
    },
  },
})

// ---- the server ----
// Carries {pending id, fingerprint} across the round trip, signed so the client cannot alter it.
// Use a key from your secret store when more than one process serves requests.
const state = createRequestStateCodec({ key: crypto.getRandomValues(new Uint8Array(32)), ttlSeconds: 600 })
const text = (t, isError = false) => ({ content: [{ type: 'text', text: t }], isError })

function createServer() {
  const server = new McpServer({ name: 'shop', version: '1.0.0' }, { requestState: { verify: state.verify } })
  server.registerTool(
    'set_price',
    { description: 'Set a price (asks the user first)', inputSchema: z.object({ sku: z.string(), price: z.number() }) },
    async (args, ctx) => {
      const held = ctx.mcpReq.requestState()
      if (!held) {
        const p = await approvals.stage('set_price', args)
        return inputRequired({
          inputRequests: {
            confirm: inputRequired.elicit({
              message: p.shown.summary,
              requestedSchema: { type: 'object', properties: { approve: { type: 'boolean' } }, required: ['approve'] },
            }),
          },
          requestState: await state.mint({ id: p.id, fingerprint: p.fingerprint }, ctx),
        })
      }
      const answer = acceptedContent(ctx.mcpReq.inputResponses, 'confirm', z.object({ approve: z.boolean() }))
      if (!answer?.approve) {
        await approvals.reject(held.id)
        return text('rejected')
      }
      const r = await approvals.approve(held.id, held.fingerprint)
      return r.status === 'applied' ? text('applied') : text(`${r.status}: ${r.reason ?? r.error}`, true)
    },
  )
  // There is deliberately no "approve" tool: a model could call it.
  return server
}

// ---- the host side (normally Claude Desktop, an IDE, your app) ----
const handler = createMcpHandler(createServer)
const client = new Client({ name: 'host', version: '1.0.0' }, { capabilities: { elicitation: { form: {} } }, versionNegotiation: { mode: 'auto' } })
let whileAsking = () => {}
let shown
client.setRequestHandler('elicitation/create', async (request) => {
  console.log('   person is asked:', request.params.message)
  console.log('   price meanwhile still:', prices.get('mug').price)
  shown = (await approvals.list())[0] // kept only so the demo can replay it
  whileAsking()
  return { action: 'accept', content: { approve: true } }
})
await client.connect(new StreamableHTTPClientTransport(new URL('http://example.local/mcp'), {
  fetch: (url, init) => handler.fetch(new Request(url, init)),
}))
const call = async (price) => (await client.callTool({ name: 'set_price', arguments: { sku: 'mug', price } })).content[0].text

console.log('1. Action held')
whileAsking = () => console.log('2. Approval applies it once')
console.log('   result:', await call(15), '| price now:', prices.get('mug').price)
const again = await approvals.approve(shown.id, shown.fingerprint)
console.log('   same approval again:', again.status, again.reason)

console.log('3. A changed state is refused')
whileAsking = () => {
  prices.get('mug').currency = 'USD' // someone else edits the item; the message would read the same
  console.log('   meanwhile currency -> USD')
}
console.log('   result:', await call(18), '| price still:', prices.get('mug').price)

await client.close()
await handler.close()
