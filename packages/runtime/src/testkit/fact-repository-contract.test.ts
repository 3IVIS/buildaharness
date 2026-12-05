import { describe, expect, it } from 'vitest'
import { InMemoryAdapter } from '../memory/in-memory'
import { KeyValueFactRepository } from '../parts/fact-memory-store'
import { runFactRepositoryContract } from './fact-repository-contract'

runFactRepositoryContract('key-value (runtime)', () => new KeyValueFactRepository(new InMemoryAdapter()), { describe, it, expect })
