ALTER TABLE `share_feedback` ADD `review_status` text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE `share_feedback` ADD `owner_reply` text;--> statement-breakpoint
ALTER TABLE `share_feedback` ADD `replied_at` integer;--> statement-breakpoint
ALTER TABLE `share_feedback` ADD `reviewed_at` integer;--> statement-breakpoint
ALTER TABLE `share_feedback` ADD `approved_outfit_id` text REFERENCES outfits(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `share_feedback_user_status_idx` ON `share_feedback` (`user_id`,`review_status`,`created_at`,`id`);