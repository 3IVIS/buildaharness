/** mem0 returns 20 unless asked for more, and has no pages: a user with more than this is cut off. */
export const MEM0_MOST = 10_000;
/** mem0 refuses ids with whitespace. */
export const mem0Id = (id) => id.replace(/[\s%]/g, (c) => encodeURIComponent(c));
const scopeFields = (scope) => ({
    userId: mem0Id(scope.userId),
    ...(scope.agentId !== undefined && { agentId: mem0Id(scope.agentId) }),
    ...(scope.runId !== undefined && { runId: mem0Id(scope.runId) }),
});
const filters = (scope) => ({
    user_id: mem0Id(scope.userId),
    ...(scope.agentId !== undefined && { agent_id: mem0Id(scope.agentId) }),
    ...(scope.runId !== undefined && { run_id: mem0Id(scope.runId) }),
});
const item = (m) => ({
    id: m.id,
    memory: m.memory,
    ...(m.score !== undefined && { score: m.score }),
    ...(m.createdAt !== undefined && { createdAt: m.createdAt }),
    ...(m.updatedAt !== undefined && { updatedAt: m.updatedAt }),
    ...(m.metadata !== undefined && { metadata: m.metadata }),
});
/**
 * Make the instance with `disableHistory: true` if erasing must leave no text: mem0's history keeps what was deleted,
 * and `delete` then reports `erased: false`.
 */
export function mem0Backend(mem0) {
    return {
        name: 'mem0',
        async add(input, scope, o) {
            const said = typeof input === 'string' ? input : input.map((m) => ({ role: m.role, content: m.content }));
            const { results } = await mem0.add(said, { ...scopeFields(scope), infer: o.infer, ...(o.metadata && { metadata: o.metadata }) });
            return results.map(item);
        },
        async search(query, scope, limit) {
            return (await mem0.search(query, { filters: filters(scope), topK: limit })).results.map(item);
        },
        async get(id) {
            const found = await mem0.get(id);
            return found ? item(found) : undefined;
        },
        async getAll(scope) {
            return (await mem0.getAll({ filters: filters(scope), topK: MEM0_MOST })).results.map(item);
        },
        async update(id, text) {
            await mem0.update(id, { text });
        },
        async delete(id) {
            // Already gone is not a failure.
            if (await mem0.get(id))
                await mem0.delete(id);
            return { erased: (await mem0.history(id)).length === 0 };
        },
        async deleteAll(scope) {
            await mem0.deleteAll(scopeFields(scope));
        },
    };
}
