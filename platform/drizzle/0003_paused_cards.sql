CREATE TABLE `paused_cards` (
	`user_id` text NOT NULL,
	`card_id` text NOT NULL,
	`deck_id` text NOT NULL,
	`reason` text NOT NULL,
	`paused_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `card_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `paused_cards_deck_idx` ON `paused_cards` (`user_id`,`deck_id`);