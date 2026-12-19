# SongTrace: OpenCode planning and checked publishing

Use a clean, separate clone of the public repository. Do not use a checkout with
uncommitted work, non-public audio, annotations, student data, or secrets. In
OpenCode, planning is read-only. Never give it Git push permission.

## One-time local setup (Windows)

OpenCode v2, Git and Node.js must be on PATH. In the dedicated clone, save this
as `opencode.jsonc` and exclude it locally by adding `/opencode.jsonc` to
`.git/info/exclude`. Do not replace an existing settings file and do not
commit credentials.

```json
{
  "permissions": [
    { "action": "edit", "resource": "*", "effect": "deny" },
    { "action": "shell", "resource": "*", "effect": "deny" },
    { "action": "external_directory", "resource": "*", "effect": "deny" },
    { "action": "webfetch", "resource": "*", "effect": "deny" },
    { "action": "websearch", "resource": "*", "effect": "deny" },
    { "action": "subagent", "resource": "*", "effect": "deny" }
  ]
}
```

## Run the workflow

- **Plan:** `powershell -NoProfile -File scripts/songtrace-opencode.ps1 -Action Plan`
  uses OpenCode's Plan agent and attaches three public piano-arrangement files.
  Select a different provider with `-Model` if its free quota is exhausted.
  A failed model request doesn't create a plan and doesn't push anything.
- **Check:** `powershell -NoProfile -File scripts/songtrace-opencode.ps1 -Action Check`
  runs the piano and export smoke tests without touching GitHub.
- **Publish:** Review the diff, commit only the intended changes to an
  `opencode/...` branch, then run
  `powershell -NoProfile -File scripts/songtrace-opencode.ps1 -Action Publish`.
  The script demands a clean tree, runs checks, and pushes only the exact
  tested commit to that branch. It does not auto-commit, force-push, or merge.
  Local Git must already have authenticating permission to push.
  The check suite is a smoke gate, not approval of an arrangement or model.

For changes to piano arrangements or acoustic detection, separately compare
the same recordings of Sunny Day and Blue and White Porcelain plus an
independent holdout. Report gains and regressions per measure. Keep audio and
manual labels private, and do not present synthetic tests as real-song accuracy.
