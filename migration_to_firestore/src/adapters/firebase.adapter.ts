import * as admin from 'firebase-admin';
import * as fs from 'fs';
import * as path from 'path';
import { env } from '../config/env';
import { logger } from '../observability/logger';

class FirebaseAdapter {
  private app: admin.app.App | null = null;

  public getApp(): admin.app.App {
    if (!this.app) {
      logger.debug('Inicializando Firebase Admin SDK...');
      
      let credential: admin.ServiceAccount;

      if (env.FIREBASE_SERVICE_ACCOUNT_PATH) {
        const resolvedPath = path.resolve(process.cwd(), env.FIREBASE_SERVICE_ACCOUNT_PATH);
        logger.debug(`Cargando cuenta de servicio de Firebase desde: ${resolvedPath}`);
        if (!fs.existsSync(resolvedPath)) {
          throw new Error(`Archivo de cuenta de servicio de Firebase no encontrado en: ${resolvedPath}`);
        }
        credential = JSON.parse(fs.readFileSync(resolvedPath, 'utf8'));
      } else {
        logger.debug('Inicializando Firebase Admin mediante variables de entorno...');
        // Replace string escaped newlines in env private key (common issue in cloud providers)
        const privateKey = env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');
        credential = {
          projectId: env.FIREBASE_PROJECT_ID,
          clientEmail: env.FIREBASE_CLIENT_EMAIL,
          privateKey: privateKey,
        };
      }

      this.app = admin.initializeApp({
        credential: admin.credential.cert(credential),
        storageBucket: `${credential.projectId}.appspot.com`, // Default storage bucket
      });
      
      logger.info('✅ Firebase Admin SDK inicializado.', { projectId: credential.projectId });
    }
    return this.app;
  }

  public getFirestore(): admin.firestore.Firestore {
    return this.getApp().firestore();
  }

  public getAuth(): admin.auth.Auth {
    return this.getApp().auth();
  }

  public getStorage(): admin.storage.Storage {
    return this.getApp().storage();
  }

  public async testConnection(): Promise<boolean> {
    try {
      // Test firestore write and delete or query metadata
      const db = this.getFirestore();
      // Try to read settings or check collection metadata
      await db.collection('_migration_health').limit(1).get();
      logger.info('✅ Conexión a Firebase (Firestore) exitosa.');
      return true;
    } catch (error: any) {
      logger.error('❌ Fallo al conectar a Firebase:', error);
      return false;
    }
  }
}

export const firebaseAdapter = new FirebaseAdapter();
