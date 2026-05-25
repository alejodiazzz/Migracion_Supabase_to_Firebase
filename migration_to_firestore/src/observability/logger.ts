import * as winston from 'winston';
import { env } from '../config/env';

// Custom format to add correlation ID and runtime metrics
const enrichLogFormat = winston.format((info) => {
  // Add memory usage to every warning/error or periodically
  if (info.level === 'warn' || info.level === 'error') {
    const mem = process.memoryUsage();
    info.memory = {
      rss: `${Math.round(mem.rss / 1024 / 1024)}MB`,
      heapTotal: `${Math.round(mem.heapTotal / 1024 / 1024)}MB`,
      heapUsed: `${Math.round(mem.heapUsed / 1024 / 1024)}MB`,
    };
  }
  return info;
});

// Configure Winston Transports
const transports: winston.transport[] = [];

if (process.env.NODE_ENV === 'production') {
  // Production: JSON structured logging for Cloud Logging ingestion
  transports.push(
    new winston.transports.Console({
      format: winston.format.combine(
        enrichLogFormat(),
        winston.format.timestamp(),
        winston.format.json()
      ),
    })
  );
} else {
  // Development: Beautiful colored format for console readability
  transports.push(
    new winston.transports.Console({
      format: winston.format.combine(
        enrichLogFormat(),
        winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        winston.format.colorize(),
        winston.format.printf(({ timestamp, level, message, ...meta }) => {
          const metaString = Object.keys(meta).length ? ` ${JSON.stringify(meta, null, 2)}` : '';
          return `[${timestamp}] ${level}: ${message}${metaString}`;
        })
      ),
    })
  );
}

// Create Logger Instance
export const logger = winston.createLogger({
  level: env.LOG_LEVEL,
  transports,
  defaultMeta: { service: 'supabase-to-firebase-migration' },
});

// Helper class for telemetry of specific batches/jobs
export class MigrationMonitor {
  private startTime: number;
  private processedItems = 0;
  private jobName: string;

  constructor(jobName: string) {
    this.jobName = jobName;
    this.startTime = Date.now();
  }

  public incrementProcessed(count: number) {
    this.processedItems += count;
  }

  public logProgress() {
    const elapsedSeconds = (Date.now() - this.startTime) / 1000;
    const throughput = elapsedSeconds > 0 ? (this.processedItems / elapsedSeconds).toFixed(2) : '0';
    logger.info(`[TELEMETRY] ${this.jobName} progreso: ${this.processedItems} registros procesados. Rendimiento: ${throughput} items/seg. Tiempo transcurrido: ${elapsedSeconds.toFixed(1)}s`);
  }

  public logSuccess(extra: Record<string, any> = {}) {
    const elapsedSeconds = (Date.now() - this.startTime) / 1000;
    const throughput = elapsedSeconds > 0 ? (this.processedItems / elapsedSeconds).toFixed(2) : '0';
    logger.info(`[SUCCESS] ${this.jobName} completado con éxito. Total: ${this.processedItems} registros. Rendimiento promedio: ${throughput} items/seg. Tiempo total: ${elapsedSeconds.toFixed(1)}s`, extra);
  }

  public logFailure(error: any, extra: Record<string, any> = {}) {
    logger.error(`[FAILURE] ${this.jobName} falló con error: ${error.message || error}`, {
      ...extra,
      processedBeforeFailure: this.processedItems,
      errorStack: error.stack,
    });
  }
}
