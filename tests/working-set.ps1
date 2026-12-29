param([string]$ProcessIds)
$ids = $ProcessIds.Split(',') | ForEach-Object { [int]$_ }
while ($true) {
    $sum = 0L
    foreach ($proc in [System.Diagnostics.Process]::GetProcessesByName('chrome')) {
        try {
            if ($ids -contains $proc.Id) { $sum += $proc.WorkingSet64 }
        } finally { $proc.Dispose() }
    }
    if ($sum -eq 0) { break }
    Write-Output $sum
    Start-Sleep -Milliseconds 100
}
