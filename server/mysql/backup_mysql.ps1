# 肖肖账本 · MySQL 每日备份脚本（在服务器上以管理员运行）
# 输出目录 C:\deskpet\ledger\backup，保留最近 14 天；配合计划任务 LedgerMysqlBackup 每日 03:00 执行。
# root 凭据从服务器本地文件读取，脚本内不含任何明文密码。
$ErrorActionPreference = "Continue"
$dump = "C:\deskpet\mysql\mysql-8.0.29-winx64\bin\mysqldump.exe"
$pwdFile = "C:\deskpet\mysql\root_password.txt"
$dir = "C:\deskpet\ledger\backup"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$rootPwd = (Get-Content $pwdFile -Raw).Trim()
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$out = Join-Path $dir ("ledger_app-" + $stamp + ".sql")
& $dump -u root "--password=$rootPwd" -h 127.0.0.1 --single-transaction --routines `
  --default-character-set=utf8mb4 --databases ledger_app "--result-file=$out" 2>&1
if ((Test-Path $out) -and (Get-Item $out).Length -gt 1000) {
    Write-Output ("BACKUP_OK " + $out + " " + (Get-Item $out).Length)
} else {
    Write-Output "BACKUP_FAILED"
}
Get-ChildItem $dir -Filter "ledger_app-*.sql" | Where-Object {
    $_.LastWriteTime -lt (Get-Date).AddDays(-14)
} | Remove-Item -Force
