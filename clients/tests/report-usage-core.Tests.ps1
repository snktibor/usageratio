<#
.SYNOPSIS
  Pester 5 tests for clients/shared/report-usage-core.ps1.

.DESCRIPTION
  Runs on Windows PowerShell 5.1 and PowerShell 7+, on Windows, macOS and
  Linux. report-usage-core.ps1 is always invoked as a real child process via
  -File (never dot-sourced, `&`-called or run through -Command/
  -EncodedCommand): it ends with `exit N`, and -File is the one invocation
  mode where that reliably becomes the child process's own exit code, which
  is what the tests below assert on. Dot-sourcing or `&`-calling it would
  instead tear down (or silently not propagate the exit code of) the Pester
  host itself.

  A temp "home" directory stands in for $env:USERPROFILE (so config/log
  files never touch the real machine), and a temp "tools" directory is put
  in front of PATH with a fake ccusage/npx: USAGERATIO_CCUSAGE=global makes
  report-usage-core.ps1 call the fake ccusage directly, and the fake npx
  always fails so that fallback path can never be silently used instead.
  Windows gets the .cmd shims; PowerShell 7 on macOS/Linux cannot run those,
  so it gets the extension-less shell script shims instead (report-usage-
  core.ps1's own `Get-Command ccusage.cmd` / `Get-Command ccusage` fallback
  already picks whichever exists).
#>

BeforeAll {
    $script:OnWindows = $PSVersionTable.PSVersion.Major -le 5 -or $IsWindows
    # Nested: Windows PowerShell 5.1's Join-Path takes a single child path.
    $script:RepoRoot = (Resolve-Path (Join-Path (Join-Path $PSScriptRoot '..') '..')).Path
    $script:CorePath = Join-Path $script:RepoRoot 'clients/shared/report-usage-core.ps1'
    $script:FixturesPath = Join-Path $PSScriptRoot 'fixtures'
    # The exact host (powershell.exe or pwsh) running this Pester suite, so the
    # child process we spawn per test exercises the same PowerShell edition.
    $script:HostExe = (Get-Process -Id $PID).Path

    if (-not (Test-Path -LiteralPath $script:CorePath)) {
        throw "report-usage-core.ps1 not found at $script:CorePath"
    }

    # --- A fake ccusage/npx on PATH ------------------------------------------
    $script:ToolsDir = Join-Path ([IO.Path]::GetTempPath()) ("usageratio-ci-shim-" + [Guid]::NewGuid())
    New-Item -ItemType Directory -Path $script:ToolsDir -Force | Out-Null
    $shimSource = Join-Path $script:RepoRoot 'scripts/ci/shim'
    if ($script:OnWindows) {
        Copy-Item -LiteralPath (Join-Path $shimSource 'ccusage.cmd') -Destination $script:ToolsDir
        Copy-Item -LiteralPath (Join-Path $shimSource 'npx.cmd') -Destination $script:ToolsDir
        $script:CcusagePath = Join-Path $script:ToolsDir 'ccusage.cmd'
        $script:NpxPath = Join-Path $script:ToolsDir 'npx.cmd'
    } else {
        Copy-Item -LiteralPath (Join-Path $shimSource 'ccusage') -Destination $script:ToolsDir
        Copy-Item -LiteralPath (Join-Path $shimSource 'npx') -Destination $script:ToolsDir
        $script:CcusagePath = Join-Path $script:ToolsDir 'ccusage'
        $script:NpxPath = Join-Path $script:ToolsDir 'npx'
        # A comma-separated list here would be misparsed as a single literal
        # argument by the native-command tokenizer; pass them space-separated.
        & chmod +x $script:CcusagePath $script:NpxPath
    }

    # --- Environment: a temp home, log file and PATH -------------------------
    $script:OriginalPath = $env:Path
    $script:OriginalUserProfile = $env:USERPROFILE
    $script:OriginalLogFile = $env:USAGERATIO_LOG_FILE
    $script:OriginalCcusageMode = $env:USAGERATIO_CCUSAGE
    $script:OriginalFixturesEnv = $env:USAGERATIO_CI_FIXTURES

    $script:HomeDir = Join-Path ([IO.Path]::GetTempPath()) ("usageratio-ci-home-" + [Guid]::NewGuid())
    New-Item -ItemType Directory -Path $script:HomeDir -Force | Out-Null
    $script:LogFile = Join-Path $script:HomeDir 'usageratio.log'

    $env:Path = "$script:ToolsDir$([IO.Path]::PathSeparator)$env:Path"
    $env:USERPROFILE = $script:HomeDir
    $env:USAGERATIO_LOG_FILE = $script:LogFile
    $env:USAGERATIO_CCUSAGE = 'global'
    $env:USAGERATIO_CI_FIXTURES = $script:FixturesPath

    # A config with just enough to pass validation for the -Providers/-Tokens
    # tests, which never read apiUrl/apiToken.
    $script:ConfigPath = Join-Path $script:HomeDir 'config.json'
    @{ machineId = 'test-machine'; groupId = 'Test Group' } | ConvertTo-Json -Compress |
        Set-Content -LiteralPath $script:ConfigPath -Encoding UTF8

    # A config missing groupId, for the "bad config" case.
    $script:BadConfigPath = Join-Path $script:HomeDir 'config-missing-group.json'
    @{ machineId = 'test-machine' } | ConvertTo-Json -Compress |
        Set-Content -LiteralPath $script:BadConfigPath -Encoding UTF8

    # Runs report-usage-core.ps1 as a genuine child process, via -File, and
    # returns its exit code and combined stdout/stderr.
    #
    # This has to be a real child process: report-usage-core.ps1 ends with
    # `exit N`, and `exit` inside a script that is merely `&`-called (as
    # opposed to being the process's own top-level -File script) only sets
    # $LASTEXITCODE without terminating anything -- it would either kill this
    # Pester host (if dot-sourced/run in-process) or silently fail to surface
    # the real exit code (if run via -Command/-EncodedCommand). -File is the
    # one invocation mode where `exit N` reliably becomes the process's own
    # exit code, which is what $LASTEXITCODE below then captures.
    #
    # Windows PowerShell 5.1 needs two workarounds that pwsh does not:
    # - it passes a native argument's embedded double quotes through
    #   unescaped, so '{"claude":1}' would reach the child as {claude:1};
    #   they are escaped by hand there.
    # - it turns every redirected stderr line of a native command into an
    #   error record, which the `stop` preference GitHub Actions sets makes
    #   terminating; a powershell.exe child with redirected output can write
    #   progress to stderr as CLIXML. So the preference is relaxed here, and
    #   Output keeps stdout only.
    function Invoke-Core {
        param([string[]]$Arguments)
        $ErrorActionPreference = 'Continue'
        if ($PSVersionTable.PSVersion.Major -le 5) {
            $Arguments = @($Arguments | ForEach-Object { $_ -replace '"', '\"' })
        }
        $exeArgs = @('-NoProfile', '-NoLogo', '-NonInteractive', '-File', $script:CorePath) + $Arguments
        $output = & $script:HostExe @exeArgs 2>&1
        [PSCustomObject]@{
            ExitCode = $LASTEXITCODE
            Output   = ($output | Where-Object { $_ -isnot [System.Management.Automation.ErrorRecord] } | Out-String)
        }
    }
}

AfterAll {
    $env:Path = $script:OriginalPath
    $env:USERPROFILE = $script:OriginalUserProfile
    $env:USAGERATIO_LOG_FILE = $script:OriginalLogFile
    $env:USAGERATIO_CCUSAGE = $script:OriginalCcusageMode
    $env:USAGERATIO_CI_FIXTURES = $script:OriginalFixturesEnv
    Remove-Item -LiteralPath $script:ToolsDir -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $script:HomeDir -Recurse -Force -ErrorAction SilentlyContinue
}

Describe 'report-usage-core.ps1 -DryRun' {
    It 'sends the given -Providers JSON straight through and prints machineId/groupId/providers' {
        $result = Invoke-Core -Arguments @('-DryRun', '-Providers', '{"claude":1234}', '-ConfigPath', $script:ConfigPath)

        $result.ExitCode | Should -Be 0
        $payload = $result.Output | ConvertFrom-Json
        $payload.machineId | Should -Be 'test-machine'
        $payload.groupId | Should -Be 'Test Group'
        $payload.providers.claude | Should -Be 1234
    }

    It 'turns -Tokens provider=count into a one-provider payload' {
        $result = Invoke-Core -Arguments @('-DryRun', '-Tokens', 'claude=5', '-ConfigPath', $script:ConfigPath)

        $result.ExitCode | Should -Be 0
        $payload = $result.Output | ConvertFrom-Json
        $payload.machineId | Should -Be 'test-machine'
        $payload.groupId | Should -Be 'Test Group'
        $payload.providers.claude | Should -Be 5
    }

    It 'rejects a -Tokens value without provider=count with exit code 3' {
        $result = Invoke-Core -Arguments @('-DryRun', '-Tokens', '5', '-ConfigPath', $script:ConfigPath)

        $result.ExitCode | Should -Be 3
    }

    It 'rejects malformed -Providers JSON with exit code 3' {
        $result = Invoke-Core -Arguments @('-DryRun', '-Providers', 'not-json', '-ConfigPath', $script:ConfigPath)

        $result.ExitCode | Should -Be 3
    }

    It 'rejects a config missing groupId/machineId with exit code 2' {
        $result = Invoke-Core -Arguments @('-DryRun', '-Providers', '{"claude":1}', '-ConfigPath', $script:BadConfigPath)

        $result.ExitCode | Should -Be 2
    }
}

Describe 'the fake ccusage/npx used above' {
    It 'the ccusage shim prints the daily and blocks fixtures as valid JSON' {
        $daily = & $script:CcusagePath 'daily' 2>&1 | Out-String
        $blocks = & $script:CcusagePath 'blocks' 2>&1 | Out-String

        { $daily | ConvertFrom-Json } | Should -Not -Throw
        { $blocks | ConvertFrom-Json } | Should -Not -Throw
        (($daily | ConvertFrom-Json).daily).Count | Should -BeGreaterThan 0
    }

    It 'the npx shim always fails, so the ccusage fallback path is never silently skipped' {
        # The shim's stderr line would be a terminating error on Windows PowerShell 5.1 (see Invoke-Core).
        $ErrorActionPreference = 'Continue'
        & $script:NpxPath '--yes' 'ccusage@latest' 'daily' 2>&1 | Out-Null

        $LASTEXITCODE | Should -Be 1
    }
}

Describe 'report-usage-core.ps1 with accounts' {
    BeforeAll {
        # A stub /api/usage: GET answers the cycle, listing the accounts feature
        # unless the path starts with /old (an older server). Started with Node,
        # which the core needs anyway; it writes the port it got to a file.
        $script:StubDir = Join-Path ([IO.Path]::GetTempPath()) ("usageratio-ci-stub-" + [Guid]::NewGuid())
        New-Item -ItemType Directory -Path $script:StubDir -Force | Out-Null
        $stubScript = Join-Path $script:StubDir 'stub.js'
        $portFile = Join-Path $script:StubDir 'port'
        @'
const http = require("node:http");
const fs = require("node:fs");
const server = http.createServer((request, response) => {
  const old = request.url.startsWith("/old");
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify({
    tokenMode: "snapshot",
    ...(old ? {} : { features: ["accounts"] }),
    providers: ["claude"],
    cycle: { start: "2026-01-05T00:00:00.000Z", sinceDate: "2026-01-05", timeZone: "UTC" },
  }));
});
server.listen(0, "127.0.0.1", () => fs.writeFileSync(process.argv[2], String(server.address().port)));
'@ | Set-Content -LiteralPath $stubScript -Encoding ASCII
        $node = (Get-Command node).Source
        $startArgs = @{ FilePath = $node; ArgumentList = @("`"$stubScript`"", "`"$portFile`""); PassThru = $true }
        # -WindowStyle exists on Windows only: elsewhere there is no console window to hide.
        if ($script:OnWindows) { $startArgs.WindowStyle = 'Hidden' }
        $script:Stub = Start-Process @startArgs
        for ($i = 0; $i -lt 100 -and -not (Test-Path -LiteralPath $portFile); $i++) { Start-Sleep -Milliseconds 100 }
        $script:StubPort = (Get-Content -LiteralPath $portFile -Raw).Trim()

        # On macOS/Linux the variable is PATH, case and all: the suite's $env:Path does not reach it.
        $script:SavedUnixPath = $env:PATH
        if (-not $script:OnWindows) { $env:PATH = "$script:ToolsDir$([IO.Path]::PathSeparator)$env:PATH" }

        $script:ParserPath = Join-Path $script:RepoRoot 'clients/shared/ccusage-providers.cjs'
        function Get-AccountId([string]$Provider, [string]$Raw) {
            $hash = & node -e "process.stdout.write(require(process.argv[1]).accountHash(process.argv[2], process.argv[3]))" $script:ParserPath $Provider $Raw
            return "$Provider~$hash"
        }

        # Two Claude Code config directories, one account each, each with its own usage.
        $script:WorkDir = Join-Path $script:HomeDir 'claude-work'
        $script:PersonalDir = Join-Path $script:HomeDir 'claude-home'
        foreach ($entry in @(@($script:WorkDir, 'work-1', 300), @($script:PersonalDir, 'home-1', 50))) {
            New-Item -ItemType Directory -Path (Join-Path $entry[0] 'projects') -Force | Out-Null
            @{ oauthAccount = @{ accountUuid = $entry[1]; organizationUuid = 'org'; emailAddress = 'a@b.c' } } |
                ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $entry[0] '.claude.json') -Encoding ASCII
            $daily = '{"daily":[{"period":"2026-01-05","agents":[{"agent":"claude","modelsUsed":["claude-opus-5"],"totalTokens":' +
                $entry[2] + '},{"agent":"codex","modelsUsed":["gpt-5-codex"],"totalTokens":500}]}]}'
            Set-Content -LiteralPath (Join-Path $entry[0] 'ccusage-daily.json') -Value $daily -Encoding ASCII
        }
        $script:WorkId = Get-AccountId 'claude' 'work-1:org'
        $script:PersonalId = Get-AccountId 'claude' 'home-1:org'

        $writeConfig = {
            param([string]$Name, [string]$Path)
            $file = Join-Path $script:HomeDir $Name
            @{
                apiUrl     = "http://127.0.0.1:$($script:StubPort)$Path"
                apiToken   = 'test-token'
                machineId  = 'test-machine'
                groupId    = 'Test Group'
                claudeDirs = "$($script:WorkDir),$($script:PersonalDir)"
                # No Codex login anywhere: its usage goes out without an account.
                codexDirs  = (Join-Path $script:HomeDir 'no-codex')
            } | ConvertTo-Json -Compress | Set-Content -LiteralPath $file -Encoding UTF8
            return $file
        }
        $script:AccountsConfig = & $writeConfig 'config-accounts.json' '/api/usage'
        $script:OldServerConfig = & $writeConfig 'config-old-server.json' '/old/api/usage'
    }

    AfterAll {
        if (-not $script:OnWindows) { $env:PATH = $script:SavedUnixPath }
        if ($script:Stub) { Stop-Process -Id $script:Stub.Id -Force -ErrorAction SilentlyContinue }
        Remove-Item -LiteralPath $script:StubDir -Recurse -Force -ErrorAction SilentlyContinue
    }

    It 'reports each config directory''s Claude account apart, and Codex once, keeping no ledger on a dry run' {
        $result = Invoke-Core -Arguments @('-DryRun', '-ConfigPath', $script:AccountsConfig)

        $result.ExitCode | Should -Be 0 -Because (Get-Content -LiteralPath $script:LogFile -Raw -ErrorAction SilentlyContinue)
        $providers = ($result.Output | ConvertFrom-Json).providers
        $providers.($script:WorkId) | Should -Be 300
        $providers.($script:PersonalId) | Should -Be 50
        $providers.openai | Should -Be 500
        @($providers.PSObject.Properties).Count | Should -Be 3
        Test-Path -LiteralPath (Join-Path $script:HomeDir 'accounts-state.json') | Should -BeFalse
    }

    It 'sends no account to a server that does not take them' {
        $result = Invoke-Core -Arguments @('-DryRun', '-ConfigPath', $script:OldServerConfig)

        $result.ExitCode | Should -Be 0 -Because (Get-Content -LiteralPath $script:LogFile -Raw -ErrorAction SilentlyContinue)
        $providers = ($result.Output | ConvertFrom-Json).providers
        $providers.claude | Should -Be 350
        $providers.openai | Should -Be 500
        @($providers.PSObject.Properties).Count | Should -Be 2
    }
}
