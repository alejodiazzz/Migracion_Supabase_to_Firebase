import * as dotenv from 'dotenv';
import * as path from 'path';
import { z } from 'zod';

// Resolve environment file location (project root)
const envPath = path.resolve(process.cwd(), '.env');
dotenv.config({ path: envPath });

const envSchema = z.object({
  SUPABASE_DB_HOST: z.string().min(1, 'SUPABASE_DB_HOST es requerido'),
  SUPABASE_DB_PORT: z.coerce.number().default(5432),
  SUPABASE_DB_USER: z.string().min(1, 'SUPABASE_DB_USER es requerido'),
  SUPABASE_DB_PASSWORD: z.string().min(1, 'SUPABASE_DB_PASSWORD es requerido'),
  SUPABASE_DB_NAME: z.string().default('postgres'),
  
  SUPABASE_PROJECT_URL: z.string().url('SUPABASE_PROJECT_URL debe ser una URL válida'),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1, 'SUPABASE_SERVICE_ROLE_KEY es requerido'),
  
  FIREBASE_SERVICE_ACCOUNT_PATH: z.string().optional(),
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_CLIENT_EMAIL: z.string().email('FIREBASE_CLIENT_EMAIL debe ser un correo válido').optional(),
  FIREBASE_PRIVATE_KEY: z.string().optional(),
  
  BATCH_SIZE: z.coerce.number().int().positive().default(500),
  CONCURRENCY_LIMIT: z.coerce.number().int().positive().default(10),
  LOG_LEVEL: z.string().default('info'),
  CHECKPOINT_PATH: z.string().default('./migration_checkpoint.json'),
  MIGRATION_RESUME: z.preprocess(
    (val) => val === 'true' || val === true,
    z.boolean()
  ).default(true),
}).refine((data) => {
  // Validate that either service account path OR individual credentials are provided
  if (data.FIREBASE_SERVICE_ACCOUNT_PATH) {
    return true;
  }
  return !!(data.FIREBASE_PROJECT_ID && data.FIREBASE_CLIENT_EMAIL && data.FIREBASE_PRIVATE_KEY);
}, {
  message: "Debe proporcionar FIREBASE_SERVICE_ACCOUNT_PATH o bien (FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL y FIREBASE_PRIVATE_KEY)",
  path: ["FIREBASE_SERVICE_ACCOUNT_PATH"]
});

let parsedEnv;
try {
  parsedEnv = envSchema.parse(process.env);
} catch (error: any) {
  console.error('❌ Error de validación de variables de entorno:');
  if (error instanceof z.ZodError) {
    error.errors.forEach((err) => {
      console.error(`   - ${err.path.join('.')}: ${err.message}`);
    });
  } else {
    console.error(error);
  }
  process.exit(1);
}

export const env = parsedEnv;
