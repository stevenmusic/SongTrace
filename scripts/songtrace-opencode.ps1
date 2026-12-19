[CmdletBinding()]
param(
    [ValidateSet('Plan','Check','Publish')][string]$Action = 'Check',
    [string]$Model = 'opencode/deepseek-v4.1-flash-free'
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    function Invoke-Git {
        & git @args
        if ($LASTEXITCODE -ne 0) { throw "Git failed with exit code $LASTEXITCODE." }
    }
    function Assert-Clean {
        if (Invoke-Git status --porcelain --untracked-files=all) {
            throw 'Working tree is not clean. Review and commit intended files before publishing.'
        }
    }
    $checks = @('piano-frame','piano-phrases','piano-motion','piano-left','exports','performance-timing')
    if ($Action -eq 'Plan') {
        $origin = Invoke-Git remote get-url origin
        if ($origin -cne 'https://github.com/stevenmusic/SongTrace.git') { throw 'Unexpected SongTrace origin.' }
        Assert-Clean
        $cfg = Get-Content -LiteralPath 'opencode.jsonc' -Raw | ConvertFrom-Json
        foreach ($permission in @('edit','shell','external_directory','webfetch','websearch','subagent')) {
            $rule = @($cfg.permissions | Where-Object { $_.action -eq $permission } | Select-Object -Last 1)
            if ($rule.Count -ne 1 -or $rule[0].resource -ne '*' -or $rule[0].effect -ne 'deny') {
                throw "The local planning config must deny $permission."
            }
        }
        & opencode.cmd run --standalone --agent plan --model $Model --file 'docs/piano-structure-frame.md' --file 'js/arrange/piano-frame.js' --file 'tests/piano-frame.mjs' 'Plan one conservative piano-arrangement improvement after v65 based only on the attached public files. Do not edit. Preserve beginner/intermediate, lead melody and harmony. Give baseline, acceptance/rejection tests and a held-out evaluation. Separate proposals from verified results.'
        if ($LASTEXITCODE -ne 0) { throw 'OpenCode did not complete the plan. Nothing was pushed.' }
        return
    }
    if ($Action -eq 'Publish') {
        $origin = Invoke-Git remote get-url origin
        $pushUrl = Invoke-Git remote get-url --push origin
        if ($origin -cne 'https://github.com/stevenmusic/SongTrace.git' -or $pushUrl -cne $origin) { throw 'Unexpected push destination.' }
        $branch = Invoke-Git branch --show-current
        if ($branch -cnotmatch '^opencode/[a-z0-9][a-z0-9._/-]*$') { throw 'Publish is restricted to an opencode/ branch.' }
        Assert-Clean
        $head = Invoke-Git rev-parse HEAD
        $base = Invoke-Git merge-base $head origin/main
        Invoke-Git diff --check $base $head
    }
    Invoke-Git diff --check
    Invoke-Git diff --cached --check
    foreach ($check in $checks) {
        Write-Host "Checking $check"
        & node "tests/$check.mjs"
        if ($LASTEXITCODE -ne 0) { throw "Failed: $check. Nothing was pushed." }
    }
    if ($Action -eq 'Publish') {
        Assert-Clean
        if ((Invoke-Git rev-parse HEAD) -cne $head -or (Invoke-Git branch --show-current) -cne $branch) {
            throw 'Branch or commit changed during tests. Nothing was pushed.'
        }
        # Push the exact tested commit. Never force-push or push main.
        Invoke-Git push --no-follow-tags origin "${head}:refs/heads/$branch"
        $remote = Invoke-Git ls-remote --exit-code origin "refs/heads/$branch"
        if (($remote -split '\s+')[0] -cne $head) { throw 'Push could not be independently verified.' }
        Write-Host "Verified remote branch $branch at $head"
    }
}
finally {
    Pop-Location
}
