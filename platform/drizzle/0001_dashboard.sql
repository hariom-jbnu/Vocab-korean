CREATE TABLE `learner_settings` (
	`user_id` text PRIMARY KEY NOT NULL,
	`daily_goal` integer DEFAULT 20 NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `attempts_user_time_idx` ON `attempts` (`user_id`,`created_at`);