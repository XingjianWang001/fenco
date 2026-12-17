param(
  [string]$Revision,
  [switch]$Check,
  [switch]$NoTunnel
)
# One-step deploy to the server (adapted from coup_online's scripts/deploy-private.ps1).
# Settings live in .deploy-private.local.json (git-ignored): Host, User, KeyPath, and optional Domain.
# Without Domain the app stays private on the server's 127.0.0.1:8790 and this script opens an SSH tunnel to it.
# With Domain (comma-separated) the app joins edge's network and each https://<domain>/healthz is checked.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-StrictMode -Version Latest

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$remoteScript = Join-Path $PSScriptRoot 'deploy-remote.sh'
$configPath = Join-Path $repoRoot '.deploy-private.local.json'
$keyCopy = $null
$tunnel = $null

function Assert-ExitCode([string]$Step) {
  if ($LASTEXITCODE -ne 0) { throw "$Step failed (exit code $LASTEXITCODE)." }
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
  Write-Host "Prepared release $commit. Uncommitted files are excluded."
  if ($Check) { return }

  if (-not (Test-Path -LiteralPath $configPath)) { throw "Create $configPath with Host, User, KeyPath (and Domain to go public)." }
  $config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
  if ($config.Host -notmatch '^[A-Za-z0-9][A-Za-z0-9.-]*$') { throw 'Invalid server host in deploy config.' }
  if ($config.User -notmatch '^[A-Za-z_][A-Za-z0-9_-]*$') { throw 'Invalid SSH user in deploy config.' }
  $domain = if ($config.PSObject.Properties['Domain']) { ([string]$config.Domain).ToLowerInvariant().Trim() -replace '\s*,\s*', ',' } else { '' }
  if ($domain -and $domain -notmatch '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(,([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,})*$') { throw 'Invalid Domain in deploy config.' }
  $key = Get-Item -LiteralPath $config.KeyPath -ErrorAction Stop

  $target = "$($config.User)@$($config.Host)"
  $keyCopy = Join-Path ([IO.Path]::GetTempPath()) "fenco-$([guid]::NewGuid()).pem"
  Copy-Item -LiteralPath $key.FullName -Destination $keyCopy
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  & icacls.exe $keyCopy /inheritance:r /grant:r "${identity}:F" | Out-Null
  Assert-ExitCode 'Restricting the temporary PEM copy'

  $sshOptions = @('-o', 'ConnectTimeout=20', '-o', 'ConnectionAttempts=3', '-o', 'PasswordAuthentication=no',
    '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3')
  Write-Host "Connecting to $target..."
  & ssh @sshOptions -i $keyCopy $target "mkdir -p .fenco/uploads/$commit && git init -q --bare .fenco/repo.git"
  Assert-ExitCode 'Preparing the server release directory'
  Write-Host 'Uploading the release...'
  # shortcut: paths are single-quoted for git's sh; a quote in the ssh or key path breaks it
  $env:GIT_SSH_COMMAND = "'$((Get-Command ssh).Source.Replace('\', '/'))' $($sshOptions -join ' ') -i '$($keyCopy.Replace('\', '/'))'"
  & git push "${target}:.fenco/repo.git" "+${commit}:refs/heads/release"
  Assert-ExitCode 'Pushing the release commit'
  Remove-Item Env:GIT_SSH_COMMAND
  & scp @sshOptions -i $keyCopy $remoteScript "${target}:.fenco/uploads/$commit/"
  Assert-ExitCode 'Uploading the deploy script'
  $sites = Join-Path $repoRoot '.private-credits/sites.json'
  if (Test-Path -LiteralPath $sites -PathType Leaf) {
    & scp @sshOptions -i $keyCopy $sites "${target}:.fenco/uploads/$commit/sites.json"
    Assert-ExitCode 'Uploading the private sites.json'
  }
  Write-Host 'Building and starting the server app...'
  $mode = if ($domain) { 'public' } else { '' }
  & ssh @sshOptions -tt -i $keyCopy $target "cd && bash .fenco/uploads/$commit/deploy-remote.sh $commit $mode"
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
    return
  }

  if ($NoTunnel) { Write-Host 'Deployed privately (no tunnel requested).'; return }
  $tunnelArgs = @('-N', '-i', ('"' + $keyCopy + '"'), '-o', 'ConnectTimeout=20', '-o', 'PasswordAuthentication=no',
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
  if ($keyCopy -and (Test-Path -LiteralPath $keyCopy)) { Remove-Item -LiteralPath $keyCopy -Force }
}
