import type { AppDesign, DesignMailboxPort } from '@buildaharness/flow-spec/design';
export declare const mailboxPorts: (d: Pick<AppDesign, "ports">) => [string, DesignMailboxPort][];
export declare function mailboxesFile(d: Pick<AppDesign, 'ports'>, header: string): string;
