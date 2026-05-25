import { UserTransformer, SupabaseUserRow } from '../src/transformers/user.transformer';

describe('UserTransformer Tests', () => {
  it('should transform standard user attributes and buffer password hash', () => {
    const rawUser: SupabaseUserRow = {
      id: 'd9b0a1a0-1234-5678-abcd-1234567890ab',
      email: 'test@example.com',
      encrypted_password: '$2a$10$abcdefghijklmnopqrstuv',
    };

    const result = UserTransformer.toFirebaseImportRecord(rawUser);

    expect(result.uid).toBe(rawUser.id);
    expect(result.email).toBe(rawUser.email);
    expect(result.passwordHash).toBeInstanceOf(Buffer);
    expect(result.passwordHash?.toString()).toBe(rawUser.encrypted_password);
  });

  it('should extract displayName and format E.164 phone numbers', () => {
    const rawUser: SupabaseUserRow = {
      id: 'user-2',
      email: 'john@doe.com',
      raw_user_meta_data: {
        nombre: 'John Doe',
        telefono: '3007259292', // Colombian number format
      },
    };

    const result = UserTransformer.toFirebaseImportRecord(rawUser);

    expect(result.displayName).toBe('John Doe');
    expect(result.phoneNumber).toBe('+573007259292');
  });

  it('should map custom roles and admin flags to customClaims', () => {
    const rawUser: SupabaseUserRow = {
      id: 'user-3',
      email: 'admin@doe.com',
      raw_user_meta_data: {
        role: 'coordinator',
        es_admin: true,
      },
    };

    const result = UserTransformer.toFirebaseImportRecord(rawUser);

    expect(result.customClaims).toBeDefined();
    expect(result.customClaims?.role).toBe('coordinator');
    expect(result.customClaims?.admin).toBe(true);
  });
});
