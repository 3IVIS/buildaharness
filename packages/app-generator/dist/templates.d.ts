import type { PartCatalogue } from '@buildaharness/flow-spec/design';
import type { AppDesign } from '@buildaharness/flow-spec/design';
import type { Issue } from './model.js';
export declare const GENERATOR_TEMPLATES: readonly string[];
/** Every use in the design of a part whose template this generator does not have (the validator has checked the descriptions). */
export declare function missingTemplates(design: AppDesign, catalogue: PartCatalogue): Issue[];
