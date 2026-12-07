/**
 * The one place that picks adapters for the ports.
 *
 * Going to production means changing this file only: for example
 *   decks: postgresDeckStore(pool)      instead of sqliteDeckStore(db)
 *   media: s3MediaStore(bucket)         instead of localMediaStore(db, dir)
 *   google: realGoogleProvider(id, key) instead of mockGoogleProvider()
 * Services, routes and the website stay as they are.
 */
import { join } from 'node:path';
import { openDatabase } from './adapters/sqlite/db';
import { sqliteCreatorStore, sqliteDeckStore, sqliteMaintenance, sqliteProgressStore, sqliteRateLimiter, sqliteReportStore, sqliteSettingsStore, sqliteUserStore } from './adapters/sqlite/stores';
import { sqliteAccountStore } from './adapters/sqlite/accounts';
import { sqliteResetLinkStore } from './adapters/sqlite/resets';
import { localMediaStore, mockGoogleProvider } from './adapters/local';
import { checkedMediaStore } from './media/files';
import { createAccountService } from './services/account';
import { createAuthService } from './services/auth';
import { createDeckService } from './services/decks';
import { createImportService } from './services/imports';
import { createModerationService } from './services/moderation';
import { createProgressService } from './services/progress';
import { createRecoveryService } from './services/recovery';
import { createHousekeeping } from './services/housekeeping';
import { createBackupService } from './services/backup';
import { createDashboardService } from './services/dashboard';
import { silentLogger, type Logger } from './logger';
import type { GoogleProvider } from './ports';

export interface ContainerOptions {
  dbFile: string;
  mediaDir: string;
  baseDomain?: string;
  /** The site's public address; password reset links are built from it. */
  publicUrl?: string;
  google?: GoogleProvider;
  /** Where backups go. Default: <mediaDir>/../backups. */
  backupDir?: string;
  /** How many database backups to keep. Default 14. */
  backupKeep?: number;
  /** Most bytes of uploads (audio, pictures) one account may store. Default 500 MB. */
  mediaQuotaBytes?: number;
  log?: Logger;
}

export const DEFAULT_MEDIA_QUOTA_MB = 500;

export function createContainer(opts: ContainerOptions) {
  const { db, sqlite, close } = openDatabase(opts.dbFile);
  const log = opts.log ?? silentLogger();

  const stores = {
    decks: sqliteDeckStore(db),
    creators: sqliteCreatorStore(db),
    users: sqliteUserStore(db),
    progress: sqliteProgressStore(db),
    reports: sqliteReportStore(db),
    settings: sqliteSettingsStore(db),
  };
  const limiter = sqliteRateLimiter(db);
  const maintenance = sqliteMaintenance(db, sqlite);
  const media = checkedMediaStore(localMediaStore(db, opts.mediaDir));
  const google = opts.google ?? mockGoogleProvider();

  return {
    db,
    close,
    log,
    stores,
    maintenance,
    media,
    limiter,
    google,
    baseDomain: opts.baseDomain ?? 'localhost',
    auth: createAuthService(stores.users, stores.creators),
    recovery: createRecoveryService({ users: stores.users, links: sqliteResetLinkStore(db), log, publicUrl: opts.publicUrl }),
    account: createAccountService({ accounts: sqliteAccountStore(db, sqlite), users: stores.users, media, limiter, log }),
    decks: createDeckService({ decks: stores.decks, creators: stores.creators, limiter, media }),
    imports: createImportService({ limiter, media, quotaBytes: opts.mediaQuotaBytes ?? DEFAULT_MEDIA_QUOTA_MB * 1024 * 1024 }),
    moderation: createModerationService({ decks: stores.decks, creators: stores.creators, reports: stores.reports, limiter }),
    progress: createProgressService({ decks: stores.decks, progress: stores.progress }),
    dashboard: createDashboardService({ decks: stores.decks, progress: stores.progress, settings: stores.settings }),
    housekeeping: createHousekeeping({ maintenance, media, log }),
    backups: createBackupService({ maintenance, backupDir: opts.backupDir ?? join(opts.mediaDir, '..', 'backups'), mediaDir: opts.mediaDir, keep: opts.backupKeep ?? 14, log }),
  };
}

export type Container = ReturnType<typeof createContainer>;
