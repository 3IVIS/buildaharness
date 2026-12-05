#!/usr/bin/env node
import { runCli } from './cli.js'
import { nodePlatform } from './ports.js'

process.exitCode = await runCli({ argv: process.argv.slice(2), env: process.env, platform: nodePlatform() })
