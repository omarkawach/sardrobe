CREATE TABLE `share_links` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token` text NOT NULL,
	`scope` text NOT NULL,
	`target` text NOT NULL,
	`outfit_id` text,
	`title` text NOT NULL,
	`display_name` text NOT NULL,
	`caption` text DEFAULT '' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`outfit_id`) REFERENCES `outfits`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `share_links_token_uidx` ON `share_links` (`token`);--> statement-breakpoint
CREATE UNIQUE INDEX `share_links_user_target_uidx` ON `share_links` (`user_id`,`target`);--> statement-breakpoint
CREATE INDEX `share_links_user_id_idx` ON `share_links` (`user_id`);