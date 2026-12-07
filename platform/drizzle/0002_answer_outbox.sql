ALTER TABLE `attempts` ADD `client_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `attempts_user_client_uq` ON `attempts` (`user_id`,`client_id`) WHERE client_id is not null;