param(
  [string]$Revision,
  [switch]$Check,
  [switch]$NoTunnel,
  [switch]$Toy
)
# One-step deploy to the server (adapted from coup_online's scripts/deploy-private.ps1).
# Settings live in .deploy-private.local.json (git-ignored): Host, User, KeyPath, and optional Domain.
# Without Domain the app stays private on the server's 127.0.0.1:8790 and this script opens an SSH tunnel to it.
# With Domain (comma-separated) the app joins edge's network and each https://<domain>/healthz is checked.
# -Toy (adapted from coup_online-private's deploy-stats.cmd): once the public server is up, build the Toy Edition
# against https://<first Domain> and submit it for review: toy update when the "fenco" Toy exists, toy create
# (link-only) the first time. With -Check it only builds. Needs the toy CLI, signed in with "toy login".

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-StrictMode -Version Latest

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$remoteScript = Join-Path $PSScriptRoot 'deploy-remote.sh'
$configPath = Join-Path $repoRoot '.deploy-private.local.json'
$toySlug = 'fenco'
$toyDist = Join-Path $repoRoot 'packages/client/dist-toy'
$tunnel = $null
# Windows PowerShell 5.1 or pwsh on Windows; pwsh on macOS and Linux otherwise ($IsWindows is unknown to 5.1, where StrictMode rejects it).
$onWindows = [Environment]::OSVersion.Platform -eq 'Win32NT'
# pnpm.cmd rather than the pnpm.ps1 shim on Windows, so $LASTEXITCODE is pnpm's own.
$pnpm = if ($onWindows) { 'pnpm.cmd' } else { 'pnpm' }

function Assert-ExitCode([string]$Step) {
  if ($LASTEXITCODE -ne 0) { throw "$Step failed (exit code $LASTEXITCODE)." }
}

function Read-DeployConfig {
  if (-not (Test-Path -LiteralPath $configPath)) { throw "Create $configPath with Host, User, KeyPath (and Domain to go public)." }
  $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
  if ($config.Host -notmatch '^[A-Za-z0-9][A-Za-z0-9.-]*$') { throw 'Invalid server host in deploy config.' }
  if ($config.User -notmatch '^[A-Za-z_][A-Za-z0-9_-]*$') { throw 'Invalid SSH user in deploy config.' }
  $domain = if ($config.PSObject.Properties['Domain']) { ([string]$config.Domain).ToLowerInvariant().Trim() -replace '\s*,\s*', ',' } else { '' }
  if ($domain -and $domain -notmatch '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(,([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,})*$') { throw 'Invalid Domain in deploy config.' }
  if ($Toy -and -not $domain) { throw 'The Toy Edition connects to the public server: add Domain to the deploy config.' }
  return @{ Host = $config.Host; User = $config.User; KeyPath = $config.KeyPath; Domain = $domain }
}

function Get-ToyCli {
  $installed = Get-Command toy -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($installed) { return $installed.Source }
  if ($onWindows) {
    $default = Join-Path $env:LOCALAPPDATA 'Programs\toy\toy.exe'
    if (Test-Path -LiteralPath $default -PathType Leaf) { return $default }
  }
  throw 'The toy CLI was not found (on PATH, or on Windows in %LOCALAPPDATA%\Programs\toy). Install it and run "toy login".'
}

function Build-ToyPackage([string]$ServerUrl) {
  Write-Host "Building the Toy Edition against $ServerUrl..."
  & $pnpm install --frozen-lockfile --reporter=silent
  Assert-ExitCode 'Installing dependencies'
  $env:VITE_SERVER_URL = $ServerUrl
  try {
    & $pnpm build:toy
    Assert-ExitCode 'Building the Toy Edition'
  } finally { Remove-Item Env:VITE_SERVER_URL -ErrorAction SilentlyContinue }
  # Platform limits: 50MB for the whole package, 1MB for the entry index.html.
  $total = (Get-ChildItem -LiteralPath $toyDist -Recurse -File | Measure-Object -Property Length -Sum).Sum
  if ($total -gt 50MB) { throw ('The Toy package is {0:N1}MB; the platform limit is 50MB.' -f ($total / 1MB)) }
  if ((Get-Item -LiteralPath (Join-Path $toyDist 'index.html')).Length -gt 1MB) { throw 'The Toy index.html is over the 1MB limit.' }
  Write-Host ('Toy package built in packages/client/dist-toy ({0:N1}MB).' -f ($total / 1MB))
}

function Get-ToyListing([string]$Cli) {
  # toy emits UTF-8. Windows PowerShell 5.1 otherwise decodes native stdout
  # using the console code page, which can swallow JSON quotes on CP932.
  $previous = [Console]::OutputEncoding
  try {
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $listing = & $Cli mylist --json
    Assert-ExitCode 'Listing your Toys (run "toy login" if signed out)'
  } finally {
    [Console]::OutputEncoding = $previous
  }
  try {
    $result = ($listing -join "`n") | ConvertFrom-Json -ErrorAction Stop
  } catch {
    throw 'Could not parse JSON from toy mylist. No Toy was submitted.'
  }
  if ($null -eq $result) { throw 'Empty response from toy mylist. No Toy was submitted.' }
  return $result
}

function Publish-ToyPackage {
  $cli = Get-ToyCli
  $listing = Get-ToyListing $cli
  # shortcut: reads only the first page of mylist (20 Toys); page through it if the account ever has more.
  $mine = @($listing.list | Where-Object { $_.url -match "/toy/$toySlug/" })
  if ($mine.Count -gt 0) {
    Write-Host "Submitting the update of Toy $($mine[0].id) for review..."
    & $cli update ([string]$mine[0].id) $toyDist --yes
    Assert-ExitCode 'Submitting the Toy update'
    Write-Host 'Toy update submitted. Players keep the current package until review passes.'
    return
  }
  # First release. The title comes from the client's TOY_TITLE (read as UTF-8: this script stays ASCII for PowerShell 5.1).
  $titleSource = Get-Content -LiteralPath (Join-Path $repoRoot 'packages/client/src/toyTitle.ts') -Raw -Encoding UTF8
  if ($titleSource -notmatch "TOY_TITLE = '([^']+)'") { throw 'Could not read TOY_TITLE from packages/client/src/toyTitle.ts.' }
  $createArgs = @('create', $toyDist, '--title', $Matches[1], '--slug', $toySlug, '--category', 'GAME', '--theme', 'light',
    '--visibility', 'link-only', '--yes')
  foreach ($asset in @(@('--poster', 'assets/toy/cover.png'), @('--icon', 'assets/toy/icon.png'))) {
    $file = Join-Path $repoRoot $asset[1]
    if (Test-Path -LiteralPath $file -PathType Leaf) { $createArgs += @($asset[0], $file) }
    else { Write-Warning "$($asset[1]) is missing; the Toy is created without $($asset[0].TrimStart('-')). Add it later with toy update." }
  }
  Write-Host "No Toy with slug $toySlug yet; creating it (link-only) and submitting it for review..."
  & $cli @createArgs
  Assert-ExitCode 'Creating the Toy'
  Write-Host 'Toy created. After review, test sharing and the room QR code in the Bilibili app, then: toy update <id> --visibility public'
}

try {
  Set-Location $repoRoot
  $rev = if ($Revision) { $Revision } else { 'HEAD' }
  $commit = (& git rev-parse --verify "${rev}^{commit}").Trim()
  Assert-ExitCode 'Resolving the release commit'
  $trackedFiles = @(& git ls-tree -r --name-only $commit)
  Assert-ExitCode 'Reading the release file list'
  foreach ($required in @('compose.yaml', 'compose.edge.yaml', 'Dockerfile', 'packages/server/src/index.ts')) {
    if ($trackedFiles -cnotcontains $required) { throw "$commit lacks $required." }
  }
  foreach ($path in $trackedFiles) {
    if ($path -match '\.(pem|p12|pfx|key)$' -or ($path -match '(^|/)\.env($|\.)') -or $path -match '(^|/)\.private-credits/') {
      throw "Refusing to upload a possible secret: $path"
    }
  }
  if ($Toy) {
    # The Toy package is built from the working tree, so the tree must be exactly the release commit.
    $head = (& git rev-parse HEAD).Trim()
    Assert-ExitCode 'Resolving HEAD'
    if ($head -ne $commit) { throw "-Toy builds from the working tree: check out $commit first." }
    $dirty = @(& git status --porcelain)
    Assert-ExitCode 'Reading the working tree status'
    if ($dirty.Count -gt 0) { throw '-Toy builds from the working tree, which has uncommitted or untracked files. Commit or stash them first.' }
  }
  Write-Host "Prepared release $commit. Uncommitted files are excluded."
  if ($Check) {
    if ($Toy) {
      Build-ToyPackage "https://$(((Read-DeployConfig).Domain -split ',')[0])"
      Write-Host 'Not submitted because of -Check.'
    }
    return
  }

  $config = Read-DeployConfig
  $domain = $config.Domain
  $key = Get-Item -LiteralPath $config.KeyPath -ErrorAction Stop

  $target = "$($config.User)@$($config.Host)"
  if ($key.PSIsContainer) { throw 'The PEM path must be a file.' }
  # OpenSSH on macOS and Linux refuses a key that group or others can read; say so before it does (pwsh 7.3+ there).
  if (-not $onWindows -and ([int][IO.File]::GetUnixFileMode($key.FullName) -band 63)) {
    throw "ssh will refuse $($key.FullName) while others can read it: run chmod 600 on it."
  }
  $keyPath = $key.FullName

  $sshOptions = @('-o', 'ConnectTimeout=20', '-o', 'ConnectionAttempts=3', '-o', 'PasswordAuthentication=no',
    '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3')
  Write-Host "Connecting to $target..."
  & ssh @sshOptions -i $keyPath $target "mkdir -p .fenco/uploads/$commit && git init -q --bare .fenco/repo.git"
  Assert-ExitCode 'Preparing the server release directory'
  Write-Host 'Uploading the release...'
  # Git runs this command through sh. Quote paths even when they contain spaces or apostrophes.
  $sshExe = (Get-Command ssh).Source.Replace('\', '/').Replace("'", "'\''")
  $sshKey = $keyPath.Replace('\', '/').Replace("'", "'\''")
  $env:GIT_SSH_COMMAND = "'$sshExe' $($sshOptions -join ' ') -i '$sshKey'"
  & git push "${target}:.fenco/repo.git" "+${commit}:refs/heads/release"
  Assert-ExitCode 'Pushing the release commit'
  Remove-Item Env:GIT_SSH_COMMAND
  & scp @sshOptions -i $keyPath $remoteScript "${target}:.fenco/uploads/$commit/"
  Assert-ExitCode 'Uploading the deploy script'
  $sites = Join-Path $repoRoot '.private-credits/sites.json'
  if (Test-Path -LiteralPath $sites -PathType Leaf) {
    & scp @sshOptions -i $keyPath $sites "${target}:.fenco/uploads/$commit/sites.json"
    Assert-ExitCode 'Uploading the private sites.json'
  }
  Write-Host 'Building and starting the server app...'
  $mode = if ($domain) { 'public' } else { '' }
  & ssh @sshOptions -tt -i $keyPath $target "cd && bash .fenco/uploads/$commit/deploy-remote.sh $commit $mode"
  Assert-ExitCode 'Deploying and checking the server'

  if ($domain) {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    foreach ($name in $domain -split ',') {
      $url = "https://$name/healthz"
      $healthy = $false
      $lastError = 'no response'
      for ($attempt = 0; $attempt -lt 30; $attempt++) {
        try {
          $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 5
          if ($response.StatusCode -eq 200 -and $response.Content.Trim() -eq 'ok') { $healthy = $true; break }
          $lastError = "HTTP $($response.StatusCode)"
        } catch { $lastError = $_.Exception.Message }
        Start-Sleep -Seconds 2
      }
      if (-not $healthy) { throw "$url did not answer ok ($lastError). Check DNS, that edge routes $name (sites/fenco.caddy), and 'docker logs edge-caddy-1'." }
      Write-Host "Public access verified: https://$name"
    }
    if ($Toy) {
      Build-ToyPackage "https://$(($domain -split ',')[0])"
      Publish-ToyPackage
    }
    return
  }

  if ($NoTunnel) { Write-Host 'Deployed privately (no tunnel requested).'; return }
  $tunnelArgs = @('-N', '-i', ('"' + $keyPath + '"'), '-o', 'ConnectTimeout=20', '-o', 'PasswordAuthentication=no',
    '-o', 'ExitOnForwardFailure=yes', '-L', '127.0.0.1:18890:127.0.0.1:8790', $target)
  $tunnel = Start-Process -FilePath (Get-Command ssh).Source -ArgumentList $tunnelArgs -NoNewWindow -PassThru
  $healthy = $false
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    if ($tunnel.HasExited) { throw "SSH tunnel exited with code $($tunnel.ExitCode)." }
    try {
      $response = Invoke-WebRequest -Uri 'http://127.0.0.1:18890/healthz' -UseBasicParsing -TimeoutSec 2
      if ($response.StatusCode -eq 200 -and $response.Content.Trim() -eq 'ok') { $healthy = $true; break }
    } catch { }
    Start-Sleep -Milliseconds 500
  }
  if (-not $healthy) { throw 'The SSH tunnel did not reach the app health endpoint.' }
  Write-Host 'Deployed privately. Open http://127.0.0.1:18890 while this window stays open; Ctrl+C closes the tunnel.'
  while (-not $tunnel.HasExited) { Start-Sleep -Seconds 1 }
} catch {
  [Console]::Error.WriteLine("Deployment failed: $($_.Exception.Message)")
  exit 1
} finally {
  if ($tunnel -and -not $tunnel.HasExited) { Stop-Process -Id $tunnel.Id -Force -ErrorAction SilentlyContinue }
}
