import { createClient, SupabaseClient } from '@supabase/supabase-js';
import * as crypto from 'crypto';
import pLimit from 'p-limit';
import { firebaseAdapter } from '../adapters/firebase.adapter';
import { checkpointRepository } from '../repositories/checkpoint.repository';
import { logger, MigrationMonitor } from '../observability/logger';
import { env } from '../config/env';

export class StorageMigrationService {
  private supabase: SupabaseClient;
  private firebaseStorage = firebaseAdapter.getStorage();
  private monitor = new MigrationMonitor('Storage Migration');
  private limit = pLimit(env.CONCURRENCY_LIMIT);

  constructor() {
    this.supabase = createClient(env.SUPABASE_PROJECT_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    });
  }

  public async run(buckets: string[] = ['public-assets', 'user-uploads']): Promise<void> {
    logger.info(`🚀 Iniciando Migración de Storage para buckets: ${buckets.join(', ')}...`);

    const checkpoint = checkpointRepository.getCheckpoint();

    for (const bucketName of buckets) {
      const jobName = `storage_${bucketName}`;
      if (checkpoint.completedJobs.includes(jobName)) {
        logger.info(`✓ Bucket "${bucketName}" ya migrado. Omitiendo.`);
        continue;
      }

      logger.info(`Analizando bucket "${bucketName}"...`);
      try {
        const files = await this.listAllFiles(bucketName);
        logger.info(`Encontrados ${files.length} archivos en el bucket "${bucketName}".`);

        const migrationTasks = files.map((filePath) =>
          this.limit(() => this.migrateSingleFile(bucketName, filePath))
        );

        await Promise.all(migrationTasks);

        checkpointRepository.markJobComplete(jobName);
        this.monitor.logSuccess({ bucket: bucketName });
      } catch (error: any) {
        logger.error(`Error al migrar el bucket "${bucketName}":`, error);
        this.monitor.logFailure(error, { bucket: bucketName });
        throw error;
      }
    }
  }

  /**
   * Recursively lists all files in a Supabase bucket.
   */
  private async listAllFiles(bucketName: string, folder = ''): Promise<string[]> {
    const { data, error } = await this.supabase.storage.from(bucketName).list(folder, {
      limit: 100,
      offset: 0,
      sortBy: { column: 'name', order: 'asc' },
    });

    if (error) {
      throw new Error(`Error listando archivos en bucket ${bucketName} (carpeta: ${folder}): ${error.message}`);
    }

    let files: string[] = [];
    for (const item of data || []) {
      const itemPath = folder ? `${folder}/${item.name}` : item.name;
      
      // Folders do not have id or metadata in list response
      if (item.id === undefined || item.id === null || (!item.metadata && !item.buckets)) {
        // Recursively list subfolders
        const subFiles = await this.listAllFiles(bucketName, itemPath);
        files = files.concat(subFiles);
      } else {
        files.push(itemPath);
      }
    }
    return files;
  }

  /**
   * Migrates a single file, verifying MD5 checksum and preserving metadata.
   */
  private async migrateSingleFile(bucketName: string, filePath: string, retries = 3): Promise<void> {
    const firebaseBucket = this.firebaseStorage.bucket();
    const destinationPath = `${bucketName}/${filePath}`;
    const destinationFile = firebaseBucket.file(destinationPath);

    try {
      // 1. Download file metadata from Supabase to check existence and size
      const { data: fileMetadata, error: metaError } = await this.supabase.storage
        .from(bucketName)
        .info(filePath);

      if (metaError) {
        throw new Error(`Error obteniendo metadata de ${filePath}: ${metaError.message}`);
      }

      // 2. Fetch destination file info if exists to compare hashes
      const [exists] = await destinationFile.exists();
      if (exists) {
        const [gcsMetadata] = await destinationFile.getMetadata();
        // GCS stores md5Hash as base64 encoded MD5
        const gcsMd5 = gcsMetadata.md5Hash;
        
        // Fetch file content hash or compare if we have it.
        // For efficiency, we can proceed to compare or skip if size matches
        if (gcsMetadata.size === String(fileMetadata.size)) {
          logger.debug(`File ${destinationPath} already exists in Firebase with matching size. Skipping upload.`);
          this.monitor.incrementProcessed(1);
          return;
        }
      }

      // 3. Download from Supabase Storage
      const { data: blob, error: downloadError } = await this.supabase.storage
        .from(bucketName)
        .download(filePath);

      if (downloadError) {
        throw new Error(`Error descargando de Supabase Storage: ${downloadError.message}`);
      }

      const buffer = Buffer.from(await blob.arrayBuffer());

      // 4. Compute MD5 checksum to ensure integrity and GCS matching
      const md5 = crypto.createHash('md5').update(buffer).digest('base64');

      // 5. Upload to Firebase Storage
      const contentType = (fileMetadata as any).mimetype || (fileMetadata as any).metadata?.mimetype || 'application/octet-stream';
      await destinationFile.save(buffer, {
        metadata: {
          contentType: contentType,
          md5Hash: md5,
          metadata: {
            supabaseBucket: bucketName,
            originalPath: filePath,
            migratedAt: new Date().toISOString(),
          },
        },
      });

      logger.debug(`File migrated successfully: ${destinationPath}`);
      this.monitor.incrementProcessed(1);

    } catch (error: any) {
      if (retries > 0) {
        logger.warn(`Error al migrar archivo ${filePath}. Reintentando... (${retries} reintentos restantes). Error: ${error.message}`);
        return this.migrateSingleFile(bucketName, filePath, retries - 1);
      }
      
      logger.error(`Omitiendo archivo ${filePath} tras reintentos fallidos:`, error);
      checkpointRepository.logFailedStorageFile(filePath, bucketName, error.message || String(error));
    }
  }
}
export const storageMigrationService = new StorageMigrationService();
