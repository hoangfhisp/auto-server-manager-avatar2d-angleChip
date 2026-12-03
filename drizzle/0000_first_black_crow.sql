CREATE TABLE `users` (
	`id` varchar(50) NOT NULL,
	`email` varchar(150) NOT NULL,
	`password` varchar(255) NOT NULL,
	`phone` varchar(20),
	`role` enum('USER','ADMIN') NOT NULL DEFAULT 'USER',
	`status` enum('ACTIVE','INACTIVE','BANNED') NOT NULL DEFAULT 'ACTIVE',
	`balance` bigint NOT NULL DEFAULT 0,
	`token_version` int NOT NULL DEFAULT 1,
	`last_login_at` datetime,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `users_id` PRIMARY KEY(`id`),
	CONSTRAINT `users_email_unique` UNIQUE(`email`),
	CONSTRAINT `users_phone_unique` UNIQUE(`phone`)
);
--> statement-breakpoint
CREATE TABLE `bot_files` (
	`id` varchar(50) NOT NULL,
	`name` varchar(150) NOT NULL,
	`game_jar` varchar(150) NOT NULL DEFAULT 'avatar_fish_build40.jar',
	`mod_type` enum('UPXU','FISH','CHIPMIX') NOT NULL DEFAULT 'UPXU',
	`app_id` varchar(100) NOT NULL,
	`max_accounts` int NOT NULL DEFAULT 6,
	`is_default` boolean NOT NULL DEFAULT false,
	`proxy_config` json,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `bot_files_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `proxies` (
	`id` varchar(50) NOT NULL,
	`external_id` varchar(50),
	`provider` enum('PROXY_VN','MANUAL') NOT NULL DEFAULT 'PROXY_VN',
	`proxy_category` varchar(30) NOT NULL DEFAULT 'DatacenterA',
	`name` varchar(150) NOT NULL,
	`host` varchar(150) NOT NULL,
	`port` int NOT NULL,
	`username` varchar(100) NOT NULL DEFAULT '',
	`password` varchar(255) NOT NULL DEFAULT '',
	`type` enum('SOCKS5','HTTP') NOT NULL DEFAULT 'SOCKS5',
	`tier` enum('CORE','DYNAMIC') NOT NULL DEFAULT 'DYNAMIC',
	`status` enum('ACTIVE','DRAINING','EXPIRED') NOT NULL DEFAULT 'ACTIVE',
	`max_slots` int NOT NULL DEFAULT 6,
	`expires_at` datetime,
	`is_active` boolean NOT NULL DEFAULT true,
	`is_expired` boolean NOT NULL DEFAULT false,
	`latency_ms` int,
	`fail_count` int NOT NULL DEFAULT 0,
	`last_checked` datetime,
	`last_rotated_at` datetime,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `proxies_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `accounts` (
	`id` varchar(50) NOT NULL,
	`user_id` varchar(50),
	`username` varchar(100) NOT NULL,
	`password` varchar(255) NOT NULL DEFAULT '',
	`server_id` tinyint NOT NULL DEFAULT 0,
	`server_name` varchar(50) NOT NULL DEFAULT 'Hoàn Mỹ',
	`file_id` varchar(50) NOT NULL,
	`proxy_id` varchar(50),
	`note` text,
	`ip_slot` int NOT NULL DEFAULT 1,
	`is_emergency_slot` boolean NOT NULL DEFAULT false,
	`app_id` varchar(100),
	`target_coins` bigint NOT NULL DEFAULT 0,
	`up_days` int NOT NULL DEFAULT 0,
	`pending_reset` boolean NOT NULL DEFAULT false,
	`rental_expires_at` datetime,
	`rental_plan` varchar(50),
	`effective_price_month` bigint,
	`farm_settings` json,
	`diamond_settings` json,
	`fish_settings` json,
	`sell_ore_settings` json,
	`deleted_at` datetime,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `accounts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` varchar(50) NOT NULL,
	`user_id` varchar(50) NOT NULL,
	`account_id` varchar(50),
	`actor_id` varchar(50),
	`order_code` bigint,
	`type` enum('TOPUP','RENTAL','RENEWAL','REFUND','ADMIN_CREDIT','ADMIN_DEBIT') NOT NULL DEFAULT 'TOPUP',
	`amount` bigint NOT NULL DEFAULT 0,
	`cash_amount` bigint NOT NULL DEFAULT 0,
	`bonus_amount` bigint NOT NULL DEFAULT 0,
	`balance_before` bigint NOT NULL DEFAULT 0,
	`balance_after` bigint NOT NULL DEFAULT 0,
	`description` text,
	`voucher_code` varchar(50),
	`show_admin_identity` boolean NOT NULL DEFAULT false,
	`idempotency_key` varchar(100),
	`status` enum('SUCCESS','PENDING','FAILED','CANCELLED') NOT NULL DEFAULT 'SUCCESS',
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `transactions_id` PRIMARY KEY(`id`),
	CONSTRAINT `uidx_transactions_order_code` UNIQUE(`order_code`),
	CONSTRAINT `uidx_transactions_idempotency_key` UNIQUE(`idempotency_key`)
);
--> statement-breakpoint
CREATE TABLE `vouchers` (
	`id` varchar(50) NOT NULL,
	`code` varchar(50) NOT NULL,
	`discount_percent` int NOT NULL DEFAULT 0,
	`discount_amount` bigint NOT NULL DEFAULT 0,
	`max_discount_amount` bigint NOT NULL DEFAULT 0,
	`min_order` bigint NOT NULL DEFAULT 0,
	`max_uses` int NOT NULL DEFAULT 100,
	`max_uses_per_user` int NOT NULL DEFAULT 1,
	`used_count` int NOT NULL DEFAULT 0,
	`expires_at` datetime,
	`is_active` boolean NOT NULL DEFAULT true,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	`updated_at` timestamp DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`deleted_at` datetime,
	CONSTRAINT `vouchers_id` PRIMARY KEY(`id`),
	CONSTRAINT `vouchers_code_unique` UNIQUE(`code`)
);
--> statement-breakpoint
CREATE TABLE `system_settings` (
	`setting_key` varchar(100) NOT NULL,
	`setting_value` longtext NOT NULL,
	`description` varchar(255),
	`updated_at` timestamp DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `system_settings_setting_key` PRIMARY KEY(`setting_key`)
);
--> statement-breakpoint
CREATE TABLE `refresh_tokens` (
	`id` varchar(50) NOT NULL,
	`user_id` varchar(50) NOT NULL,
	`token_hash` varchar(64) NOT NULL,
	`expires_at` datetime NOT NULL,
	`revoked_at` datetime,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `refresh_tokens_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `proxy_migration_logs` (
	`id` varchar(50) NOT NULL,
	`account_id` varchar(50) NOT NULL,
	`from_proxy_id` varchar(50) NOT NULL,
	`to_proxy_id` varchar(50) NOT NULL,
	`from_server_id` tinyint NOT NULL,
	`to_server_id` tinyint NOT NULL,
	`is_emergency` boolean NOT NULL DEFAULT false,
	`reason` varchar(255) NOT NULL,
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `proxy_migration_logs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` varchar(50) NOT NULL,
	`actor_id` varchar(50),
	`actor_email` varchar(150),
	`actor_role` varchar(30),
	`action` varchar(100) NOT NULL,
	`target_type` varchar(50),
	`target_id` varchar(100),
	`before_state` json,
	`after_state` json,
	`metadata` json,
	`ip_address` varchar(64),
	`created_at` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `audit_logs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `accounts` ADD CONSTRAINT `fk_accounts_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `accounts` ADD CONSTRAINT `fk_accounts_file` FOREIGN KEY (`file_id`) REFERENCES `bot_files`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `accounts` ADD CONSTRAINT `fk_accounts_proxy` FOREIGN KEY (`proxy_id`) REFERENCES `proxies`(`id`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `transactions` ADD CONSTRAINT `fk_transactions_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `refresh_tokens` ADD CONSTRAINT `fk_refresh_tokens_user` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_users_email` ON `users` (`email`);--> statement-breakpoint
CREATE INDEX `idx_users_phone` ON `users` (`phone`);--> statement-breakpoint
CREATE INDEX `idx_users_role` ON `users` (`role`);--> statement-breakpoint
CREATE INDEX `idx_users_status` ON `users` (`status`);--> statement-breakpoint
CREATE INDEX `idx_users_role_status` ON `users` (`role`,`status`);--> statement-breakpoint
CREATE INDEX `idx_users_created_at` ON `users` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_bot_files_mod_type` ON `bot_files` (`mod_type`);--> statement-breakpoint
CREATE INDEX `idx_bot_files_is_default` ON `bot_files` (`is_default`);--> statement-breakpoint
CREATE INDEX `idx_proxies_status` ON `proxies` (`is_active`,`is_expired`);--> statement-breakpoint
CREATE INDEX `idx_proxies_host_port` ON `proxies` (`host`,`port`);--> statement-breakpoint
CREATE INDEX `idx_proxies_status_expires` ON `proxies` (`status`,`expires_at`);--> statement-breakpoint
CREATE INDEX `idx_proxies_external_id` ON `proxies` (`external_id`);--> statement-breakpoint
CREATE INDEX `idx_proxies_tier_status` ON `proxies` (`tier`,`status`);--> statement-breakpoint
CREATE INDEX `idx_accounts_user_id` ON `accounts` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_accounts_file_id` ON `accounts` (`file_id`);--> statement-breakpoint
CREATE INDEX `idx_accounts_proxy_id` ON `accounts` (`proxy_id`);--> statement-breakpoint
CREATE INDEX `idx_accounts_server_id` ON `accounts` (`server_id`);--> statement-breakpoint
CREATE INDEX `idx_accounts_username` ON `accounts` (`username`);--> statement-breakpoint
CREATE INDEX `idx_accounts_username_deleted` ON `accounts` (`username`,`deleted_at`);--> statement-breakpoint
CREATE INDEX `idx_accounts_file_server` ON `accounts` (`file_id`,`server_id`);--> statement-breakpoint
CREATE INDEX `idx_accounts_rental_expires` ON `accounts` (`rental_expires_at`);--> statement-breakpoint
CREATE INDEX `idx_accounts_user_created` ON `accounts` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_accounts_user_server` ON `accounts` (`user_id`,`server_id`);--> statement-breakpoint
CREATE INDEX `idx_accounts_deleted_expires` ON `accounts` (`deleted_at`,`rental_expires_at`);--> statement-breakpoint
CREATE INDEX `idx_accounts_proxy_deleted` ON `accounts` (`proxy_id`,`deleted_at`);--> statement-breakpoint
CREATE INDEX `idx_transactions_user_id` ON `transactions` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_transactions_status` ON `transactions` (`status`);--> statement-breakpoint
CREATE INDEX `idx_transactions_type` ON `transactions` (`type`);--> statement-breakpoint
CREATE INDEX `idx_transactions_created_at` ON `transactions` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_transactions_user_created` ON `transactions` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_transactions_user_type` ON `transactions` (`user_id`,`type`);--> statement-breakpoint
CREATE INDEX `idx_transactions_user_voucher` ON `transactions` (`user_id`,`voucher_code`);--> statement-breakpoint
CREATE INDEX `idx_transactions_status_type_created` ON `transactions` (`status`,`type`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_transactions_account_id` ON `transactions` (`account_id`);--> statement-breakpoint
CREATE INDEX `idx_transactions_actor_id` ON `transactions` (`actor_id`);--> statement-breakpoint
CREATE INDEX `idx_vouchers_code` ON `vouchers` (`code`);--> statement-breakpoint
CREATE INDEX `idx_vouchers_active` ON `vouchers` (`is_active`);--> statement-breakpoint
CREATE INDEX `idx_vouchers_expires` ON `vouchers` (`expires_at`);--> statement-breakpoint
CREATE INDEX `idx_vouchers_deleted_active` ON `vouchers` (`deleted_at`,`is_active`);--> statement-breakpoint
CREATE INDEX `idx_refresh_tokens_user_id` ON `refresh_tokens` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_refresh_tokens_token_hash` ON `refresh_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `idx_refresh_tokens_expires_revoked` ON `refresh_tokens` (`expires_at`,`revoked_at`);--> statement-breakpoint
CREATE INDEX `idx_pml_account` ON `proxy_migration_logs` (`account_id`);--> statement-breakpoint
CREATE INDEX `idx_pml_created` ON `proxy_migration_logs` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_pml_reason_created` ON `proxy_migration_logs` (`reason`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_audit_logs_actor_created` ON `audit_logs` (`actor_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_audit_logs_action_created` ON `audit_logs` (`action`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_audit_logs_target` ON `audit_logs` (`target_type`,`target_id`);