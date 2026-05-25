/**
 * @file db-migration.integration.spec.ts
 * @description Integration tests for the DB migration pipeline.
 *
 * Prerequisites:
 *   - Firebase Emulators must be running (docker-compose up firebase-emulator)
 *   - FIRESTORE_EMULATOR_HOST env var must be set (e.g., localhost:8080)
 *
 * These tests validate end-to-end data fidelity:
 *   - Transformers produce correct Firestore documents
 *   - Batch writes succeed against the emulator
 *   - Idempotency: re-running the same data does not create duplicates
 */

import * as admin from 'firebase-admin';

// ─── Emulator Configuration ──────────────────────────────────────────────────
// Must be set BEFORE initializing Firebase Admin SDK
process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || 'localhost:8080';
process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || 'localhost:9099';

// ─── Test Fixtures ───────────────────────────────────────────────────────────
const MOCK_EVENT = {
  id_evento: 9001,
  nombre: 'Integration Test Conf 2025',
  descripcion: 'Evento de prueba de integración',
  fecha: new Date('2025-10-15'),
  hora_inicio: '09:00',
  hora_fin: '18:00',
  lugar: 'Auditorio Principal',
  ciudad: 'Bogotá',
  pais: 'Colombia',
  estado: 'publicado',
  capacidad: 500,
  precio_base: 150.00,
  moneda: 'COP',
  categoria: 'Tecnología',
  imagen_url: 'https://example.com/image.jpg',
};

const MOCK_TICKETS = [
  { id_ticket: 101, id_evento: 9001, tipo: 'General', precio: 150.00, disponibles: 400, capacidad: 400 },
  { id_ticket: 102, id_evento: 9001, tipo: 'VIP', precio: 350.00, disponibles: 100, capacidad: 100 },
];

const MOCK_AGENDA = [
  {
    id_agenda: 201,
    id_evento: 9001,
    titulo: 'Keynote de apertura',
    descripcion: 'Charla inaugural del evento',
    hora_inicio: '09:00',
    hora_fin: '10:00',
    id_conferencista: null,
  },
];

const MOCK_PROMOTIONS: any[] = [];

// ─── Helper ──────────────────────────────────────────────────────────────────
let app: admin.app.App;
let db: admin.firestore.Firestore;

function getOrInitApp(): admin.app.App {
  try {
    return admin.app('integration-test');
  } catch {
    return admin.initializeApp(
      {
        projectId: 'proyectofinale1-36080',
      },
      'integration-test'
    );
  }
}

async function clearCollection(collectionName: string): Promise<void> {
  const snapshot = await db.collection(collectionName).get();
  if (snapshot.empty) return;
  const batch = db.batch();
  snapshot.docs.forEach((doc) => batch.delete(doc.ref));
  await batch.commit();
}

// ─── Tests ───────────────────────────────────────────────────────────────────
describe('DB Migration Integration Tests (Firestore Emulator)', () => {
  beforeAll(async () => {
    app = getOrInitApp();
    db = admin.firestore(app);
    // Clean up test collections before running
    await clearCollection('eventos');
    await clearCollection('conferencistas');
  });

  afterAll(async () => {
    // Clean up after tests
    await clearCollection('eventos');
    await app.delete();
  });

  // ─── Test 1: EventTransformer produces valid Firestore document ─────────
  describe('EventTransformer → Firestore Write', () => {
    it('should write a denormalized event document to Firestore Emulator', async () => {
      const { EventTransformer } = await import('../../src/transformers/event.transformer');

      const speakersMap = new Map<number, any>();
      const docData = EventTransformer.toFirestoreDoc(
        MOCK_EVENT,
        MOCK_TICKETS,
        MOCK_AGENDA,
        speakersMap,
        MOCK_PROMOTIONS
      );

      // Write to emulator
      const docRef = db.collection('eventos').doc(String(MOCK_EVENT.id_evento));
      await docRef.set(docData);

      // Verify round-trip read
      const snap = await docRef.get();
      expect(snap.exists).toBe(true);
      const data = snap.data()!;

      expect(data.nombre).toBe(MOCK_EVENT.nombre);
      expect(data.ciudad).toBe(MOCK_EVENT.ciudad);
      expect(data.estado).toBe('publicado');
      expect(data.tickets).toHaveLength(2);
      expect(data.agenda).toHaveLength(1);
    });

    it('should be idempotent — re-writing the same doc does not create duplicates', async () => {
      const { EventTransformer } = await import('../../src/transformers/event.transformer');

      const speakersMap = new Map<number, any>();
      const docData = EventTransformer.toFirestoreDoc(
        MOCK_EVENT,
        MOCK_TICKETS,
        MOCK_AGENDA,
        speakersMap,
        MOCK_PROMOTIONS
      );

      const docRef = db.collection('eventos').doc(String(MOCK_EVENT.id_evento));

      // Write twice (simulating resume scenario)
      await docRef.set(docData);
      await docRef.set(docData);

      // Collection must still have exactly 1 document for this event
      const snap = await db.collection('eventos').where('id_evento', '==', MOCK_EVENT.id_evento).get();
      expect(snap.docs).toHaveLength(1);
    });
  });

  // ─── Test 2: Batch write respects Firestore 500-op limit ───────────────
  describe('Batch Write Safety', () => {
    it('should write 50 speaker documents in a single batch without error', async () => {
      const batch = db.batch();
      const speakers = Array.from({ length: 50 }, (_, i) => ({
        id_conferencista: i + 1,
        nombre: `Speaker ${i + 1}`,
        email: `speaker${i + 1}@example.com`,
        especialidad: 'Ingeniería',
        biografia: `Biografía del conferencista ${i + 1}`,
        empresa: `Empresa ${i + 1}`,
        redes_sociales: {},
      }));

      speakers.forEach((s) => {
        const ref = db.collection('conferencistas').doc(String(s.id_conferencista));
        batch.set(ref, s);
      });

      await expect(batch.commit()).resolves.not.toThrow();

      const snap = await db.collection('conferencistas').get();
      expect(snap.docs.length).toBe(50);
    });
  });

  // ─── Test 3: Subcollection writes ──────────────────────────────────────
  describe('Subcollection: Event Comments', () => {
    it('should write comment documents to the comentarios subcollection', async () => {
      const eventRef = db.collection('eventos').doc(String(MOCK_EVENT.id_evento));
      const commentRef = eventRef.collection('comentarios').doc('comment_001');

      await commentRef.set({
        id_comentario: 'comment_001',
        id_asistente: 'asistente_1',
        nombre_asistente: 'Juan Pérez',
        calificacion: 5,
        comentario: 'Excelente evento, muy bien organizado.',
        fecha: admin.firestore.Timestamp.now(),
        me_gusta: 12,
      });

      const snap = await commentRef.get();
      expect(snap.exists).toBe(true);
      expect(snap.data()!.calificacion).toBe(5);
      expect(snap.data()!.nombre_asistente).toBe('Juan Pérez');
    });
  });
});
