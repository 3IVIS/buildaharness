import { type GenerateOptions, type GeneratedFile } from './generate.js';
export interface GenerateFromFileResult {
    files: GeneratedFile[];
    /** The id of the app, from the design. */
    id: string;
}
export declare function generateFromFile(designPath: string, options?: Pick<GenerateOptions, 'catalogue' | 'target'>): Promise<GenerateFromFileResult>;
