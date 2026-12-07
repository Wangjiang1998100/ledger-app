-- =============================================================================
-- 肖肖账本 App · 云端 MySQL 数据库建库建表脚本
-- 版本: v1.0.0   日期: 2026-12-07   适用: MySQL 8.0.x / utf8mb4 / InnoDB
-- 维护约定:
--   1. 库名 ledger_app；表名统一「域前缀_业务名」：sys_ 系统域 / biz_ 业务域 / ops_ 运维域
--   2. 每张表必须有表级 COMMENT；每个字段必须有列级 COMMENT；每个索引必须有 COMMENT
--   3. 业务表统一 (user_id, id) 联合主键，实现账号级隔离；所有外键带名并级联删除
--   4. 时间字段一律 UTC；created_at / updated_at 由数据库自动维护
--   5. 密码只存 PBKDF2 哈希 + 盐，令牌只存 SHA-256 哈希，本脚本不含任何明文凭据
--   6. 表结构变更须同步更新 ops_schema_version 与《数据库字段字典》
-- 执行: mysql -u root -p < 001_schema.sql   (可重复执行，全部 IF NOT EXISTS)
-- =============================================================================

CREATE DATABASE IF NOT EXISTS `ledger_app`
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_unicode_ci;

USE `ledger_app`;

-- -----------------------------------------------------------------------------
-- 系统域 sys_
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `sys_user` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '用户ID，主键自增',
  `username`       VARCHAR(64)     NOT NULL                COMMENT '登录用户名，2-32位字母/数字/下划线/中文，大小写不敏感唯一',
  `password_hash`  CHAR(64)        NOT NULL                COMMENT '密码PBKDF2-HMAC-SHA256哈希(20万轮)，hex字符串，绝不存明文',
  `salt`           CHAR(32)        NOT NULL                COMMENT '密码盐，16字节随机值hex字符串，与哈希配套使用',
  `nickname`       VARCHAR(64)     NOT NULL DEFAULT ''     COMMENT '用户昵称，注册时默认与用户名相同',
  `status`         TINYINT UNSIGNED NOT NULL DEFAULT 1     COMMENT '账号状态：1=正常，0=停用',
  `last_login_at`  DATETIME        NULL DEFAULT NULL       COMMENT '最后登录时间(UTC)',
  `created_at`     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '注册时间(UTC)',
  `updated_at`     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '记录最后更新时间(UTC)，自动维护',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_username` (`username`) COMMENT '用户名唯一约束，防重复注册'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='系统-用户账号表：注册账号、密码哈希与登录状态';

CREATE TABLE IF NOT EXISTS `sys_session` (
  `token_hash`  CHAR(64)        NOT NULL                COMMENT '登录令牌SHA-256哈希，主键，不存明文令牌',
  `user_id`     BIGINT UNSIGNED NOT NULL                COMMENT '所属用户ID，关联sys_user.id',
  `created_at`  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '签发时间(UTC)',
  `expires_at`  DATETIME        NOT NULL                COMMENT '过期时间(UTC)，默认签发后30天，过期即失效',
  PRIMARY KEY (`token_hash`),
  KEY `idx_session_user` (`user_id`) COMMENT '按用户查询有效会话',
  KEY `idx_session_expires` (`expires_at`) COMMENT '按过期时间清理失效会话',
  CONSTRAINT `fk_session_user` FOREIGN KEY (`user_id`) REFERENCES `sys_user` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='系统-登录会话表：令牌哈希与有效期，支持多端登录';

CREATE TABLE IF NOT EXISTS `sys_user_setting` (
  `user_id`       BIGINT UNSIGNED NOT NULL            COMMENT '所属用户ID，关联sys_user.id',
  `setting_key`   VARCHAR(64)     NOT NULL            COMMENT '配置键：budget_total=总预算，category_budgets=分类预算，后续扩展键',
  `setting_value` JSON            NULL                COMMENT '配置值(JSON)，数值/对象均可，便于结构化查询',
  `remark`        VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '配置说明，供运维标注用途',
  `created_at`    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间(UTC)',
  `updated_at`    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '最后更新时间(UTC)，自动维护',
  PRIMARY KEY (`user_id`, `setting_key`),
  CONSTRAINT `fk_setting_user` FOREIGN KEY (`user_id`) REFERENCES `sys_user` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='系统-用户配置表：键值式配置，值以JSON存储';

CREATE TABLE IF NOT EXISTS `biz_category` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '分类ID，主键自增',
  `user_id`       BIGINT UNSIGNED NOT NULL            COMMENT '所属用户ID，关联sys_user.id',
  `name`          VARCHAR(64)     NOT NULL            COMMENT '分类名称，如餐饮/超市/工资',
  `icon`          VARCHAR(16)     NOT NULL DEFAULT '' COMMENT '分类图标字符，如"食""超"',
  `color`         CHAR(7)         NOT NULL DEFAULT '' COMMENT '分类主题色，#RRGGBB格式',
  `category_type` VARCHAR(16)     NOT NULL DEFAULT 'expense' COMMENT '收支类型：expense=支出，income=收入',
  `sort_no`       INT UNSIGNED    NOT NULL DEFAULT 0  COMMENT '展示顺序，从0开始',
  `created_at`    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间(UTC)',
  `updated_at`    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '最后更新时间(UTC)，自动维护',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_category_user_name_type` (`user_id`, `name`, `category_type`) COMMENT '同用户同收支类型下分类名唯一',
  KEY `idx_category_user` (`user_id`, `sort_no`) COMMENT '按用户与展示顺序读取分类列表',
  CONSTRAINT `fk_category_user` FOREIGN KEY (`user_id`) REFERENCES `sys_user` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='业务-收支分类字典表：每用户自定义分类，随云同步设置写入';

CREATE TABLE IF NOT EXISTS `biz_account` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '账户ID，主键自增',
  `user_id`    BIGINT UNSIGNED NOT NULL            COMMENT '所属用户ID，关联sys_user.id',
  `name`       VARCHAR(64)     NOT NULL            COMMENT '账户名称，如现金/微信/支付宝/银行卡',
  `sort_no`    INT UNSIGNED    NOT NULL DEFAULT 0  COMMENT '展示顺序，从0开始',
  `created_at` DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间(UTC)',
  `updated_at` DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '最后更新时间(UTC)，自动维护',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_account_user_name` (`user_id`, `name`) COMMENT '同用户下账户名唯一',
  CONSTRAINT `fk_account_user` FOREIGN KEY (`user_id`) REFERENCES `sys_user` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='业务-资金账户字典表：每用户自定义账户，随云同步设置写入';

-- -----------------------------------------------------------------------------
-- 业务域 biz_
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `biz_bill` (
  `user_id`       BIGINT UNSIGNED NOT NULL            COMMENT '所属用户ID，关联sys_user.id，账号隔离字段',
  `id`            VARCHAR(64)     NOT NULL            COMMENT 'App端记录ID(U.uid生成)，与user_id组成联合主键',
  `bill_type`     VARCHAR(16)     NOT NULL DEFAULT 'expense' COMMENT '收支类型：expense=支出，income=收入',
  `amount`        DECIMAL(12,2)   NOT NULL            COMMENT '金额(元)，两位小数，恒为正数',
  `category`      VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '分类名称，对应biz_category.name',
  `account`       VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '资金账户名称，对应biz_account.name',
  `bill_date`     DATE            NOT NULL            COMMENT '账单日期(YYYY-MM-DD)',
  `note`          VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '备注；OCR入账时记录商户名称',
  `image_data`    LONGTEXT        NULL                COMMENT '凭证图片Base64 DataURL，无凭证时为NULL',
  `from_ocr`      TINYINT(1)      NOT NULL DEFAULT 0  COMMENT '是否由小票OCR识别生成：1=是，0=手工录入',
  `receipt_id`    VARCHAR(64)     NULL DEFAULT NULL   COMMENT '关联小票凭证ID(biz_receipt.id)，非OCR账单为NULL',
  `app_created_at` BIGINT         NULL                COMMENT 'App端创建时间戳(毫秒)，用于追溯来源',
  `created_at`    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '首次入库时间(UTC)',
  `updated_at`    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '最后更新时间(UTC)，同步覆盖时自动刷新',
  PRIMARY KEY (`user_id`, `id`),
  KEY `idx_bill_user_date` (`user_id`, `bill_date`) COMMENT '按用户+日期查询账单/月账单',
  KEY `idx_bill_user_category` (`user_id`, `category`) COMMENT '按用户+分类统计支出',
  KEY `idx_bill_receipt` (`user_id`, `receipt_id`) COMMENT '按小票ID反查关联账单',
  CONSTRAINT `fk_bill_user` FOREIGN KEY (`user_id`) REFERENCES `sys_user` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='业务-账单流水表：手工记账与小票OCR入账的每一笔收支';

CREATE TABLE IF NOT EXISTS `biz_receipt` (
  `user_id`        BIGINT UNSIGNED NOT NULL            COMMENT '所属用户ID，关联sys_user.id，账号隔离字段',
  `id`             VARCHAR(64)     NOT NULL            COMMENT 'App端小票ID(U.uid生成)，与user_id组成联合主键',
  `image_data`     LONGTEXT        NULL                COMMENT '小票原图Base64 DataURL',
  `ocr_text`       LONGTEXT        NULL                COMMENT 'OCR识别的原始文本(parsed.raw / App端text)',
  `merchant`       VARCHAR(128)    NOT NULL DEFAULT '' COMMENT 'OCR识别出的商户名称',
  `amount`         DECIMAL(12,2)   NULL                COMMENT 'OCR识别出的消费总金额(元)',
  `receipt_date`   DATE            NULL                COMMENT 'OCR识别出的消费日期',
  `category`       VARCHAR(64)     NOT NULL DEFAULT '' COMMENT 'OCR自动判定的分类名称',
  `confidence`     DECIMAL(5,4)    NULL                COMMENT 'OCR识别置信度(0-1)，用于结果质量评估',
  `parsed_json`    JSON            NULL                COMMENT 'OCR完整解析结果(parsed对象，含items明细、raw等原始数据)',
  `app_created_at` BIGINT          NULL                COMMENT 'App端创建时间戳(毫秒)',
  `created_at`     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '首次入库时间(UTC)',
  `updated_at`     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '最后更新时间(UTC)，同步覆盖时自动刷新',
  PRIMARY KEY (`user_id`, `id`),
  KEY `idx_receipt_user_date` (`user_id`, `receipt_date`) COMMENT '按用户+消费日期查询小票',
  KEY `idx_receipt_merchant` (`user_id`, `merchant`) COMMENT '按用户+商户查询小票',
  CONSTRAINT `fk_receipt_user` FOREIGN KEY (`user_id`) REFERENCES `sys_user` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='业务-小票凭证表：小票原图、OCR文本与识别结果';

CREATE TABLE IF NOT EXISTS `biz_receipt_item` (
  `id`          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '商品明细ID，主键自增',
  `user_id`     BIGINT UNSIGNED NOT NULL            COMMENT '所属用户ID，与receipt_id共同构成外键',
  `receipt_id`  VARCHAR(64)     NOT NULL            COMMENT '所属小票ID，关联biz_receipt.id',
  `item_name`   VARCHAR(255)    NOT NULL DEFAULT '' COMMENT 'OCR识别出的商品名称',
  `item_amount` DECIMAL(12,2)   NULL                COMMENT 'OCR识别出的商品金额(元)',
  `sort_no`     INT UNSIGNED    NOT NULL DEFAULT 0  COMMENT '明细顺序，从0开始',
  `created_at`  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间(UTC)',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_receipt_item_order` (`user_id`, `receipt_id`, `sort_no`) COMMENT '同一小票内明细顺序唯一，防重复写入',
  KEY `idx_receipt_item_name` (`item_name`) COMMENT '按商品名称检索明细',
  CONSTRAINT `fk_receipt_item_receipt` FOREIGN KEY (`user_id`, `receipt_id`)
    REFERENCES `biz_receipt` (`user_id`, `id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='业务-小票商品明细表：从OCR解析结果items拆出的行级明细';

CREATE TABLE IF NOT EXISTS `biz_recurring` (
  `user_id`    BIGINT UNSIGNED NOT NULL            COMMENT '所属用户ID，关联sys_user.id，账号隔离字段',
  `id`         VARCHAR(64)     NOT NULL            COMMENT 'App端周期规则ID(U.uid生成)，与user_id组成联合主键',
  `name`       VARCHAR(128)    NOT NULL            COMMENT '周期记账名称，如房租/订阅',
  `amount`     DECIMAL(12,2)   NOT NULL            COMMENT '每期金额(元)，两位小数',
  `cycle_day`  TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '每月执行日(1-31)',
  `created_at` DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '首次入库时间(UTC)',
  `updated_at` DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '最后更新时间(UTC)，同步覆盖时自动刷新',
  PRIMARY KEY (`user_id`, `id`),
  CONSTRAINT `fk_recurring_user` FOREIGN KEY (`user_id`) REFERENCES `sys_user` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='业务-周期记账规则表：每月固定收支的模板';

-- -----------------------------------------------------------------------------
-- 运维域 ops_
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `ops_sync_meta` (
  `user_id`      BIGINT UNSIGNED NOT NULL        COMMENT '所属用户ID，主键，关联sys_user.id',
  `last_push_at` DATETIME        NULL            COMMENT '最后一次云端推送时间(UTC)',
  `last_pull_at` DATETIME        NULL            COMMENT '最后一次云端恢复时间(UTC)',
  `push_count`   INT UNSIGNED    NOT NULL DEFAULT 0 COMMENT '累计推送次数',
  `pull_count`   INT UNSIGNED    NOT NULL DEFAULT 0 COMMENT '累计恢复次数',
  `updated_at`   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '最后更新时间(UTC)，自动维护',
  PRIMARY KEY (`user_id`),
  CONSTRAINT `fk_syncmeta_user` FOREIGN KEY (`user_id`) REFERENCES `sys_user` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='运维-同步状态表：每用户一份推送/恢复统计';

CREATE TABLE IF NOT EXISTS `ops_sync_log` (
  `id`           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '日志ID，主键自增',
  `user_id`      BIGINT UNSIGNED NULL               COMMENT '所属用户ID，注册前操作为NULL',
  `action`       VARCHAR(16)     NOT NULL           COMMENT '操作类型：register/login/push/pull/logout',
  `sync_mode`    VARCHAR(16)     NOT NULL DEFAULT '' COMMENT '同步模式：merge=合并，replace=覆盖，非同步操作为空',
  `saved_count`  INT UNSIGNED    NOT NULL DEFAULT 0 COMMENT '本次写入/更新的记录数',
  `deleted_count` INT UNSIGNED   NOT NULL DEFAULT 0 COMMENT '本次删除的记录数',
  `client_ip`    VARCHAR(64)     NOT NULL DEFAULT '' COMMENT '客户端IP(经CGI转发时为服务器回环地址)',
  `remark`       VARCHAR(255)    NOT NULL DEFAULT '' COMMENT '补充说明',
  `created_at`   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '发生时间(UTC)',
  PRIMARY KEY (`id`),
  KEY `idx_synclog_user_time` (`user_id`, `created_at`) COMMENT '按用户+时间检索同步历史',
  KEY `idx_synclog_action` (`action`, `created_at`) COMMENT '按操作类型与时间做运维统计'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='运维-同步操作日志表：记录注册/登录/推送/恢复，便于审计与排障';

CREATE TABLE IF NOT EXISTS `ops_schema_version` (
  `version`     VARCHAR(32)  NOT NULL           COMMENT '结构版本号，如v1.0.0',
  `description` VARCHAR(255) NOT NULL DEFAULT '' COMMENT '本次变更说明',
  `script_file` VARCHAR(128) NOT NULL DEFAULT '' COMMENT '对应执行脚本文件名',
  `applied_at`  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '应用时间(UTC)',
  PRIMARY KEY (`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='运维-数据库结构版本表：每次表结构变更登记一行';

INSERT IGNORE INTO `ops_schema_version` (`version`, `description`, `script_file`)
VALUES ('v1.0.0', '初始建库：系统域/业务域/运维域共12张表，字段与表均带中文备注', '001_schema.sql');

-- -----------------------------------------------------------------------------
-- 运维视图
-- -----------------------------------------------------------------------------

CREATE OR REPLACE VIEW `v_user_data_summary` AS
SELECT
  u.`id`                       AS `user_id`,
  u.`username`                 AS `username`,
  u.`status`                   AS `status`,
  u.`created_at`               AS `registered_at`,
  (SELECT COUNT(*) FROM `biz_bill`      b WHERE b.`user_id` = u.`id`) AS `bill_count`,
  (SELECT COUNT(*) FROM `biz_receipt`   r WHERE r.`user_id` = u.`id`) AS `receipt_count`,
  (SELECT COUNT(*) FROM `biz_recurring` c WHERE c.`user_id` = u.`id`) AS `recurring_count`,
  (SELECT COUNT(*) FROM `biz_receipt_item` i WHERE i.`user_id` = u.`id`) AS `receipt_item_count`,
  (SELECT COALESCE(SUM(CASE WHEN b.`bill_type`='expense' THEN b.`amount` ELSE 0 END),0) FROM `biz_bill` b WHERE b.`user_id`=u.`id`) AS `expense_total`,
  (SELECT COALESCE(SUM(CASE WHEN b.`bill_type`='income'  THEN b.`amount` ELSE 0 END),0) FROM `biz_bill` b WHERE b.`user_id`=u.`id`) AS `income_total`,
  m.`last_push_at`             AS `last_push_at`,
  m.`last_pull_at`             AS `last_pull_at`,
  m.`push_count`               AS `push_count`
FROM `sys_user` u
LEFT JOIN `ops_sync_meta` m ON m.`user_id` = u.`id`;
-- 视图说明：运维用「每用户数据量与收支汇总」视图，直接 SELECT * FROM v_user_data_summary 即可盘点。

-- =============================================================================
-- 建表完成后自检：
--   SELECT TABLE_NAME, TABLE_COMMENT FROM information_schema.TABLES WHERE TABLE_SCHEMA='ledger_app';
--   SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, COLUMN_COMMENT
--     FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='ledger_app' ORDER BY TABLE_NAME, ORDINAL_POSITION;
-- =============================================================================
