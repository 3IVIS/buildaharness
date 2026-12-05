// node check_case.mjs <case.json> <observed.json>: the test kit's own comparison of what a case expects with what was observed.
// Prints the differences as a JSON list; an empty list means the observation fits.
import { readFileSync } from 'node:fs'
import { checkCase, parseCase } from '@buildaharness/runtime/testkit'

const c = parseCase(readFileSync(process.argv[2], 'utf8'))
const observed = JSON.parse(readFileSync(process.argv[3], 'utf8'))
console.log('DIFFERENCES ' + JSON.stringify(checkCase(c.expect, observed)))
