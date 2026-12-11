CREATE TABLE "urls" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "urls_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"code" varchar(32) NOT NULL,
	"long_url" text NOT NULL,
	"url_hash" char(64) NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "uq_urls_code" UNIQUE("code")
);
--> statement-breakpoint
CREATE INDEX "idx_urls_url_hash_expires_at" ON "urls" USING btree ("url_hash","expires_at");--> statement-breakpoint
CREATE INDEX "idx_urls_expires_at" ON "urls" USING btree ("expires_at");