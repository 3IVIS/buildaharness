import type { DesignAction } from '@buildaharness/flow-spec/design';
import type { Model } from './model.js';
/** How a state key came about: what a renderer or a case runner can rely on about its content. */
export type Role = 'input' | 'documents' | 'listSkipped' | 'listTruncated' | 'judgeWritten' | 'judgeAlreadyDone' | 'judgeNotJudged' | 'judgeUnanswered' | 'judgeFailed' | 'judgeNotAsked' | 'judgeSettled' | 'judgeStatus' | 'judgeFailedCalls' | 'judgeFirstError' | 'reportWritten' | 'reportAnswered' | 'reportListed' | 'reportUnanswered' | 'reportTruncated' | 'reportOther' | 'customOutput';
export interface KeyInfo {
    key: string;
    ts: string;
    role: Role;
    /** The judgement a judge role belongs to; the port a documents role was listed from. */
    of?: string;
}
export interface Dep {
    key: string;
    type: string;
    /** What the app passes, when it is not a name in scope in `createApp`. */
    wire?: string;
}
/** One input of an action as the command line and the input schema have it. */
export interface InputProp {
    type: string;
    enum?: string[];
    description?: string;
}
export interface ReturnedKey extends KeyInfo {
    optional: boolean;
}
export interface ActionCode {
    name: string;
    description?: string;
    stop: 'soft' | 'hard' | 'none';
    /** The action's inputs: the properties of the flow's input node, or of the custom action's `input`. */
    inputs: Record<string, InputProp>;
    /** Written by hand: this is a stub that the generator never overwrites. */
    custom?: boolean;
    /** An action of the chat entry point (emit-app.ts): its lines are `chatLines` of src/chat.ts. */
    chat?: true;
    file: string;
    fn: string;
    Pascal: string;
    deps: Dep[];
    returns: ReturnedKey[];
    /** The decision the action stages, if any. */
    decision?: {
        operation: string;
        name: string;
    };
    /** The whole module. */
    text: string;
}
export declare function compileAction(m: Model, name: string, action: DesignAction, header: string): ActionCode;
