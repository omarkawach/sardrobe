CREATE TABLE `style_profiles` (
	`user_id` text PRIMARY KEY NOT NULL,
	`description` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
