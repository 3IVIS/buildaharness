export interface TokenGrant {
    /** `host` relays the conversation and does what the person does; `agent` is anything a model drives. */
    kind: 'host' | 'agent';
    /** The users it reaches; '*' (host only) is every user. */
    users: string[] | '*';
    /** An agent token's own agent; requests cannot name another. */
    agentId?: string;
}
export interface StoredToken extends TokenGrant {
    hash: string;
}
export declare const hashToken: (token: string) => string;
export declare function checkGrant(grant: TokenGrant): void;
export declare function issueToken(grant: TokenGrant): {
    token: string;
    stored: StoredToken;
};
export declare function readTokens(path: string): StoredToken[];
export declare function saveTokens(path: string, tokens: StoredToken[]): void;
