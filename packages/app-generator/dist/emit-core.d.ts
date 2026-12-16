import type { DesignSetting } from '@buildaharness/flow-spec/design';
import type { ActionCode } from './flow.js';
import type { JudgementInfo, Model, MoveInfo } from './model.js';
export declare function identityFile(m: Model, header: string): string;
export declare function settingType(m: Model, key: string, s: DesignSetting): string;
export declare function settingsFile(m: Model, header: string): string;
/** The Node side of the ports: where the files, the data folder and the settings file are. Only the command line and the tests use it. */
export declare function nodePortsFile(m: Model, header: string): string;
export declare function portsFile(m: Model, header: string): string;
export declare function modelFile(m: Model, header: string): string;
export declare function judgementFile(j: JudgementInfo, header: string): string;
export declare function moveFile(move: MoveInfo, header: string): string;
export declare function approvalsFile(m: Model, header: string): string;
export declare function appFile(m: Model, actions: ActionCode[], header: string): string;
export declare const pascalName: (name: string) => string;
