CREATE TABLE `share_feedback` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`share_link_id` text,
	`request_id` text NOT NULL,
	`author_name` text NOT NULL,
	`body` text NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text,
	`suggestion_name` text,
	`suggestion_items` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`share_link_id`) REFERENCES `share_links`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `share_feedback_link_request_uidx` ON `share_feedback` (`share_link_id`,`request_id`);--> statement-breakpoint
CREATE INDEX `share_feedback_link_created_idx` ON `share_feedback` (`share_link_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `share_feedback_user_created_idx` ON `share_feedback` (`user_id`,`created_at`,`id`);--> statement-breakpoint
ALTER TABLE `share_links` ADD `feedback_enabled` integer DEFAULT true NOT NULL;