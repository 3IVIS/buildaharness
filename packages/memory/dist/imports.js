import { mem0Id, MEM0_MOST } from './mem0.js';
/** Everything mem0's open-source library holds for one user. */
export async function fromMem0(mem0, userId) {
    const { results } = await mem0.getAll({ filters: { user_id: mem0Id(userId) }, topK: MEM0_MOST });
    return { memories: results, truncated: results.length >= MEM0_MOST };
}
/** The hosted mem0 client, which has pages. Written to its published types; not run against the service. */
export async function fromMem0Platform(client, userId, pageSize = 100) {
    const memories = [];
    const seen = new Set();
    const day = (v) => (v instanceof Date ? v.toISOString() : typeof v === 'string' ? v : undefined);
    for (let page = 1;; page++) {
        const { results } = await client.getAll({ filters: { user_id: userId }, page, pageSize });
        let fresh = 0;
        for (const m of results) {
            if (seen.has(m.id) || !m.memory)
                continue;
            seen.add(m.id);
            fresh++;
            const createdAt = day(m.createdAt);
            const updatedAt = day(m.updatedAt);
            memories.push({
                id: m.id,
                memory: m.memory,
                ...(createdAt !== undefined && { createdAt }),
                ...(updatedAt !== undefined && { updatedAt }),
                ...(typeof m.metadata === 'object' && m.metadata !== null && { metadata: m.metadata }),
            });
        }
        // A short page is the last; a page with nothing new means the paging is not what was expected.
        if (results.length < pageSize || fresh === 0)
            return { memories, truncated: fresh === 0 && results.length > 0 };
    }
}
