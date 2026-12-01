// @vitest-environment node
import { join } from 'node:path'
import { appPaths } from './paths.js'

const identity = { id: 'folder-check', name: 'Folder Check', version: '1.0.0', envPrefix: 'FOLDER_CHECK' }

describe('appPaths', () => {
  it('names the data folder after the app id', () => {
    const dataDir = join('/home/u', '.buildaharness', 'folder-check')
    expect(appPaths(identity, '/home/u')).toEqual({ dataDir, configFile: join(dataDir, 'config.json') })
  })

  it('keeps the folder an app already uses', () => {
    expect(appPaths({ ...identity, legacy: { dataDirName: 'old-name' } }, '/home/u').dataDir).toBe(join('/home/u', '.buildaharness', 'old-name'))
  })
})
