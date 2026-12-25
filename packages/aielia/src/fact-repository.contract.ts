// Contract any `FactRepository` must pass. Imported by the test file for each implementation. The contract is the shared test kit's
// (`@buildaharness/runtime/testkit`, runFactRepositoryContract); this binds it to vitest.
import { describe, it, expect } from 'vitest'
import { runFactRepositoryContract as runContract } from '@buildaharness/runtime/testkit'
import type { FactRepository } from '@buildaharness/runtime'

export function runFactRepositoryContract(name: string, make: () => FactRepository): void {
  runContract(name, make, { describe, it, expect })
}
