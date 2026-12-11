import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

@Entity('urls')
@Index('idx_urls_url_hash_expires_at', ['urlHash', 'expiresAt'])
@Index('idx_urls_expires_at', ['expiresAt'])
export class UrlEntity {
    @PrimaryGeneratedColumn('identity', { type: 'bigint', generatedIdentity: 'ALWAYS' })
    id: string;

    @Column({ type: 'varchar', length: 32, unique: true })
    code: string;

    @Column({ name: 'long_url', type: 'text' })
    longUrl: string;

    /** sha256(long_url) in hex: keeps the lookup index small even for very long URLs. */
    @Column({ name: 'url_hash', type: 'char', length: 64 })
    urlHash: string;

    @Column({ name: 'created_at', type: 'timestamptz' })
    createdAt: Date;

    @Column({ name: 'expires_at', type: 'timestamptz' })
    expiresAt: Date;
}
