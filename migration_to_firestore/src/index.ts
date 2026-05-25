import { postgresAdapter } from './adapters/postgres.adapter';
import { firebaseAdapter } from './adapters/firebase.adapter';
import { checkpointRepository } from './repositories/checkpoint.repository';
import { AuthMigrationService } from './services/auth-migration.service';
import { DBMigrationService } from './services/db-migration.service';
import { storageMigrationService } from './services/storage-migration.service';
import { logger } from './observability/logger';

async function main() {
  const correlationId = `migration_${Date.now()}`;
  logger.defaultMeta = { ...logger.defaultMeta, correlationId };

  logger.info('======================================================================');
  logger.info('🔥 INICIANDO MOTOR DE MIGRACIÓN SUPABASE TO FIREBASE ENTERPRISE 🔥');
  logger.info('======================================================================');

  // 1. Health Checks
  const pgHealthy = await postgresAdapter.testConnection();
  const fbHealthy = await firebaseAdapter.testConnection();

  if (!pgHealthy || !fbHealthy) {
    logger.error('❌ Falló la verificación de salud de conexiones. Abortando migración.');
    process.exit(1);
  }

  const startTime = Date.now();

  try {
    // 2. Auth Migration
    const authService = new AuthMigrationService();
    await authService.run();

    // 3. Database Migration (PostgreSQL -> Firestore)
    const dbService = new DBMigrationService();
    await dbService.run();

    // 4. Storage Migration (Supabase Storage -> Firebase Storage)
    // Run for default bucket names. Can configure via environment if necessary.
    await storageMigrationService.run(['public-assets', 'user-uploads']);

    // 5. Final Report
    const elapsedSeconds = (Date.now() - startTime) / 1000;
    const checkpoint = checkpointRepository.getCheckpoint();

    logger.info('======================================================================');
    logger.info('🏆 MIGRACIÓN COMPLETADA CON ÉXITO 🏆');
    logger.info('======================================================================');
    logger.info(`Tiempo total de ejecución: ${elapsedSeconds.toFixed(1)} segundos.`);
    logger.info(`Entidades completadas: ${checkpoint.completedJobs.join(', ')}`);
    
    if (checkpoint.failedUsers.length > 0) {
      logger.warn(`⚠️ Se registraron ${checkpoint.failedUsers.length} fallos en usuarios (Revisa ${env_checkpoint_path()}).`);
    }
    if (checkpoint.failedStorageFiles.length > 0) {
      logger.warn(`⚠️ Se registraron ${checkpoint.failedStorageFiles.length} fallos en archivos de Storage (Revisa ${env_checkpoint_path()}).`);
    }

  } catch (error: any) {
    logger.error('💥 Error crítico en el pipeline de migración:', error);
    process.exit(1);
  } finally {
    // Clean up adapters
    await postgresAdapter.close();
    logger.info('Pool de conexiones cerrado. Fin del proceso.');
  }
}

function env_checkpoint_path(): string {
  try {
    const { env } = require('./config/env');
    return env.CHECKPOINT_PATH;
  } catch {
    return './migration_checkpoint.json';
  }
}

// Run CLI
main();
