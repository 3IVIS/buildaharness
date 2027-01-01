import type { Narrow, RecordStore } from './store.js';
import type { Embedder, Reranker, SearchHit, SearchOptions } from './types.js';
export interface SearchPorts {
    store: RecordStore;
    embedder?: Embedder;
    reranker?: Reranker;
    now?: () => Date;
    onError?: (error: unknown) => void;
}
export declare function searchRecord(ports: SearchPorts, query: string, o: SearchOptions, notConversationId?: string, only?: Pick<Narrow, 'kind' | 'tool' | 'outcome'>): Promise<SearchHit[]>;
