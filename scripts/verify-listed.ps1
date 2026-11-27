# Cross-check the published universe against the exchange's second CSV delivery.
$ErrorActionPreference = 'Stop'
$dir = Join-Path $PSScriptRoot '../dist/data'
$universe = Get-Content -Raw -Encoding UTF8 (Join-Path $dir 'listed.json') | ConvertFrom-Json
$income = Get-Content -Raw -Encoding UTF8 (Join-Path $dir 'listed-revenue.json') | ConvertFrom-Json
function Get-Table($dataset) {
  $csv = (Invoke-WebRequest -UseBasicParsing "https://mopsfin.twse.com.tw/opendata/$dataset.csv").Content
  if ($csv -is [byte[]]) { $csv=[Text.Encoding]::UTF8.GetString($csv) }
  $rows = $csv.TrimStart([char]0xfeff) | ConvertFrom-Csv
  $byCode = @{}
  foreach ($row in $rows) {
    if ($byCode.ContainsKey($row.公司代號)) { throw 'Duplicate source code' }
    $byCode[$row.公司代號]=$row
  }
  return $byCode
}
$master=Get-Table 't187ap03_L'
$eps=Get-Table 't187ap14_L'
$reports=Get-Table 't187ap05_L'
if ($master.Count -ne $universe.stocks.Count) {throw 'The rolling source master has changed.'}
foreach($s in $universe.stocks) {
  $m=$master[$s.code]
  if (!$m -or $m.出表日期 -ne '1151127' -or $m.公司簡稱.Trim() -cne $s.officialName -or [int]$m.產業別 -ne $s.industry) {throw "Master mismatch $($s.code)"}
  $r=$eps[$s.code]
  if($r -and $r.年度 -eq '115' -and $r.季別 -eq '3'){
    if($r.出表日期 -ne '1151128' -or $r.'基本每股盈餘(元)' -cne $s.rawEps){throw "EPS mismatch $($s.code)"}
  }elseif($null -ne $s.eps){throw "Unexpected EPS $($s.code)"}
}
foreach($r in $income.rows){
  $s=$reports[$r.公司代號]
  foreach($field in $r.PSObject.Properties.Name){
    if($r.$field -cne $s.$field){throw "Revenue mismatch $($r.公司代號) $field"}
  }
}
Write-Output "CSV PASS: $($master.Count) company identifiers and EPS joins; $($income.rows.Count) revenue source records."
