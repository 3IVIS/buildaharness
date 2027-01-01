// The REST server (blueprint section 7.4). Every request is checked against its token before anything is read: the user
// must be one the token reaches, an agent token acts as its own agent, and what only the person may do needs a host token.
import { createServer } from 'node:http';
import { MemoryError } from '../errors.js';
import { hashToken } from './tokens.js';
const MAX_BODY = 1_000_000;
const STATUS = { Invalid: 400, Forbidden: 403, NotFound: 404, Blocked: 409, VersionConflict: 409, NotSupported: 501 };
class HttpError extends Error {
    status;
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}
export function createHandler(memory, tokens, onError) {
    async function route(request) {
        const sent = /^Bearer (.+)$/.exec(request.authorization ?? '')?.[1];
        const grant = sent ? tokens().find((t) => t.hash === hashToken(sent)) : undefined;
        if (!grant)
            throw new HttpError(401, 'a token is required');
        const url = new URL(request.url, 'http://memory');
        const body = (request.body ?? {});
        const method = request.method;
        const query = (name) => url.searchParams.get(name) ?? undefined;
        const path = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
        if (path.shift() !== 'v1')
            throw new HttpError(404, 'no such route');
        const [first, second, third] = path;
        const host = () => {
            if (grant.kind !== 'host')
                throw new HttpError(403, 'only the host may do this');
        };
        /** The one place a request's user is accepted. */
        const scope = () => {
            const userId = body.filters?.userId ?? body.userId ?? query('userId');
            if (typeof userId !== 'string' || !userId)
                throw new HttpError(400, 'userId is required');
            if (body.userId !== undefined && body.filters?.userId !== undefined && body.userId !== body.filters.userId)
                throw new HttpError(400, 'two different users');
            if (grant.users !== '*' && !grant.users.includes(userId))
                throw new HttpError(403, 'this token does not reach that user');
            const agentId = grant.kind === 'agent' ? grant.agentId : (body.filters?.agentId ?? body.agentId ?? query('agentId') ?? grant.agentId);
            const runId = body.filters?.runId ?? body.runId ?? query('runId');
            return { userId, ...(agentId !== undefined && { agentId: String(agentId) }), ...(runId !== undefined && { runId: String(runId) }) };
        };
        const pageOptions = () => ({
            limit: query('limit') === undefined ? undefined : Number(query('limit')),
            cursor: query('cursor'),
        });
        const search = () => ({
            filters: scope(),
            in: body.in,
            since: body.since,
            until: body.until,
            topK: body.topK,
            threshold: body.threshold,
            project: body.project,
            context: body.context,
            budgetChars: body.budgetChars,
        });
        /** A memory this caller may see, or "not found": another user's or agent's id says nothing. */
        const visible = async (id) => {
            const filters = scope();
            const found = await memory.get(id, { filters });
            if (!found || (grant.kind === 'agent' && found.scope.agentId !== undefined && found.scope.agentId !== grant.agentId)) {
                throw new HttpError(404, 'no such memory');
            }
            return { filters, found };
        };
        if (first === 'memories') {
            if (method === 'POST' && !second) {
                const filters = scope();
                if (grant.kind === 'agent') {
                    // A model cannot put words in the person's mouth: what it sends is its own.
                    if (typeof body.text !== 'string')
                        throw new HttpError(400, 'an agent sends "text"');
                    return memory.propose(body.text, { ...filters, project: body.project });
                }
                if (!Array.isArray(body.messages) && typeof body.text !== 'string')
                    throw new HttpError(400, 'send "messages" or "text"');
                return memory.add(body.messages ?? body.text, { ...filters, extract: body.extract, facts: body.facts, project: body.project, infer: body.infer, metadata: body.metadata, expirationDate: body.expirationDate });
            }
            if (method === 'POST' && second === 'search')
                return memory.search(String(body.query ?? ''), search());
            if (method === 'GET' && !second) {
                const filters = scope();
                const page = await memory.getAll({ filters, ...pageOptions(), status: query('status')?.split(',') });
                // An agent sees its own and what belongs to no agent.
                return grant.kind === 'host' ? page : { ...page, results: page.results.filter((m) => m.scope.agentId === undefined || m.scope.agentId === grant.agentId) };
            }
            if (second) {
                const { filters, found } = await visible(second);
                if (method === 'GET' && !third)
                    return found;
                if (method === 'GET' && third === 'why')
                    return memory.why(second, { filters });
                if (method === 'GET' && third === 'history')
                    return { results: await memory.history(second, { filters }) };
                if (method === 'PATCH' && !third) {
                    host();
                    const { memory: text, appliesWhen, valid, metadata } = body;
                    const patch = Object.fromEntries(Object.entries({ memory: text, appliesWhen, valid, metadata }).filter(([, v]) => v !== undefined));
                    return memory.update(second, patch, { filters });
                }
                if (method === 'DELETE' && !third) {
                    host();
                    await memory.delete(second, { filters, erase: query('erase') === 'true' });
                    return {};
                }
            }
        }
        if (first === 'context' && method === 'POST' && !second)
            return memory.buildContext(String(body.query ?? ''), search());
        if (first === 'actions' && !second) {
            if (method === 'POST') {
                host();
                return memory.recordAction(body.action, scope());
            }
            if (method === 'GET') {
                return memory.actions({ filters: scope(), ...pageOptions(), query: query('query'), tool: query('tool'), outcome: query('outcome'), since: query('since'), until: query('until') });
            }
        }
        if (first === 'timeline' && method === 'GET' && !second)
            return memory.timeline({ filters: scope(), ...pageOptions(), since: query('since'), until: query('until') });
        if (first === 'record' && method === 'GET' && !second)
            return memory.readRecord({ filters: scope(), ...pageOptions(), since: query('since'), until: query('until') });
        if (first === 'pending') {
            host();
            if (method === 'GET' && !second)
                return memory.pending({ filters: scope(), ...pageOptions() });
            if (method === 'POST' && second && (third === 'confirm' || third === 'reject')) {
                const { filters } = await visible(second);
                return third === 'confirm' ? memory.confirm(second, { filters }) : memory.reject(second, { filters }).then(() => ({}));
            }
        }
        if (first === 'forget' && method === 'POST' && !second) {
            host();
            return memory.forgetMatching(String(body.topic ?? ''), { filters: scope(), dryRun: body.dryRun !== false, erase: body.erase === true });
        }
        if (first === 'questions') {
            host();
            if (method === 'POST' && !second)
                return memory.openQuestions({ filters: scope(), topic: String(body.topic ?? '') });
            if (method === 'POST' && second && third === 'answer') {
                const { filters } = await visible(second);
                return { answer: await memory.answer(second, String(body.reply ?? ''), { filters }) };
            }
        }
        if (first === 'conversations' && method === 'POST' && second && third === 'end') {
            host();
            return memory.endConversation(second, { ...scope(), project: body.project });
        }
        if (first === 'undo' && method === 'POST' && !second) {
            host();
            await memory.undo(Number(body.seq), { filters: scope() });
            return {};
        }
        if (first === 'export' && method === 'GET' && !second) {
            host();
            return memory.export({ filters: scope(), ...pageOptions() });
        }
        if (first === 'capabilities' && method === 'GET' && !second) {
            host();
            return memory.capabilities();
        }
        throw new HttpError(404, 'no such route');
    }
    return async (request) => {
        try {
            return { status: 200, body: (await route(request)) ?? {} };
        }
        catch (error) {
            if (error instanceof HttpError)
                return { status: error.status, body: { error: error.message } };
            if (error instanceof MemoryError)
                return { status: STATUS[error.code], body: { error: error.message } };
            onError?.(error);
            return { status: 500, body: { error: 'the request failed' } };
        }
    };
}
async function readBody(request) {
    const parts = [];
    let size = 0;
    for await (const part of request) {
        size += part.length;
        if (size > MAX_BODY)
            throw new HttpError(413, 'too large');
        parts.push(part);
    }
    if (size === 0)
        return undefined;
    const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body))
        throw new HttpError(400, 'send a JSON object');
    return body;
}
/** Listens on this machine only, unless a host says otherwise. */
export function serve(memory, tokens, o) {
    const handle = createHandler(memory, tokens, o.onError);
    const server = createServer((request, response) => {
        void (async () => {
            let answer;
            try {
                const body = await readBody(request);
                answer = await handle({ method: request.method ?? 'GET', url: request.url ?? '/', authorization: request.headers.authorization, body });
            }
            catch (error) {
                answer = { status: error instanceof HttpError ? error.status : 400, body: { error: 'the request could not be read' } };
            }
            response.writeHead(answer.status, { 'content-type': 'application/json' });
            response.end(JSON.stringify(answer.body));
        })();
    });
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(o.port, o.host ?? '127.0.0.1', () => resolve(server));
    });
}
