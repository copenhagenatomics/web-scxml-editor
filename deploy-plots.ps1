# Builds the read-only SCXML viewer from this working tree and copies it into a
# Plots checkout, which serves it at /scxml-editor/ and embeds it in the machine
# System Info page. For local testing of unreleased viewer changes only: Plots
# release builds download the released scxml-viewer-<tag>-r.tar.gz pinned in its
# scxml-viewer.json (see .github/workflows/release.yml), and public/scxml-editor/
# is git-ignored there. Don't commit this output.
param(
    [string]$PlotsPath = "C:\Users\Saurabh Abhyankar\Work\Plots"
)

if (-not (Test-Path (Join-Path $PlotsPath "nuxt.config.ts"))) {
    Write-Error "Not a Plots checkout: $PlotsPath"
    exit 1
}
$dest = Join-Path $PlotsPath "public\scxml-editor"

if (Test-Path "out") {
    Remove-Item -Recurse -Force "out"
}

# Read-only is baked into the bundle at build time (src/lib/read-only.ts), so the
# copy Plots serves can't be switched into edit mode. Plots serves it under
# /scxml-editor, not at its site root (next.config.ts basePath).
$env:NEXT_PUBLIC_SCXML_READ_ONLY = "true"
$env:SCXML_EDITOR_BASE_PATH = "/scxml-editor"
try {
    npm run build
    $buildExitCode = $LASTEXITCODE
} finally {
    # Don't leave them set in a dot-sourced session: a later deploy.ps1 run there
    # would otherwise produce a read-only LoopControl build.
    Remove-Item Env:NEXT_PUBLIC_SCXML_READ_ONLY -ErrorAction SilentlyContinue
    Remove-Item Env:SCXML_EDITOR_BASE_PATH -ErrorAction SilentlyContinue
}
if ($buildExitCode -ne 0) { exit $buildExitCode }

if (Test-Path $dest) {
    Remove-Item -Recurse -Force $dest
}
New-Item -ItemType Directory -Force $dest | Out-Null
Copy-Item -Recurse -Force "out\*" "$dest\"

Write-Host "Deployed read-only viewer to $dest"
