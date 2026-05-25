import { firebaseAdapter } from '../adapters/firebase.adapter';
import { postgresAdapter } from '../adapters/postgres.adapter';
import { UserTransformer } from '../transformers/user.transformer';
import { checkpointRepository } from '../repositories/checkpoint.repository';
import { logger, MigrationMonitor } from '../observability/logger';
import { env } from '../config/env';

export class AuthMigrationService {
  private auth = firebaseAdapter.getAuth();
  private monitor = new MigrationMonitor('Auth Migration');

  public async run(): Promise<void> {
    logger.info('🚀 Iniciando Migración de Autenticación...');

    const checkpoint = checkpointRepository.getCheckpoint();
    if (checkpoint.completedJobs.includes('auth')) {
      logger.info('✓ La migración de Auth ya fue completada previamente. Omitiendo.');
      return;
    }

    let lastId = checkpoint.currentJob === 'auth' ? (checkpoint.lastProcessedId as string) : null;
    const limit = 1000; // Firebase Admin SDK limit for importUsers is 1000
    let hasMore = true;

    checkpointRepository.saveCheckpoint({ currentJob: 'auth', lastProcessedId: lastId });

    try {
      while (hasMore) {
        // Query users using keyset pagination
        let sql = `
          SELECT id, email, encrypted_password, raw_user_meta_data
          FROM auth.users
        `;
        const params: any[] = [];
        if (lastId) {
          sql += ' WHERE id > $1';
          params.push(lastId);
          params.push(limit);
          sql += ' ORDER BY id ASC LIMIT $2';
        } else {
          params.push(limit);
          sql += ' ORDER BY id ASC LIMIT $1';
        }

        const rows = await postgresAdapter.query(sql, params);
        if (rows.length === 0) {
          hasMore = false;
          break;
        }

        logger.info(`Procesando lote de ${rows.length} usuarios de Auth...`);

        // Transform records
        const records = rows.map(r => UserTransformer.toFirebaseImportRecord(r));

        // Bulk Import to Firebase Auth
        const result = await this.auth.importUsers(records, {
          hash: {
            algorithm: 'BCRYPT',
          },
        });

        this.monitor.incrementProcessed(result.successCount);

        // Check for failures and log them
        if (result.failureCount > 0) {
          logger.warn(`El lote tuvo ${result.failureCount} fallos de importación de usuarios.`);
          result.errors.forEach((err) => {
            const index = err.index;
            const failedUser = records[index];
            const errorMsg = err.error.message;
            logger.error(`Fallo al importar usuario ${failedUser.email}: ${errorMsg}`);
            checkpointRepository.logFailedUser(failedUser.email || 'unknown', failedUser.uid, errorMsg);
          });
        }

        // Set checkpoint for resume
        lastId = rows[rows.length - 1].id;
        checkpointRepository.saveCheckpoint({ currentJob: 'auth', lastProcessedId: lastId });
        this.monitor.logProgress();

        if (rows.length < limit) {
          hasMore = false;
        }
      }

      checkpointRepository.markJobComplete('auth');
      this.monitor.logSuccess();

    } catch (error: any) {
      this.monitor.logFailure(error);
      throw error;
    }
  }
}
