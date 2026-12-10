CREATE TABLE `app_client` (
	`client_id` text PRIMARY KEY NOT NULL,
	`app` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `audit_event` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`action` text NOT NULL,
	`actor_user_id` text NOT NULL,
	`org_id` text,
	`detail` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `audit_event_org_idx` ON `audit_event` (`org_id`);--> statement-breakpoint
CREATE TABLE `balance` (
	`org_id` text NOT NULL,
	`meter` text NOT NULL,
	`kind` text NOT NULL,
	`grant_units` integer,
	`peak_units` integer DEFAULT 0 NOT NULL,
	`extra_units` integer DEFAULT 0 NOT NULL,
	`used` integer DEFAULT 0 NOT NULL,
	`reserved` integer DEFAULT 0 NOT NULL,
	`period_end` integer,
	`gauge_as_of` integer,
	PRIMARY KEY(`org_id`, `meter`)
);
--> statement-breakpoint
CREATE TABLE `ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`app_id` text NOT NULL,
	`idempotency_key` text,
	`org_id` text NOT NULL,
	`meter` text NOT NULL,
	`entry` text NOT NULL,
	`value` integer NOT NULL,
	`reservation_id` text,
	`at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`reason` text,
	`actor_user_id` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ledger_key_uidx` ON `ledger` (`app_id`,`meter`,`idempotency_key`);--> statement-breakpoint
CREATE INDEX `ledger_org_idx` ON `ledger` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `outbox` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`export_key` text NOT NULL,
	`org_id` text NOT NULL,
	`meter` text NOT NULL,
	`value` integer NOT NULL,
	`at` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `outbox_due_idx` ON `outbox` (`next_attempt_at`);--> statement-breakpoint
CREATE TABLE `reservation` (
	`id` text PRIMARY KEY NOT NULL,
	`app_id` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`org_id` text NOT NULL,
	`meter` text NOT NULL,
	`amount` integer NOT NULL,
	`actual` integer,
	`status` text NOT NULL,
	`expires_at` integer NOT NULL,
	`ref` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reservation_key_uidx` ON `reservation` (`app_id`,`meter`,`idempotency_key`);--> statement-breakpoint
CREATE INDEX `reservation_expiry_idx` ON `reservation` (`status`,`expires_at`);--> statement-breakpoint
CREATE TABLE `subject` (
	`org_id` text PRIMARY KEY NOT NULL,
	`plan_id` text,
	`status` text NOT NULL,
	`past_due_since` integer,
	`customer_id` text,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subject_customer_uidx` ON `subject` (`customer_id`);--> statement-breakpoint
CREATE TABLE `webhook_inbox` (
	`provider` text NOT NULL,
	`event_id` text NOT NULL,
	`type` text NOT NULL,
	`customer_id` text NOT NULL,
	`received_at` integer NOT NULL,
	`processed_at` integer,
	`attempts` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`provider`, `event_id`)
);
