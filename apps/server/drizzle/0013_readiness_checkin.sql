CREATE TABLE `readiness_checkin` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`server_seq` integer NOT NULL,
	`date` text NOT NULL,
	`sleep` integer NOT NULL,
	`energy` integer NOT NULL,
	`soreness` text NOT NULL,
	`motivation` integer,
	`pain_flags` text NOT NULL,
	`resting_hr` integer,
	`hrv` real,
	`bodyweight` text,
	`suggestion_action` text
);
--> statement-breakpoint
CREATE INDEX `readiness_checkin_server_seq_idx` ON `readiness_checkin` (`server_seq`);--> statement-breakpoint
CREATE INDEX `readiness_checkin_date_idx` ON `readiness_checkin` (`date`);