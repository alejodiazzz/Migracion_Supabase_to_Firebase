import * as fs from 'fs';
import * as path from 'path';
import { env } from '../config/env';
import { logger } from '../observability/logger';

export interface CheckpointData {
  completedJobs: string[];
  currentJob: string | null;
  lastProcessedId: number | string | null;
  timestamp: string;
  failedUsers: Array<{ email: string; uid: string; error: string }>;
  failedStorageFiles: Array<{ path: string; bucket: string; error: string }>;
}

class CheckpointRepository {
  private filePath: string;

  constructor() {
    this.filePath = path.resolve(process.cwd(), env.CHECKPOINT_PATH);
  }

  public getCheckpoint(): CheckpointData {
    if (!env.MIGRATION_RESUME) {
      logger.info('MIGRATION_RESUME está desactivado. Iniciando migración desde cero.');
      return this.createEmptyCheckpoint();
    }

    if (!fs.existsSync(this.filePath)) {
      logger.debug(`No se encontró un archivo de checkpoint en ${this.filePath}. Creando uno nuevo...`);
      return this.createEmptyCheckpoint();
    }

    try {
      const data = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      logger.info(`💾 Checkpoint cargado con éxito desde ${this.filePath}.`, {
        completedJobs: data.completedJobs,
        currentJob: data.currentJob,
        lastProcessedId: data.lastProcessedId,
      });
      return data;
    } catch (error) {
      logger.error(`Error al leer el archivo de checkpoint en ${this.filePath}. Iniciando desde cero.`, error);
      return this.createEmptyCheckpoint();
    }
  }

  public saveCheckpoint(data: Partial<CheckpointData>): void {
    try {
      const current = fs.existsSync(this.filePath)
        ? JSON.parse(fs.readFileSync(this.filePath, 'utf8'))
        : this.createEmptyCheckpoint();

      const updated: CheckpointData = {
        ...current,
        ...data,
        timestamp: new Date().toISOString(),
      };

      fs.writeFileSync(this.filePath, JSON.stringify(updated, null, 2), 'utf8');
      logger.debug(`Checkpoint guardado en ${env.CHECKPOINT_PATH}`);
    } catch (error) {
      logger.error('Error al guardar el checkpoint:', error);
    }
  }

  public markJobComplete(jobName: string): void {
    const current = this.getCheckpoint();
    if (!current.completedJobs.includes(jobName)) {
      current.completedJobs.push(jobName);
    }
    current.currentJob = null;
    current.lastProcessedId = null;
    this.saveCheckpoint(current);
    logger.info(`✨ Job "${jobName}" marcado como completado.`);
  }

  public logFailedUser(email: string, uid: string, errorMsg: string): void {
    const current = this.getCheckpoint();
    current.failedUsers.push({ email, uid, error: errorMsg });
    this.saveCheckpoint({ failedUsers: current.failedUsers });
  }

  public logFailedStorageFile(filePath: string, bucket: string, errorMsg: string): void {
    const current = this.getCheckpoint();
    current.failedStorageFiles.push({ path: filePath, bucket, error: errorMsg });
    this.saveCheckpoint({ failedStorageFiles: current.failedStorageFiles });
  }

  public reset(): void {
    if (fs.existsSync(this.filePath)) {
      fs.unlinkSync(this.filePath);
      logger.info('Checkpoint reseteado.');
    }
  }

  private createEmptyCheckpoint(): CheckpointData {
    return {
      completedJobs: [],
      currentJob: null,
      lastProcessedId: null,
      timestamp: new Date().toISOString(),
      failedUsers: [],
      failedStorageFiles: [],
    };
  }
}

export const checkpointRepository = new CheckpointRepository();
