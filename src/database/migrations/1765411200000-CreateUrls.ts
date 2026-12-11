import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateUrls1765411200000 implements MigrationInterface {
    name = 'CreateUrls1765411200000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE "urls" (
                "id"         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                "code"       varchar(32) NOT NULL,
                "long_url"   text        NOT NULL,
                "url_hash"   char(64)    NOT NULL,
                "created_at" timestamptz NOT NULL,
                "expires_at" timestamptz NOT NULL,
                CONSTRAINT "uq_urls_code" UNIQUE ("code")
            )
        `);
        await queryRunner.query(`CREATE INDEX "idx_urls_url_hash_expires_at" ON "urls" ("url_hash", "expires_at")`);
        await queryRunner.query(`CREATE INDEX "idx_urls_expires_at" ON "urls" ("expires_at")`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "urls"`);
    }
}
