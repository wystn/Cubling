# Makes installer\out\Cubling-<version>-setup.exe. Needs Node.js, the .NET 10 SDK and Inno Setup 7.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$out = "$PSScriptRoot\out"
$app = "$out\app"
function Invoke-Step([scriptblock]$step) {
    & $step
    if ($LASTEXITCODE) { throw "Failed: $step" }
}

$iscc = "$env:LOCALAPPDATA\Programs\Inno Setup 7\ISCC.exe", "$env:ProgramFiles\Inno Setup 7\ISCC.exe" | Where-Object { Test-Path $_ } | Select-Object -First 1
if (!$iscc) { throw 'Inno Setup 7 was not found. Install it with: winget install JRSoftware.InnoSetup.7' }
if (Test-Path $out) { Remove-Item $out -Recurse }

Invoke-Step { npm --prefix "$root\web" ci }
Invoke-Step { npm --prefix "$root\web" run build }
# The .NET runtime goes along, so nothing else has to be installed. PathMap and no .pdb: no folder names of this PC in the program.
Invoke-Step { dotnet publish "$root\app" -c Release -r win-x64 --self-contained -o $app "-p:PathMap=$root\app=/app" -p:DebugType=none -p:SatelliteResourceLanguages=en }

# The licenses of everything inside.
$packages = (dotnet nuget locals global-packages --list) -replace '^global-packages: ', ''
$runtime = (Get-Content "$app\Cubling.runtimeconfig.json" -Raw | ConvertFrom-Json).runtimeOptions.includedFrameworks[0].version
$webview = ([xml](Get-Content "$root\app\Cubling.csproj" -Raw)).SelectSingleNode('//PackageReference[@Include="Microsoft.Web.WebView2"]').Version
$licenses = New-Item -ItemType Directory "$app\licenses"
$from = [ordered]@{
    'Cubling.txt' = "$root\LICENSE"
    'Cubling-third-party.txt' = "$root\THIRD-PARTY-NOTICES.txt"
    'dotnet.txt' = "$packages\microsoft.netcore.app.runtime.win-x64\$runtime\LICENSE.TXT"
    'dotnet-third-party.txt' = "$packages\microsoft.netcore.app.runtime.win-x64\$runtime\THIRD-PARTY-NOTICES.TXT"
    'dotnet-desktop.txt' = "$packages\microsoft.windowsdesktop.app.runtime.win-x64\$runtime\LICENSE"
    'webview2.txt' = "$packages\microsoft.web.webview2\$webview\LICENSE.txt"
    'webview2-third-party.txt' = "$packages\microsoft.web.webview2\$webview\NOTICE.txt"
}
foreach ($name in $from.Keys) { Copy-Item $from[$name] "$licenses\$name" }

Invoke-Step { & $iscc /Qp "$PSScriptRoot\Cubling.iss" }
Get-Item "$out\*-setup.exe" | ForEach-Object { "$($_.FullName) ($([math]::Round($_.Length / 1MB, 1)) MB)" }
