// install.ps1 cannot run here (it needs Windows), so these pin the lines whose absence broke real installs.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'install.ps1'), 'utf8')

describe('install.ps1', () => {
  it('keeps a one-entry PATH a list, so the new folder is not glued onto it', () => {
    expect(script).toContain('$entries = @($userPath.Split(')
  })

  it('keeps the PATH value unexpanded', () => {
    expect(script).toContain('DoNotExpandEnvironmentNames')
    expect(script).toContain('[Microsoft.Win32.RegistryValueKind]::ExpandString')
    expect(script).not.toContain("SetEnvironmentVariable('Path'")
  })

  it('repairs the PATH when there is nothing to install too', () => {
    const upToDate = script.slice(script.indexOf('if ($installed -eq $version)'))
    expect(upToDate.slice(0, upToDate.indexOf('return'))).toContain('Add-ToUserPath $installDir')
  })

  it('does not cut the version pipeline short, which left exit code -1', () => {
    expect(script).not.toMatch(/--version[^\n]*\| *Select-Object -First/)
  })
})
