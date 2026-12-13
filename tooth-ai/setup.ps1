# Windows x64, portable runtime inside the extracted viewer folder.
$ErrorActionPreference="Stop"
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
function Confirm-ArchiveHash($Path,$Expected) {
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Expected) {
        throw "Checksum failed for $Path"
    }
}
Confirm-ArchiveHash "tooth-ai/toothseg-semantic.npz" "72aba7efd63ed0e09bfac2df8b20c5bf75e786f83b8808684673ed41f004a248"
Confirm-ArchiveHash "tooth-ai/toothseg-instance.npz" "be7e35effaee8fd0d0e2d5152b2507ffe9eee4e57c454f1705b99102998da92b"
Confirm-ArchiveHash "tooth-ai/fdi_pair_distrs.json" "82ab04892277d36013be5ba9763ac334ea073fca7ebe8679086f1e33ed64ff29"
if (-not (Test-Path -LiteralPath "tooth-ai/runtime/Lib/site-packages/pip/__init__.py")) {
    Write-Host "Installing portable Python in this folder..."
    curl.exe -fLsS --max-time 180 --retry 2 "https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip" -o "tooth-ai/python.zip"
    if($LASTEXITCODE) {throw "Cannot fetch Python"}
    Confirm-ArchiveHash "tooth-ai/python.zip" "4ACBED6DD1C744B0376E3B1CF57CE906F9DC9E95E68824584C8099A63025A3C3"
    Expand-Archive -LiteralPath "tooth-ai/python.zip" -DestinationPath "tooth-ai/runtime" -Force
    if((Get-AuthenticodeSignature -FilePath "tooth-ai/runtime/python.exe").Status -ne "Valid") {throw "Verify Python signature"}
    $pkg=(Invoke-RestMethod "https://pypi.org/pypi/pip/25.2/json").urls | Where-Object packagetype -EQ "bdist_wheel" | Select-Object -First 1
    if($pkg.url -notlike "https://files.pythonhosted.org/*"){throw "Wrong pip source"}
    curl.exe -fLsS --max-time 90 --retry 2 $pkg.url -o "tooth-ai/pip.zip"
    if($LASTEXITCODE) {throw "Cannot fetch pip"}
    Confirm-ArchiveHash "tooth-ai/pip.zip" "6D67A2B4E7F14D8B31B8B52648866FA717F45A1EB70E83002F4331D07E953717"
    Expand-Archive -LiteralPath "tooth-ai/pip.zip" -DestinationPath "tooth-ai/runtime/Lib/site-packages" -Force
    Add-Content -LiteralPath "tooth-ai/runtime/python312._pth" -Value "Lib/site-packages"
}
$python="tooth-ai/runtime/python.exe"
$opts=@("--only-binary=:all:","--disable-pip-version-check","--no-cache-dir","--no-warn-script-location","--timeout","120")
& $python -m pip install @opts numpy==2.2.6 scipy==1.15.3
if($LASTEXITCODE) {throw "Could not install numerical libraries"}
Write-Host "Installing PyTorch. This can take several GB. Keep this window open."
& $python -m pip install @opts torch==2.8.0+cu126 --index-url https://download.pytorch.org/whl/cu126
if($LASTEXITCODE) {throw "Could not install PyTorch"}
& $python -B -c "import torch, scipy, numpy; print('GPU' if torch.cuda.is_available() else 'CPU mode')"
if($LASTEXITCODE) {throw "Runtime check failed"}
