import type { z } from 'zod'
import type { AdapterName } from './schema.js'
import type { defineSchemas } from './define.js'

type Schemas = ReturnType<typeof defineSchemas>

export type { AdapterName }
export type SupportLevel = 'full' | 'partial' | 'missing'
export type NodeType = z.infer<Schemas['Node']>['type']
export type HarnessNodeType = z.infer<Schemas['HarnessNode']>['type']
export type AnyNodeType = NodeType | HarnessNodeType
