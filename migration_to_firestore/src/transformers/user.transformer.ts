import { auth } from 'firebase-admin';
import { logger } from '../observability/logger';

export interface SupabaseUserRow {
  id: string;
  email: string;
  encrypted_password?: string;
  raw_user_meta_data?: any;
}

export class UserTransformer {
  /**
   * Transforms a raw PostgreSQL auth.users row into a Firebase UserImportRecord.
   */
  public static toFirebaseImportRecord(row: SupabaseUserRow): auth.UserImportRecord {
    const firebaseRecord: auth.UserImportRecord = {
      uid: row.id,
      email: row.email,
    };

    // Handle Bcrypt password hash preservation
    if (row.encrypted_password) {
      // Firebase expects BCRYPT hash as a Buffer of the ASCII bcrypt string
      firebaseRecord.passwordHash = Buffer.from(row.encrypted_password);
    }

    // Process user metadata and custom claims from Supabase raw_user_meta_data
    if (row.raw_user_meta_data) {
      const meta = typeof row.raw_user_meta_data === 'string'
        ? JSON.parse(row.raw_user_meta_data)
        : row.raw_user_meta_data;

      // Extract display name
      const displayName = meta.nombre || meta.full_name || meta.name;
      if (displayName) {
        firebaseRecord.displayName = displayName;
      }

      // Extract phone number (must be in E.164 format)
      let phone = meta.telefono || meta.phone_number || meta.phone;
      if (phone) {
        // Strip out non-digits except +
        phone = phone.replace(/[^\d+]/g, '');
        // Validate basic format (e.g. +573001234567)
        if (/^\+?[1-9]\d{1,14}$/.test(phone)) {
          // If no +, assume Colombian default (+57) for this event system if it matches Colombia mobile format
          if (!phone.startsWith('+')) {
            if (phone.length === 10 && phone.startsWith('3')) {
              phone = `+57${phone}`;
            } else {
              phone = `+${phone}`;
            }
          }
          firebaseRecord.phoneNumber = phone;
        } else {
          logger.warn(`Número de teléfono inválido omitido para el usuario ${row.email}: ${meta.telefono}`);
        }
      }

      // Extract claims/roles
      const claims: Record<string, any> = {};
      if (meta.role || meta.role_name) {
        claims.role = meta.role || meta.role_name;
      }
      if (meta.admin === true || meta.es_admin === true) {
        claims.admin = true;
      }

      if (Object.keys(claims).length > 0) {
        firebaseRecord.customClaims = claims;
      }
    }

    return firebaseRecord;
  }
}
