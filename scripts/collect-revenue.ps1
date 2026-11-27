$ErrorActionPreference='Stop'
$dir=Join-Path $PSScriptRoot '../dist/data'
$snapshot=Get-Content -Raw -Encoding UTF8 (Join-Path $dir 'snapshot.json') | ConvertFrom-Json
$source='https://openapi.twse.com.tw/v1/opendata/t187ap05_L'
$csvSource='https://mopsfin.twse.com.tw/opendata/t187ap05_L.csv'
$data=Invoke-RestMethod -Uri $source -TimeoutSec 30
$response=Invoke-WebRequest -UseBasicParsing -Uri $csvSource -TimeoutSec 30
$csvText=[Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray()).TrimStart([char]0xfeff)
$csv=$csvText | ConvertFrom-Csv
$rows=foreach($s in $snapshot.stocks){
  $a=@($data | Where-Object {$_.'公司代號' -eq $s.code})
  $b=@($csv | Where-Object {$_.'公司代號' -eq $s.code})
  if($a.Count -ne 1 -or $b.Count -ne 1){throw "Missing or duplicate company $($s.code)"}
  $fields=@('公司代號','資料年月','出表日期','營業收入-當月營收','營業收入-去年當月營收','營業收入-去年同月增減(%)','備註')
  foreach($f in $fields){if($a[0].$f -ne $b[0].$f){throw "JSON/CSV mismatch for $($s.code) $f"}}
  if($a[0].'資料年月' -ne '11510' -or $a[0].'出表日期' -ne '1151117'){throw 'Rolling feed has moved past the pinned snapshot. Preserve the shipped historical file.'}
  $a[0] | Select-Object -Property $fields
}
$file=Join-Path $dir 'revenue.json'
$out=[ordered]@{period='2026-10';tableDate='2026-11-17';marketDate=$snapshot.asOf;source=$source;csvSource=$csvSource;rows=@($rows)}
$json=$out | ConvertTo-Json -Depth 5
[IO.File]::WriteAllText([IO.Path]::GetFullPath("$file.tmp"),$json,[Text.UTF8Encoding]::new($false))
Move-Item -Force -LiteralPath "$file.tmp" -Destination $file
Write-Output "Verified $($rows.Count) companies against both official file formats."
