# 肖肖账本（Ledger）

手机端优先的记账 App，核心差异点是**小票 OCR 智能识别记账**：拍下超市/店铺小票，自动识别商户、日期、金额与商品明细，推荐分类，确认后入账并保留原图凭证。

> 产品基准来自 `docs/记账App功能全景调研-20261207.md`（16 域 / 182 功能点），MVP 范围见 `docs/产品基线与MVP范围.md`。
> 源码仓库：<https://github.com/Wangjiang1998100/ledger-app>

## 功能（v0.3）
- 小票 OCR 智能识别：拍照/相册、多张批量、识别结果逐项编辑、重复账单提示、原图留存
- 3 秒手动记账：支出 / 收入 / 转账、金额、分类、支付方式、日期、备注、凭证
- 账单管理：搜索、类型筛选、按日期分组、编辑
- 预算：月度总预算 + 分类预算、进度与超支提示
- 报表：分类占比环图、近 6 个月收支趋势、分类排行
- 周期记账、分类与支付方式管理、JSON/CSV 备份导出
- **「我的」账号页**：注册、登录、退出、服务器地址设置与连接测试、本机/云端记录数与推送统计
- **数据推送云端**：二次确认后，把本机账单、小票凭证、周期记账与设置写入账号名下数据库；支持覆盖模式与「从云端恢复」
- **原生 Android 包（v0.3）**：界面与 OCR 引擎随 APK 内置、断网可用；原生相机/相册选择、原生网络通道访问服务器 API

## 技术路线
| 层 | 选型 | 原因 |
|---|---|---|
| 手机端 | 原生 Android 工程（Java Activity + WebView 容器） | 资源全部内置于 APK assets，由应用内 127.0.0.1 本地服务提供，不依赖云端页面 |
| 界面 | 同一套 HTML/CSS/JS，PWA 与 APK 共用 | 桌面端二期只需适配宽屏，数据层不变 |
| OCR | Tesseract.js v5（chi_sim+eng）、引擎/核心/语言包随包内置 | 完全离线识别，图片不出设备 |
| 本机存储 | IndexedDB | 本地优先、容量足够存小票图片 |
| 原生能力 | ContentProvider 相机输出、WebChromeClient 文件选择、Java HttpURLConnection 原生 API 通道 | 不依赖第三方库，避开 WebView 跨域与混合内容限制 |
| 云端数据库 | MySQL 8.0（utf8mb4/InnoDB，12 张结构化表，表/字段/索引均有中文备注） | 可直接 SQL 查询维护、视图盘点、日志审计、每日备份 |
| 服务端 | 阿里云 Windows Server：IIS CGI 入口 + 常驻 Python 服务 + 统一数据层 | 80 端口对外，本机可选 SQLite 回退，按账号隔离 |
| 构建 | JDK 17 + Android SDK 34：javac → d8 → aapt2 → zipalign → apksigner | 无需 Gradle / Android Studio，脚本一键产出签名 APK |

## 目录结构
```
ledger-app/
├─ README.md
├─ docs/                    调研基准、功能矩阵、MVP 范围、CI 示例
├─ app/                     界面源码（PWA 与原生包共用）
│  ├─ index.html, manifest.webmanifest, sw.js
│  ├─ css/styles.css
│  ├─ js/{utils,db,ocr,cloud,app}.js
│  └─ icons/
├─ android/                 原生 Android 工程
│  ├─ AndroidManifest.xml
│  ├─ src/com/milestac/receiptledger/*.java
│  ├─ build.py              一键构建签名 APK
│  ├─ fetch_ocr_assets.py   下载离线 OCR 引擎与语言包
│  └─ assets/, res/, build/ 构建时生成，已加入 .gitignore
├─ server/
│  ├─ local_api.py          数据服务 HTTP 层（路由/CORS/限流）
│  ├─ store.py              统一数据访问层（sqlite / mysql 双后端）
│  ├─ cgi_api.py            IIS CGI 入口（部署为 site/ledger/api.py）
│  ├─ mysql/001_schema.sql   云端建库建表脚本（含全量中文备注）
│  ├─ mysql/backup_mysql.ps1 每日备份脚本
│  ├─ vendor/pymysql/        内置纯 Python MySQL 驱动（免 pip）
│  ├─ db_config.json         服务器本地连接配置，已加入 .gitignore
│  ├─ deploy/               下载页、IIS 配置参考
│  └─ data/ledger.db        本机 SQLite 回退库，运行时生成，已加入 .gitignore
└─ .github/workflows/ci.yml        # 本地保留；仓库中见 docs/ci.yml.example
```

> GitHub 仓库中 CI 配置以 `docs/ci.yml.example` 存放：细粒度令牌默认无权写入 `.github/workflows/`，补充 **Workflows** 权限后可移回启用 Actions。

## 手机安装与服务器
- 下载页：<http://101.37.182.234/ledger/>
- APK 直链：<http://101.37.182.234/ledger/app.apk>（包名 `com.milestac.receiptledger`，Android 7.0+）
- 云端接口：`http://101.37.182.234/ledger/api.py?p=`，安装包内置，App 内不再显示服务器配置
- 服务器侧：`site/ledger/api.py`（IIS CGI）→ `127.0.0.1:8765/api/*`（Python 服务，由计划任务 `LedgerApiService` 常驻）→ MySQL `ledger_app`（仅监听 127.0.0.1:3306）；公网仅 80 端口开放，每日 03:00 计划任务 `LedgerMysqlBackup` 全库备份
- 使用顺序：注册/登录 → 记账或拍小票 → 「推送数据到云端」→ 确认；换机登录同账号后「从云端恢复」

## 本地运行与构建
```bash
# 浏览器版：同时提供页面与 /api/ 接口
python server/local_api.py

# 原生 APK：先备离线 OCR 资源，再一键构建（需 JDK 17 与 Android SDK 34，路径由 LEDGER_TOOLCHAIN 指定）
python android/fetch_ocr_assets.py
python android/build.py --api-base "http://101.37.182.234/ledger/api.py?p=" --out <输出路径.apk>
```
构建脚本把 `app/` 复制到 `android/assets`，注入服务器地址与离线 OCR 开关，并把 OCR 引擎、核心与中文/英文语言包一起打进 APK。签名密钥放在工具链目录，不随项目或仓库分发。

## 云端接口（原生包经 `?p=` 传路由）
| 方法 | 路径 | 用途 |
|---|---|---|
| GET | `/health` | 服务健康检查 |
| POST | `/register` | 注册并下发会话 |
| POST | `/login` | 登录并下发会话 |
| POST | `/logout` | 退出登录 |
| GET | `/me` | 当前账号信息 |
| GET | `/sync/status` | 云端各类记录数、上次推送/恢复时间 |
| POST | `/sync/push` | 按账号写入账单/小票/周期/设置，可选覆盖模式 |
| GET | `/sync/pull` | 按账号读取全部记录 |

账号隔离：所有读写都带 `user_id` 约束，令牌仅存 SHA-256 哈希，密码用 PBKDF2-HMAC-SHA256（20 万轮）加盐哈希；连续错误登录 10 次/5 分钟自动限流；CGI 入口只转发白名单路由。

## 小票 OCR 说明
1. 图像预处理（缩放、灰度、对比度拉伸）后交给 Tesseract.js 识别。
2. 结构化解析：合计/实付行取金额，正则提取日期，取头部文本为商户，逐行提取商品明细。
3. 关键词词库推荐分类（餐饮、超市、交通、日用等）。
4. 疑似重复（同日期 + 同金额 + 同商户）会提示。
5. 原生包的引擎与语言包内置；PWA 版首次使用需联网从 CDN 加载中文语言包。
6. 小票识别始终在本机完成，图片不会发送到数据服务；只有用户主动确认推送后，已入账的数据才写入数据库。

## 版本路线
- v0.1：手机端 PWA + 小票 OCR 闭环
- v0.2：「我的」账号页 + 本机数据库 + 数据推送云端/恢复
- v0.3：原生 Android 包 + 阿里云服务器数据库/CGI 接口 + 离线 OCR
- v0.3.1：应用更名为「肖肖账本」，云端数据库迁移为 MySQL 结构化表
- v0.3.2：记账页更名「随手记」，表单顺序调整为备注/日期/支付方式，「账户」统一改称「支付方式」
- v0.4.0：启动登录校验弹窗、「记一笔」分类选择 + 数字键盘记账流程、图标重设计为「肖字币」、隐藏服务器配置入口、顶栏精简
- v0.4.1：重做登录/注册弹窗输入框样式，移除弹窗底部说明文字
- v0.5.1（当前）：整体配色浅化，大面积色块改浅蓝 #A9D3FF + 深蓝文字，深色仅留小点缀
- v0.5.0：按参考色统一整体蓝色配色（主色 #2688FF / 辅色 #74B6FF），分类页、数字键盘、图表、图标、下载页全部换蓝系
- v0.6：语音整句记账、截图自动识别、多账本、存钱目标、桌面端宽屏布局
- v1.0：上架渠道、正式签名与发布流程

## 数据与安全
默认数据保存在设备本地 IndexedDB；登录并确认推送后，账目副本写入服务器 MySQL `ledger_app` 中对应账号的结构化表。项目代码不含任何账号、密码或密钥信息；数据库连接凭据只存于服务器本地 `db_config.json`，签名密钥统一留在用户本机，均不写入交付物或仓库。数据库设计说明、字段字典与维护规范见 `docs/数据库设计说明.md` 与交付目录中的 Excel 字段字典。
