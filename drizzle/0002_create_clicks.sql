CREATE TABLE "clicks" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "clicks_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"url_id" bigint NOT NULL,
	"clicked_at" timestamp with time zone NOT NULL,
	"referrer_host" varchar(255),
	"browser" varchar(64),
	"os" varchar(64),
	"device" varchar(32),
	"country" char(2),
	"visitor_hash" char(32) NOT NULL,
	"is_bot" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "clicks" ADD CONSTRAINT "clicks_url_id_urls_id_fk" FOREIGN KEY ("url_id") REFERENCES "public"."urls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_clicks_url_id_clicked_at" ON "clicks" USING btree ("url_id","clicked_at");--> statement-breakpoint
CREATE INDEX "idx_clicks_clicked_at" ON "clicks" USING btree ("clicked_at");