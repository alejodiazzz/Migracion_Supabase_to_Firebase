import { Pool, PoolClient } from 'pg';
import { env } from '../config/env';
import { logger } from '../observability/logger';

class PostgresAdapter {
  private pool: Pool | null = null;

  public getPool(): Pool {
    if (!this.pool) {
      logger.debug('Inicializando el Pool de conexiones a PostgreSQL...');
      this.pool = new Pool({
        host: env.SUPABASE_DB_HOST,
        port: env.SUPABASE_DB_PORT,
        user: env.SUPABASE_DB_USER,
        password: env.SUPABASE_DB_PASSWORD,
        database: env.SUPABASE_DB_NAME,
        ssl: { rejectUnauthorized: false }, // Supabase SSL pooler connection
        max: env.CONCURRENCY_LIMIT + 2, // Ensure pool is large enough for concurrent workers
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
      });

      this.pool.on('error', (err) => {
        logger.error('Error inesperado en el pool de PostgreSQL:', err);
      });
    }
    return this.pool;
  }

  public async testConnection(): Promise<boolean> {
    try {
      const client = await this.getPool().connect();
      const res = await client.query('SELECT NOW()');
      client.release();
      logger.info('✅ Conexión a PostgreSQL (Supabase) exitosa.', { time: res.rows[0].now });
      return true;
    } catch (error: any) {
      logger.error('❌ Fallo al conectar a PostgreSQL (Supabase):', error);
      return false;
    }
  }

  public async query<T = any>(text: string, params?: any[]): Promise<T[]> {
    const pool = this.getPool();
    const res = await pool.query(text, params);
    return res.rows;
  }

  public async getClient(): Promise<PoolClient> {
    return await this.getPool().connect();
  }

  public async close(): Promise<void> {
    if (this.pool) {
      logger.info('Cerrando el Pool de conexiones a PostgreSQL...');
      await this.pool.end();
      this.pool = null;
    }
  }
}

export const postgresAdapter = new PostgresAdapter();
