CREATE TABLE `worship_assignments` (
	`service_id` text NOT NULL,
	`member_email` text NOT NULL,
	`role` text NOT NULL,
	`instrument` text NOT NULL,
	PRIMARY KEY(`service_id`, `member_email`)
);
--> statement-breakpoint
CREATE TABLE `worship_members` (
	`email` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`phone` text NOT NULL,
	`role` text NOT NULL,
	`ministry_role` text NOT NULL,
	`instrument` text NOT NULL,
	`consent` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`updated_at` text NOT NULL
);
