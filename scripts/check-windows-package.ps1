param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('x64', 'arm64')]
    [string]$Arch,
    [switch]$RequireSignature
)

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

New-Item -ItemType Directory -Force staging | Out-Null
Copy-Item target/release/rustbuff-cli.exe staging/
Copy-Item target/release/rustbuff-cli-launcher.exe staging/
Copy-Item rustbuff/target/release/rustbuff.exe staging/
New-Item -ItemType Directory -Force upload | Out-Null
Compress-Archive -Path staging/* -DestinationPath "upload/rustbuff-windows-$Arch.zip" -Force
Copy-Item target/release/rustbuff-cli.exe "upload/rustbuff-cli-windows-$Arch.exe"
Copy-Item rustbuff/target/release/rustbuff.exe "upload/rustbuff-windows-$Arch.exe"

$setup = Get-ChildItem rustbuff/target/release/bundle/nsis -Filter '*-setup.exe' | Select-Object -First 1
if (-not $setup) { throw "NSIS installer not found" }
Copy-Item $setup.FullName "upload/rustbuff-windows-$Arch-setup.exe"
$setupPath = (Resolve-Path "upload/rustbuff-windows-$Arch-setup.exe").Path
if ($RequireSignature) {
    $sig = "$($setup.FullName).sig"
    if (-not (Test-Path $sig)) { throw "Installer signature not found: $sig" }
    if ([string]::IsNullOrWhiteSpace((Get-Content $sig -Raw))) { throw "Installer signature is empty" }
    Copy-Item $sig "upload/rustbuff-windows-$Arch-setup.exe.sig"
}
if (Test-Path staging/zip-check) { Remove-Item staging/zip-check -Recurse -Force }
Expand-Archive -Path "upload/rustbuff-windows-$Arch.zip" -DestinationPath staging/zip-check
foreach ($f in @('rustbuff-cli.exe', 'rustbuff-cli-launcher.exe', 'rustbuff.exe')) {
    if (-not (Test-Path (Join-Path 'staging/zip-check' $f))) { throw "Zip is missing $f" }
}
$bytes = [IO.File]::ReadAllBytes($setupPath)
if ($bytes.Length -lt 100000) { throw "Installer is too small" }
if ([Text.Encoding]::ASCII.GetString($bytes, 0, 2) -ne 'MZ') { throw "Installer is not a Windows executable" }
function Get-PeSubsystem([string]$Path) {
    $bytes = [IO.File]::ReadAllBytes((Resolve-Path $Path).Path)
    $pe = [BitConverter]::ToInt32($bytes, 0x3c)
    [BitConverter]::ToUInt16($bytes, $pe + 24 + 68)
}
if ((Get-PeSubsystem 'target/release/rustbuff-cli.exe') -ne 3) { throw 'rustbuff-cli.exe must use the console subsystem' }
if ((Get-PeSubsystem 'target/release/rustbuff-cli-launcher.exe') -ne 2) { throw 'rustbuff-cli-launcher.exe must use the Windows subsystem' }
function Test-CliVersion([string]$Path) {
    $resolved = (Resolve-Path $Path).Path
    $psOut = (& $resolved --version | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $psOut -notmatch 'rustbuff-cli') {
        throw "CLI smoke test failed in PowerShell for ${Path}: exit=$LASTEXITCODE out=$psOut"
    }
    $bat = Join-Path $PWD "staging/cli-version-$([IO.Path]::GetRandomFileName()).cmd"
    Set-Content -LiteralPath $bat -Value ('@"{0}" --version' -f $resolved) -Encoding ascii
    try {
        $cmdOut = (& cmd.exe /d /c $bat | Out-String).Trim()
    } finally {
        Remove-Item -LiteralPath $bat -Force -ErrorAction SilentlyContinue
    }
    if ($LASTEXITCODE -ne 0 -or $cmdOut -notmatch 'rustbuff-cli') {
        throw "CLI smoke test failed in cmd for ${Path}: exit=$LASTEXITCODE out=$cmdOut"
    }
}
Test-CliVersion 'target/release/rustbuff-cli.exe'
Test-CliVersion "upload/rustbuff-cli-windows-$Arch.exe"
Write-Output "Windows packaging checks passed for $Arch"
