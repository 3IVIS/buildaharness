# Aielia CLI installer — Windows (PowerShell 5.1+ / 7+).
#
#   irm https://myaielia.com/install.ps1 | iex
#
# Resolves the product-scoped manifest https://myaielia.com/aielia-latest.json (never GitHub's
# repo-wide /releases/latest), downloads aielia-win32-x64.exe from the tag-scoped release URL it
# names, verifies its sha256 against the manifest (the `<asset>.sha256` sidecar is a cross-check:
# it must agree if reachable), and installs it to %LOCALAPPDATA%\Aielia\aielia.exe
# (or $env:AIELIA_INSTALL_DIR\aielia.exe), then adds that directory to the *user* PATH.
#
# Idempotent: re-running upgrades in place, or says "already up to date". Refuses to overwrite an
# unrelated file at the target path, or to downgrade a newer aielia, unless $env:AIELIA_FORCE = '1' (the `irm | iex` form can't take
# parameters, so --force's equivalent is an environment variable).
# HTTPS only; hard-fails on any other scheme, and the binary is only downloaded from this project's
# GitHub releases, whatever the manifest says (test-only: $env:AIELIA_INSTALL_ALLOW_INSECURE = '1'
# together with $env:AIELIA_MANIFEST_URL and $env:AIELIA_INSTALL_ASSET_URL_PREFIX — never set these in real use).
#
# Everything lives in Install-Aielia and is only invoked on the last line, so a truncated
# download can never execute half a script.

function Install-Aielia {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest's progress bar makes downloads ~10x slower on 5.1

  $allowInsecure = ($env:AIELIA_INSTALL_ALLOW_INSECURE -eq '1')
  $force = ($env:AIELIA_FORCE -eq '1')
  $manifestUrl = if ($env:AIELIA_MANIFEST_URL) { $env:AIELIA_MANIFEST_URL } else { 'https://myaielia.com/aielia-latest.json' }

  function Assert-Https([string]$Url) {
    if ($Url -like 'https://*') { return }
    if ($allowInsecure -and ($Url -like 'http://*' -or $Url -like 'file://*')) { return }
    throw "Refusing non-HTTPS URL: $Url"
  }

  # The binary must be <prefix><tag>/<file>. A rewritten manifest carries a matching checksum, so the
  # checksum alone cannot catch a foreign URL.
  function Assert-ReleaseUrl([string]$Url) {
    $prefix = 'https://github.com/3IVIS/buildaharness/releases/download/'
    if ($allowInsecure -and $env:AIELIA_INSTALL_ASSET_URL_PREFIX) { $prefix = $env:AIELIA_INSTALL_ASSET_URL_PREFIX }
    $rest = if ($Url.StartsWith($prefix, [StringComparison]::Ordinal)) { $Url.Substring($prefix.Length) } else { '' }
    if ($rest.Contains('..') -or $rest -notmatch '^([A-Za-z0-9._-]+/)?[A-Za-z0-9._-]+\z') {
      throw "Refusing a download URL outside ${prefix}: $Url"
    }
  }

  # No release to install (none published yet, a manifest naming a removed release, a network problem).
  # Prints a plain message and lets the caller `return` — never `exit`, which would close the user's
  # PowerShell window under `irm | iex`, and never throw, which prints a stack trace. Integrity
  # failures (checksum mismatch) still throw: those are not "try again later".
  function Write-Unavailable([string]$Reason) {
    Write-Host "aielia install: $Reason" -ForegroundColor Red
    Write-Host ''
    Write-Host 'No downloadable Aielia release could be found. This usually means a new release is still being'
    Write-Host 'published, so trying again in a few minutes often works. In the meantime you can:'
    Write-Host ''
    Write-Host '  - run it without installing (needs Node.js):  npx @buildaharness/aielia'
    Write-Host '  - follow the step-by-step guide:              https://myaielia.com/install'
    Write-Host '  - see all releases:                           https://github.com/3IVIS/buildaharness/releases'
    $global:LASTEXITCODE = 1
  }

  function Get-Sha256([string]$Path) {
    (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()
  }

  # Windows PowerShell 5.1 may default to TLS 1.0/1.1; GitHub and Cloudflare need 1.2+.
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

  # The only prebuilt Windows binary is x64 (it also runs under ARM64 emulation).
  $arch = $env:PROCESSOR_ARCHITEW6432
  if (-not $arch) { $arch = $env:PROCESSOR_ARCHITECTURE }
  if ($arch -notin @('AMD64', 'ARM64')) {
    throw "No prebuilt aielia binary for Windows $arch. Use: npx @buildaharness/aielia"
  }
  $platformKey = 'win32-x64'

  $installDir = if ($env:AIELIA_INSTALL_DIR) { $env:AIELIA_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Aielia' }
  $target = Join-Path $installDir 'aielia.exe'

  Write-Host 'Fetching the Aielia release manifest...'
  Assert-Https $manifestUrl
  try {
    $manifest = (Invoke-WebRequest -UseBasicParsing -Uri $manifestUrl).Content
    if ($manifest -is [byte[]]) { $manifest = [Text.Encoding]::UTF8.GetString($manifest) }
    $manifest = $manifest | ConvertFrom-Json
  } catch {
    Write-Unavailable "could not download or parse the release manifest ($manifestUrl): $($_.Exception.Message)"
    return
  }

  $tag = [string]$manifest.tag
  $version = [string]$manifest.version
  if (-not $tag.StartsWith('aielia-v')) { Write-Unavailable "the release manifest lists no release (tag: '$tag')"; return }
  if ($version -notmatch '^\d+\.\d+\.\d+') { Write-Unavailable "the release manifest lists no release (version: '$version')"; return }
  $asset = $manifest.assets.$platformKey
  if (-not $asset -or -not $asset.url) { Write-Unavailable "release $tag has no binary for $platformKey"; return }
  $expected = ([string]$asset.sha256).ToLowerInvariant()
  if ($expected -notmatch '^[0-9a-f]{64}$') { throw "Manifest has no valid sha256 for $platformKey" }
  $assetUrl = [string]$asset.url
  Assert-Https $assetUrl
  Assert-ReleaseUrl $assetUrl

  # User-scoped PATH only (never machine-wide). The registry value is read and written unexpanded (REG_EXPAND_SZ), so
  # %VARIABLE% entries stay as they are. $RegistryPath exists so the logic can be checked against a scratch key.
  function Add-ToUserPath([string]$Dir, [string]$RegistryPath = 'Environment') {
    $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($RegistryPath)
    try {
      $userPath = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
      $entries = @()
      if ($userPath) { $entries = @($userPath.Split(';') | Where-Object { $_ }) }
      $normalized = $Dir.TrimEnd('\')
      # Earlier installers joined this folder onto a one-entry PATH without a ';'. A drive letter cannot appear in the
      # middle of a folder name, so an entry that ends with this folder but is longer is two entries: take them apart.
      $repaired = $false
      if ($normalized -match '^[A-Za-z]:\\') {
        $entries = @($entries | ForEach-Object {
          $rest = $_.TrimEnd('\')
          $glued = 0
          while ($rest.Length -gt $normalized.Length -and $rest.EndsWith($normalized, [StringComparison]::OrdinalIgnoreCase)) {
            $rest = $rest.Substring(0, $rest.Length - $normalized.Length).TrimEnd('\')
            $glued++
          }
          if ($glued -eq 0) { $_ } else {
            $repaired = $true
            if ($rest -and $rest -ine $normalized) { $rest }
            $Dir
          }
        })
      }
      # One entry for this folder is enough after a repair.
      if ($repaired) {
        $seen = $false
        $entries = @($entries | Where-Object {
          if ($_.TrimEnd('\') -ine $normalized) { $true } elseif (-not $seen) { $seen = $true; $true } else { $false }
        })
      }
      $present = @($entries | Where-Object { [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\') -ieq $normalized }).Count -gt 0
      if ($present -and -not $repaired) { return }
      if (-not $present) { $entries = @($entries) + $Dir }
      $key.SetValue('Path', ($entries -join ';'), [Microsoft.Win32.RegistryValueKind]::ExpandString)
    } finally {
      $key.Close()
    }
    # Writing the registry directly tells nobody; removing a variable that does not exist sends the settings-changed message.
    [Environment]::SetEnvironmentVariable('AIELIA_PATH_REFRESH', $null, 'User')
    Write-Host ''
    if ($repaired) {
      Write-Host "Repaired your user PATH (an earlier installer had joined $Dir onto another entry) - open a new terminal for it to take effect."
    } else {
      Write-Host "Added $Dir to your user PATH - open a new terminal for it to take effect."
    }
  }

  # Existing file at the target path: upgrade an aielia binary, refuse anything else without AIELIA_FORCE=1.
  if (Test-Path -LiteralPath $target) {
    $installed = ''
    # Not piped into Select-Object -First: stopping the pipeline early leaves $LASTEXITCODE at -1.
    try { $installed = @(& $target --version 2>$null)[0] } catch { }
    if ($installed -match '^\d+\.\d+\.\d+') {
      if ($installed -eq $version) {
        Write-Host "aielia $installed is already installed at $target - up to date."
        Add-ToUserPath $installDir
        return
      }
      $newer = [version](($installed -split '[-+]')[0]) -gt [version](($version -split '[-+]')[0])
      if ($newer -and -not $force) {
        Write-Host "aielia $installed at $target is newer than the published $version - leaving it. Set `$env:AIELIA_FORCE = '1' and re-run to downgrade."
        Add-ToUserPath $installDir
        return
      }
      $verb = if ($newer) { 'Downgrading' } else { 'Upgrading' }
      Write-Host "$verb aielia $installed -> $version"
    } elseif (-not $force) {
      throw "$target already exists and is not an aielia binary. Set `$env:AIELIA_FORCE = '1' and re-run to replace it."
    } else {
      Write-Host "Replacing existing $target (AIELIA_FORCE)"
    }
  } else {
    Write-Host "Installing aielia $version"
  }

  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("aielia-install-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    $download = Join-Path $tmp 'aielia.exe'
    Write-Host "Downloading $assetUrl"
    try {
      Invoke-WebRequest -UseBasicParsing -Uri $assetUrl -OutFile $download
    } catch {
      Write-Unavailable "could not download release $tag ($assetUrl); it may have been removed or is not published yet. $($_.Exception.Message)"
      return
    }

    $actual = Get-Sha256 $download
    if ($actual -ne $expected) { throw "Checksum mismatch (manifest $expected, downloaded $actual) - download discarded" }

    # The sidecar next to the binary is a cross-check: if reachable it must agree with the manifest.
    try {
      Assert-Https "$assetUrl.sha256"
      $sidecarText = (Invoke-WebRequest -UseBasicParsing -Uri "$assetUrl.sha256").Content
      if ($sidecarText -is [byte[]]) { $sidecarText = [Text.Encoding]::UTF8.GetString($sidecarText) }
      if ($sidecarText -match '(?i)\b([0-9a-f]{64})\b') { $sidecar = $Matches[1].ToLowerInvariant() } else { $sidecar = $null }
    } catch { $sidecar = $null }
    if ($sidecar -and $sidecar -ne $expected) { throw 'Checksum sidecar disagrees with the release manifest - download discarded' }
    Write-Host "Checksum verified (sha256 $actual)"

    New-Item -ItemType Directory -Force -Path $installDir | Out-Null
    # A running aielia.exe can't be overwritten but can be renamed aside (the CLI cleans up
    # aielia.exe.old on its next launch).
    $old = "$target.old"
    $movedAside = $false
    if (Test-Path -LiteralPath $target) {
      if (Test-Path -LiteralPath $old) { Remove-Item -Force -LiteralPath $old -ErrorAction SilentlyContinue }
      Move-Item -Force -LiteralPath $target -Destination $old
      $movedAside = $true
    }
    try {
      Move-Item -Force -LiteralPath $download -Destination $target
    } catch {
      # Don't leave the user with no aielia.exe at all: put the previous one back.
      if ($movedAside) { Move-Item -Force -LiteralPath $old -Destination $target -ErrorAction SilentlyContinue }
      throw
    }
  } finally {
    Remove-Item -Recurse -Force -LiteralPath $tmp -ErrorAction SilentlyContinue
  }

  Write-Host "Installed aielia $version to $target"

  Add-ToUserPath $installDir
  Write-Host ''
  Write-Host 'Run: aielia        (updates later: aielia update)'
  Write-Host ''
  Write-Host 'By using Aielia you agree to the Terms (https://myaielia.com/terms.html) and acknowledge the Privacy Policy (https://myaielia.com/privacy.html).'
}

Install-Aielia
