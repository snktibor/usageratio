<#
.SYNOPSIS
  Shared usageratio reporter core for Windows.

.DESCRIPTION
  Works on Windows PowerShell 5.1 and PowerShell 7+. Requires Node.js/npx;
  npx downloads or reuses ccusage. No jq or other JSON utility is needed.
  Use ..\auto\report-usage.ps1 or ..\manual\report-usage.ps1 instead of calling this file directly.

  Settings live outside the script, so it can be replaced without losing them:

    %USERPROFILE%\.usageratio\config.json

      {
        "apiUrl":    "https://usageratio.example.com/api/usage",
        "apiToken":  "<the server's USAGE_API_TOKEN>",
        "machineId": "win-desktop",
        "groupId":   "Work",
        "claudeDirs": "C:\\Users\\me\\.claude,C:\\Users\\me\\.claude-work",
        "codexDirs":  ""
      }

    claudeDirs/codexDirs are optional: one Claude Code / Codex config directory
    per account (CLAUDE_CONFIG_DIR / CODEX_HOME each), comma-separated. Empty: the
    one this task runs with. Logging out of one account and into another in the
    same directory works too: %USERPROFILE%\.usageratio\accounts-state.json keeps
    which account was given what this cycle (USAGERATIO_STATE_FILE overrides it).

  Log: %USERPROFILE%\.usageratio\usageratio.log (USAGERATIO_LOG_FILE overrides it)
  Exit codes: 0 sent, 1 sending failed, 2 bad usage/config, 3 token reader failed

.PARAMETER Providers
  Send this provider JSON instead of reading ccusage (tests the pipeline).

.PARAMETER Tokens
  One provider's total as provider=count, e.g. -Tokens claude=1234 (use -Providers for several).

.PARAMETER DryRun
  Print the JSON payload, send nothing.

.PARAMETER ConfigPath
  Use another config file.
#>
[CmdletBinding()]
param(
  [string]$Tokens = '',
  [string]$Providers,
  [switch]$DryRun,
  [string]$ConfigPath,
  [ValidateSet('Silent', 'Manual')][string]$OutputMode = 'Silent'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$parserPath = Join-Path $PSScriptRoot 'ccusage-providers.cjs'
# The ccusage version npx runs; keep equal to lib/setup.ts CCUSAGE_VERSION (tests/setup.test.ts
# checks it). USAGERATIO_CCUSAGE_VERSION overrides it; "latest" is an explicit opt-in.
$ccusageVersion = $env:USAGERATIO_CCUSAGE_VERSION
if (-not $ccusageVersion) { $ccusageVersion = '20.0.24' }

# The ccusage command(s) to try, in order, for USAGERATIO_CCUSAGE: "global" only the
# installed command, "npx" only the current package through npx, anything else (the
# default) the installed one first with npx as its fallback. Mirrors run_ccusage in
# report-usage-core.sh. Throws when nothing the mode allows is on PATH.
function Get-CcusageAttemptList {
  $mode = $env:USAGERATIO_CCUSAGE
  $global = $null
  if ($mode -ne 'npx') {
    $global = Get-Command ccusage.cmd -ErrorAction SilentlyContinue
    if (-not $global) { $global = Get-Command ccusage -ErrorAction SilentlyContinue }
  }
  $npx = $null
  if ($mode -ne 'global') {
    $npx = Get-Command npx.cmd -ErrorAction SilentlyContinue
    if (-not $npx) { $npx = Get-Command npx -ErrorAction SilentlyContinue }
  }
  if ($mode -eq 'global' -and -not $global) { throw 'Node.js/ccusage was not found in PATH.' }
  if ($mode -eq 'npx' -and -not $npx) { throw 'Node.js/npx was not found in PATH.' }
  if ($mode -ne 'global' -and $mode -ne 'npx' -and -not $global -and -not $npx) {
    throw 'Neither ccusage nor npx was found in PATH.'
  }
  # Built as one array and returned through Write-Output -NoEnumerate: a bare `return` of a
  # single-item array unwraps it back to a lone object, and $attempts.Count would then count
  # a hashtable's keys instead of the number of attempts.
  $attempts = @()
  if ($global) { $attempts += @{ Exe = $global.Source; Prefix = @() } }
  if ($npx) { $attempts += @{ Exe = $npx.Source; Prefix = @('--yes', "ccusage@$ccusageVersion") } }
  Write-Output $attempts -NoEnumerate
}

# Runs ccusage with the given arguments, trying every attempt in order until one exits 0;
# returns its stdout, or $null when every attempt failed. $ErrorFile (when given) collects
# every attempt's stderr, appended; without it stderr is discarded (an optional read).
function Invoke-Ccusage {
  param([array]$Attempts, [string[]]$CcusageArgs, [string]$ErrorFile = '')
  foreach ($attempt in $Attempts) {
    $fullArgs = $attempt.Prefix + $CcusageArgs
    if ($ErrorFile) {
      $raw = & $attempt.Exe @fullArgs 2>> $ErrorFile | Out-String
    } else {
      $raw = & $attempt.Exe @fullArgs 2> $null | Out-String
    }
    if ($LASTEXITCODE -eq 0) { return $raw }
  }
  return $null
}

# The config directories in $Value ("a,b"), numbered the way the parser numbers its runs;
# one empty entry (the agent's default) when none is set.
function Get-ConfigDirList {
  param([string]$Value, [string]$Node)
  $dirs = @(& $Node $parserPath split-dirs "--value=$Value")
  if ($LASTEXITCODE -ne 0 -or $dirs.Count -eq 0) { return , @('') }
  return , @($dirs | ForEach-Object { [string]$_ })
}

# Runs ccusage's unified daily report, once per configured config directory (see
# claudeDirs/codexDirs), and has the shared parser turn every model/source into a
# provider snapshot, each logged-in Claude Code and Codex account apart when the
# server takes accounts. The splits by model, by day (Claude Code's also by hour,
# from ccusage's one-hour blocks) and, opted in, by cost land in $script:modelsJson,
# $script:daysJson and $script:costsJson. Mirrors read_provider_tokens in report-usage-core.sh.
function Read-ProviderUsage {
  param(
    [string]$SinceDate, [string]$TimeZone, [string]$FallbackProviders, [string]$CycleStart, [bool]$Cost,
    [string]$ClaudeDirs, [string]$CodexDirs, [bool]$Accounts, [string]$StateFile, [bool]$Commit
  )
  if (-not (Test-Path -LiteralPath $parserPath)) {
    throw "$parserPath is missing; install it next to this script."
  }

  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { throw 'Node.js was not found in PATH.' }
  $attempts = Get-CcusageAttemptList

  $workDir = Join-Path ([IO.Path]::GetTempPath()) ("usageratio-{0}" -f [Guid]::NewGuid())
  New-Item -ItemType Directory -Path $workDir | Out-Null
  $errorFile = Join-Path $workDir 'ccusage-error.log'
  $savedClaudeDir = $env:CLAUDE_CONFIG_DIR
  $savedCodexHome = $env:CODEX_HOME
  # Windows PowerShell 5.1 turns every redirected stderr line of a native command
  # (an npm notice, a Node deprecation warning) into a terminating error under
  # 'Stop'. Relaxed for this function only: the exit codes below decide instead.
  $ErrorActionPreference = 'Continue'
  try {
    $claudeDirList = Get-ConfigDirList -Value $ClaudeDirs -Node $node.Source
    $codexDirList = Get-ConfigDirList -Value $CodexDirs -Node $node.Source
    $runs = [Math]::Max($claudeDirList.Count, $codexDirList.Count)

    $blocksArgs = @('blocks', '--json', '--offline', '--session-length', '1', '--since', ($SinceDate -replace '-', ''), '--timezone', $TimeZone)
    # --offline: ccusage's cached price list, so a scheduled task never reaches the network for pricing.
    $ccusageArgs = @('daily', '--json', '--by-agent', '--breakdown')
    $ccusageArgs += if ($Cost) { '--offline' } else { '--no-cost' }
    $ccusageArgs += @('--since', $SinceDate, '--timezone', $TimeZone)

    for ($run = 0; $run -lt $runs; $run++) {
      # Run k reads the k-th directory of each list; an empty entry is the agent's default.
      $env:CLAUDE_CONFIG_DIR = $savedClaudeDir
      $env:CODEX_HOME = $savedCodexHome
      if ($run -lt $claudeDirList.Count) {
        $claudeDir = $claudeDirList[$run]
        # ccusage refuses a Claude config directory without projects\ (an account
        # not used yet on this machine): an empty stand-in reads as no usage. The
        # parser still reads the account from the real one.
        if ($claudeDir -and -not (Test-Path -LiteralPath (Join-Path $claudeDir 'projects')) -and (Split-Path -Leaf $claudeDir) -ne 'projects') {
          $claudeDir = Join-Path $workDir 'no-claude-usage'
          New-Item -ItemType Directory -Path (Join-Path $claudeDir 'projects') -Force | Out-Null
        }
        $env:CLAUDE_CONFIG_DIR = if ($claudeDir) { $claudeDir } else { $null }
      }
      if ($run -lt $codexDirList.Count) {
        $env:CODEX_HOME = if ($codexDirList[$run]) { $codexDirList[$run] } else { $null }
      }
      # Claude Code's usage by clock hour, read before the daily report so the hours
      # never run ahead of the days. Optional: without it the days are sent whole.
      if ($run -lt $claudeDirList.Count) {
        try {
          $blocksRaw = Invoke-Ccusage -Attempts $attempts -CcusageArgs $blocksArgs
          if ($blocksRaw) { [IO.File]::WriteAllText((Join-Path $workDir "run-$run-blocks.json"), $blocksRaw) }
        } catch { Write-Verbose "The hourly split is optional: without it the days stay whole. ($($_.Exception.Message))" }
      }
      $raw = Invoke-Ccusage -Attempts $attempts -CcusageArgs $ccusageArgs -ErrorFile $errorFile
      if (-not $raw) {
        $details = if (Test-Path -LiteralPath $errorFile) { Get-Content -LiteralPath $errorFile -Raw } else { '' }
        throw "ccusage could not be run. $details"
      }
      [IO.File]::WriteAllText((Join-Path $workDir "run-$run-daily.json"), $raw)
    }
    $env:CLAUDE_CONFIG_DIR = $savedClaudeDir
    $env:CODEX_HOME = $savedCodexHome

    # Named arguments: Windows PowerShell 5.1 drops an empty positional one.
    $reportArgs = @(
      "--work-dir=$workDir",
      "--claude-dirs=$($claudeDirList -join ',')",
      "--codex-dirs=$($codexDirList -join ',')",
      "--cycle-start=$CycleStart",
      "--time-zone=$TimeZone",
      "--fallbacks=$FallbackProviders",
      "--accounts=$(if ($Accounts) { '1' } else { '0' })",
      "--state=$StateFile",
      "--commit=$(if ($Commit) { '1' } else { '0' })",
      "--cost=$(if ($Cost) { '1' } else { '0' })"
    )
    $providersJson = & $node.Source $parserPath report @reportArgs 2>> $errorFile
    if ($LASTEXITCODE -ne 0 -or -not $providersJson) {
      $details = if (Test-Path -LiteralPath $errorFile) { Get-Content -LiteralPath $errorFile -Raw } else { '' }
      throw "The ccusage JSON could not be converted. $details"
    }
    # The splits by model, by day and (opted in) by cost are optional: without them the report still goes out.
    foreach ($split in @(@('models.json', 'modelsJson'), @('days.json', 'daysJson'), @('costs.json', 'costsJson'))) {
      $file = Join-Path $workDir $split[0]
      if (Test-Path -LiteralPath $file) { Set-Variable -Scope Script -Name $split[1] -Value ([IO.File]::ReadAllText($file)) }
    }
    return [string]$providersJson
  } finally {
    $env:CLAUDE_CONFIG_DIR = $savedClaudeDir
    $env:CODEX_HOME = $savedCodexHome
    Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}

# --- Settings -----------------------------------------------------------------

$homeDir = $env:USERPROFILE
if (-not $homeDir) { $homeDir = [Environment]::GetFolderPath('UserProfile') }
$dataDir = Join-Path $homeDir '.usageratio'
if (-not $ConfigPath) { $ConfigPath = Join-Path $dataDir 'config.json' }
$logFile = [Environment]::GetEnvironmentVariable('USAGERATIO_LOG_FILE')
if (-not $logFile) { $logFile = Join-Path $dataDir 'usageratio.log' }
$logDir = Split-Path -Parent $logFile

function Write-UsageLog {
  param([string]$Message)
  $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
  try {
    if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
    Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8
    $lines = @(Get-Content -LiteralPath $logFile)
    if ($lines.Count -gt 1000) { Set-Content -LiteralPath $logFile -Value $lines[-500..-1] -Encoding UTF8 }
  } catch { Write-Verbose "A log that cannot be written must not stop the report. ($($_.Exception.Message))" }
  if ($OutputMode -eq 'Manual' -and $Message.StartsWith('ERROR:')) {
    Write-Host "$([char]0x274c) Sync failed: $($Message.Substring(6).Trim())" -ForegroundColor Red
  }
}

function Get-Setting {
  param($Config, [string]$Name, [string]$EnvName, [string]$Default = '')
  $fromEnv = [Environment]::GetEnvironmentVariable($EnvName)
  if ($fromEnv) { return $fromEnv }
  if ($Config -and $Config.PSObject.Properties[$Name] -and $Config.$Name) { return [string]$Config.$Name }
  return $Default
}

# "cost": true / USAGERATIO_COST=1: estimate cost from ccusage's own (cached,
# --offline) API price list. Off by default: a subscription plan (Claude Max,
# ChatGPT Pro...) is not billed this way.
function Get-BoolSetting {
  param($Config, [string]$Name, [string]$EnvName)
  $fromEnv = [Environment]::GetEnvironmentVariable($EnvName)
  if ($fromEnv) { return $fromEnv -eq '1' -or $fromEnv -eq 'true' }
  if ($Config -and $Config.PSObject.Properties[$Name]) { return [bool]$Config.$Name }
  return $false
}

$config = $null
if (Test-Path -LiteralPath $ConfigPath) {
  try {
    $config = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
  } catch {
    Write-UsageLog "ERROR: $ConfigPath is not valid JSON: $($_.Exception.Message)"
    exit 2
  }
}

# Environment variables win over the config file (handy for one-off tests).
$apiUrl = Get-Setting $config 'apiUrl' 'USAGERATIO_API_URL'
$apiToken = Get-Setting $config 'apiToken' 'USAGERATIO_API_TOKEN'
$machineId = Get-Setting $config 'machineId' 'USAGERATIO_MACHINE_ID' ([Environment]::MachineName)
$groupId = Get-Setting $config 'groupId' 'USAGERATIO_GROUP_ID'
$cost = Get-BoolSetting $config 'cost' 'USAGERATIO_COST'
$claudeDirs = Get-Setting $config 'claudeDirs' 'USAGERATIO_CLAUDE_DIRS' ([string]$env:CLAUDE_CONFIG_DIR)
$codexDirs = Get-Setting $config 'codexDirs' 'USAGERATIO_CODEX_DIRS' ([string]$env:CODEX_HOME)
# Which account was given what so far this cycle (clients/shared/ccusage-providers.cjs
# buildReport): ccusage's logs do not say which account made them, so a report
# gives the account logged in now only what is new since the previous one.
$stateFile = [Environment]::GetEnvironmentVariable('USAGERATIO_STATE_FILE')
if (-not $stateFile) { $stateFile = Join-Path (Split-Path -Parent $ConfigPath) 'accounts-state.json' }
$headers = @{ Authorization = "Bearer $apiToken" }

# Windows PowerShell 5.1 on older systems does not offer TLS 1.2 by default.
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch { Write-Verbose "Older systems may not know TLS 1.2 by this name; the request will tell. ($($_.Exception.Message))" }

if (-not $groupId -or -not $machineId) {
  Write-UsageLog "ERROR: machineId and groupId must be set in $ConfigPath"
  exit 2
}
if (-not $DryRun -and -not $apiToken) {
  Write-UsageLog "ERROR: apiToken is not set in $ConfigPath"
  exit 2
}
if (-not (Test-Path -LiteralPath $parserPath)) {
  Write-UsageLog "ERROR: $parserPath is missing; install it next to this script"
  exit 2
}
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCommand) {
  Write-UsageLog 'ERROR: Node.js was not found (it is required by ccusage and the JSON parser)'
  exit 2
}

# --- Provider snapshots -------------------------------------------------------

$providersJson = $null
# Each provider's split by model, the snapshot's split by day, and (opted in) by
# cost, as JSON; only ccusage readings have them.
$modelsJson = $null
$daysJson = $null
$costsJson = $null
if ($Providers) {
  try {
    $providersJson = $Providers | & $nodeCommand.Source $parserPath validate
    if ($LASTEXITCODE -ne 0) { throw 'Invalid provider JSON.' }
  } catch {
    Write-UsageLog "ERROR: -Providers is invalid: $($_.Exception.Message)"
    exit 3
  }
} elseif ($Tokens -ne '') {
  if ($Tokens -notmatch '^([A-Za-z0-9._-]+)=(\d+)$') {
    Write-UsageLog "ERROR: -Tokens takes provider=count, e.g. -Tokens claude=1234 (got: '$Tokens')"
    exit 3
  }
  $tokensProvider = $Matches[1]
  $tokensCount = [decimal]$Matches[2]
  if ($tokensCount -gt 9007199254740991) {
    Write-UsageLog "ERROR: -Tokens exceeds JSON's safe integer range: $tokensCount"
    exit 3
  }
  $providersJson = @{ $tokensProvider = [long]$tokensCount } | ConvertTo-Json -Compress
} else {
  try {
    if (-not $apiToken) { throw 'apiToken is required to read the current cycle before running ccusage.' }
    $cycleResponse = Invoke-RestMethod -Uri $apiUrl -Method Get -Headers $headers -TimeoutSec 30 -UseBasicParsing
    $sinceDate = [string]$cycleResponse.cycle.sinceDate
    $timeZone = [string]$cycleResponse.cycle.timeZone
    $fallbackProviders = @($cycleResponse.providers) -join ','
    if (-not $sinceDate -or -not $timeZone) { throw 'The server did not return a complete cycle.' }
    # PowerShell 7 turns ISO date strings of a JSON response into DateTime values; 5.1 keeps the string.
    $cycleStart = $cycleResponse.cycle.start
    if ($cycleStart -is [DateTime]) {
      $cycleStart = $cycleStart.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture)
    }
    # The server takes a provider per logged-in account; an older one lists no such feature.
    $accounts = @($cycleResponse.features) -contains 'accounts'
    $usageArgs = @{
      SinceDate         = $sinceDate
      TimeZone          = $timeZone
      FallbackProviders = $fallbackProviders
      CycleStart        = [string]$cycleStart
      Cost              = $cost
      ClaudeDirs        = $claudeDirs
      CodexDirs         = $codexDirs
      Accounts          = $accounts
      StateFile         = $stateFile
      # A dry run reads the ledger but keeps none of it: the next real report starts where the last one ended.
      Commit            = -not $DryRun
    }
    $providersJson = Read-ProviderUsage @usageArgs
  } catch {
    Write-UsageLog "ERROR: ccusage could not be read: $($_.Exception.Message)"
    exit 3
  }
}

# --- Payload ------------------------------------------------------------------

$timestamp = [DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", [Globalization.CultureInfo]::InvariantCulture)
$providerMap = $providersJson | ConvertFrom-Json
$report = [ordered]@{
  machineId = $machineId
  groupId   = $groupId
  timestamp = $timestamp
  providers = $providerMap
}
if ($modelsJson -and $modelsJson.Trim() -ne '{}') {
  try { $report.models = $modelsJson | ConvertFrom-Json } catch { Write-Verbose "A damaged split by model is dropped; the totals still go out. ($($_.Exception.Message))" }
}
if ($daysJson -and $daysJson.Trim() -ne '{}') {
  try { $report.days = $daysJson | ConvertFrom-Json } catch { Write-Verbose "A damaged split by day is dropped; the totals still go out. ($($_.Exception.Message))" }
}
if ($costsJson) {
  try {
    $costsParsed = $costsJson | ConvertFrom-Json
    if (@($costsParsed.costs.PSObject.Properties).Count -gt 0) { $report.costs = $costsParsed.costs }
    if (@($costsParsed.modelCosts.PSObject.Properties).Count -gt 0) { $report.modelCosts = $costsParsed.modelCosts }
  } catch { Write-Verbose "A damaged split by cost is dropped; the totals still go out. ($($_.Exception.Message))" }
}
# The report's own mode/interval (lib/validation.ts ReportMode): "manual" for
# -OutputMode Manual (clients/manual/report-usage.ps1, and the one-shot report),
# "auto" otherwise (clients/auto/report-usage.ps1, which sets
# USAGERATIO_INTERVAL_MINUTES to match its scheduled task). Health on the
# dashboard treats a manual machine differently: it is never "late", since it
# has no schedule to miss. "auto" (the server's default when absent) is left out.
if ($OutputMode -eq 'Manual') {
  $report.mode = 'manual'
} else {
  $intervalMinutes = 0
  if ([int]::TryParse($env:USAGERATIO_INTERVAL_MINUTES, [ref]$intervalMinutes) -and $intervalMinutes -ge 5 -and $intervalMinutes -le 1440) {
    $report.intervalMinutes = $intervalMinutes
  }
}
# The split by day and hour nests six levels deep; ConvertTo-Json stops at two by default.
$payload = $report | ConvertTo-Json -Compress -Depth 8

if ($DryRun) {
  Write-Output $payload
  exit 0
}

# --- Send ---------------------------------------------------------------------

# Sent as bytes: 5.1 would otherwise encode the body as Latin-1 and break accented names.
$body = [Text.Encoding]::UTF8.GetBytes($payload)
function Send-Report {
  try {
    $response = Invoke-WebRequest -Uri $apiUrl -Method Post -Headers $headers -Body $body `
      -ContentType 'application/json; charset=utf-8' -TimeoutSec 30 -UseBasicParsing
    return @{ Status = [int]$response.StatusCode; Text = [string]$response.Content }
  } catch {
    $status = 0
    $text = $_.Exception.Message
    # 5.1 throws WebException, 7+ throws HttpResponseException; both expose .Response.StatusCode.
    if ($_.Exception.PSObject.Properties['Response'] -and $_.Exception.Response) {
      try { $status = [int]$_.Exception.Response.StatusCode } catch { Write-Verbose "Not every error carries a status code; 0 stands for none. ($($_.Exception.Message))" }
    }
    if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $text = $_.ErrorDetails.Message }
    return @{ Status = $status; Text = $text }
  }
}

$maxAttempts = 3
$result = $null
for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
  $result = Send-Report
  # Retry only what can heal by itself: no connection, timeouts, throttling, server errors.
  $transient = ($result.Status -eq 0) -or ($result.Status -eq 408) -or ($result.Status -eq 429) -or ($result.Status -ge 500)
  if (-not $transient -or $attempt -eq $maxAttempts) { break }
  Start-Sleep -Seconds 5
}

if ($result.Status -eq 200 -or $result.Status -eq 201) {
  $note = ''
  if ($result.Status -eq 200) { $note = ' (already stored)' }
  Write-UsageLog "OK: $providersJson as $machineId/$groupId$note"
  if ($OutputMode -eq 'Manual') {
    $providerCount = @($providerMap.PSObject.Properties).Count
    Write-Host "$([char]0x2705) Sync successful: $providerCount providers sent.$note" -ForegroundColor Green
  }
  exit 0
}

$text = ([string]$result.Text -replace '\s+', ' ')
if ($text.Length -gt 300) { $text = $text.Substring(0, 300) }
if ($result.Status -eq 0) {
  Write-UsageLog "ERROR: could not reach ${apiUrl}: $text"
} else {
  Write-UsageLog "ERROR: server answered HTTP $($result.Status): $text"
}
exit 1
