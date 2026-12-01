-- Each publication's placings as published, for the public ranking ladder,
-- competitor timelines and competitor index. Empty until publications are
-- published again or backfilled (scripts/backfill-published-placings.ts).
CREATE TABLE "published_placings" (
	"publication_id" uuid NOT NULL,
	"workspace_id" text NOT NULL,
	"competitor_id" uuid NOT NULL,
	"fleet_name" text NOT NULL,
	"rank" integer,
	"fleet_size" integer,
	"multi_fleet" boolean DEFAULT false NOT NULL,
	"sail_number" text DEFAULT '' NOT NULL,
	"names" text[] NOT NULL,
	"clubs" text[] NOT NULL,
	"nationality" text,
	"age" integer,
	CONSTRAINT "published_placings_publication_id_competitor_id_fleet_name_pk" PRIMARY KEY("publication_id","competitor_id","fleet_name")
);
--> statement-breakpoint
ALTER TABLE "published_placings" ADD CONSTRAINT "published_placings_publication_id_published_series_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."published_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "published_placings" ADD CONSTRAINT "published_placings_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "published_placings_competitor_idx" ON "published_placings" USING btree ("competitor_id");--> statement-breakpoint
CREATE INDEX "published_placings_workspace_idx" ON "published_placings" USING btree ("workspace_id");