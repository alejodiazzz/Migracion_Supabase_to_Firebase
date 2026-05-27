import express from 'express';
import * as path from 'path';
import * as fs from 'fs';
import { postgresAdapter } from './adapters/postgres.adapter';
import { firebaseAdapter } from './adapters/firebase.adapter';
import { checkpointRepository } from './repositories/checkpoint.repository';
import { AuthMigrationService } from './services/auth-migration.service';
import { DBMigrationService } from './services/db-migration.service';
import { storageMigrationService } from './services/storage-migration.service';
import { EventTransformer } from './transformers/event.transformer';
import { AssistantTransformer } from './transformers/assistant.transformer';
import { logger } from './observability/logger';
import { env } from './config/env';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

// Initialize connections
const db = firebaseAdapter.getFirestore();

// Background migration state
let migrationRunning = false;
let migrationStatus = 'idle'; // 'idle' | 'running' | 'success' | 'failed'
let migrationError: string | null = null;
let migrationStartTime: number | null = null;
let migrationElapsedTime = 0;

// API: Stats Comparison
app.get('/api/stats', async (req, res) => {
  try {
    let supabaseStats = { speakers: 0, events: 0, assistants: 0, promotions: 0 };
    let firebaseStats = { speakers: 0, events: 0, assistants: 0, promotions: 0 };
    let supabaseError: string | null = null;
    let firebaseError: string | null = null;

    // 1. Get Supabase (PostgreSQL) counts
    try {
      const [speakersPg] = await postgresAdapter.query('SELECT COUNT(*)::int as count FROM conferencista');
      const [eventsPg] = await postgresAdapter.query('SELECT COUNT(*)::int as count FROM evento');
      const [assistantsPg] = await postgresAdapter.query('SELECT COUNT(*)::int as count FROM asistente');
      const [promotionsPg] = await postgresAdapter.query('SELECT COUNT(*)::int as count FROM promocion WHERE aplica_a_todos = true');

      supabaseStats = {
        speakers: speakersPg?.count || 0,
        events: eventsPg?.count || 0,
        assistants: assistantsPg?.count || 0,
        promotions: promotionsPg?.count || 0,
      };
    } catch (error: any) {
      supabaseError = error.message;
      logger.error('Error fetching Supabase statistics:', error);
    }

    // 2. Get Firebase (Firestore) counts
    try {
      const speakersFb = (await db.collection('conferencistas').count().get()).data().count;
      const eventsFb = (await db.collection('eventos').count().get()).data().count;
      const assistantsFb = (await db.collection('asistentes').count().get()).data().count;
      const promotionsFb = (await db.collection('promociones_globales').count().get()).data().count;

      firebaseStats = {
        speakers: speakersFb,
        events: eventsFb,
        assistants: assistantsFb,
        promotions: promotionsFb,
      };
    } catch (error: any) {
      firebaseError = error.message;
      logger.error('Error fetching Firebase statistics:', error);
    }

    // 3. Get Checkpoint data
    const checkpoint = checkpointRepository.getCheckpoint();

    res.json({
      supabase: supabaseStats,
      firebase: firebaseStats,
      supabaseError,
      firebaseError,
      checkpoint,
      migration: {
        running: migrationRunning,
        status: migrationStatus,
        error: migrationError,
        elapsedTime: migrationRunning && migrationStartTime ? Math.round((Date.now() - migrationStartTime) / 1000) : migrationElapsedTime,
      }
    });
  } catch (error: any) {
    logger.error('Error fetching statistics:', error);
    res.status(500).json({ error: error.message });
  }
});

// API: Speakers (Conferencistas)
app.get('/api/speakers', async (req, res) => {
  try {
    let pgRows: any[] = [];
    const fbMap = new Map();
    let supabaseError: string | null = null;
    let firebaseError: string | null = null;

    try {
      pgRows = await postgresAdapter.query('SELECT * FROM conferencista ORDER BY id_conferencista ASC');
    } catch (error: any) {
      supabaseError = error.message;
      logger.error('Error fetching PG speakers:', error);
    }

    try {
      const fbSnapshot = await db.collection('conferencistas').get();
      fbSnapshot.forEach((doc) => {
        fbMap.set(Number(doc.id), doc.data());
      });
    } catch (error: any) {
      firebaseError = error.message;
      logger.error('Error fetching FB speakers:', error);
    }

    if (supabaseError && firebaseError) {
      return res.status(500).json({ error: `Ambas bases de datos fallaron. Supabase: ${supabaseError}. Firebase: ${firebaseError}` });
    }

    const speakersList: any[] = [];

    // Map PG records and match with Firestore
    pgRows.forEach((row) => {
      const fbData = fbMap.get(row.id_conferencista);
      speakersList.push({
        id: row.id_conferencista,
        nombre: row.nombre,
        email: row.email,
        especialidad: row.especialidad,
        biografia: row.biografia,
        empresa: row.empresa,
        redes_sociales: row.redes_sociales,
        inSupabase: true,
        inFirebase: !!fbData,
        syncStatus: !!fbData ? 'Sincronizado' : 'Solo en Supabase',
        supabaseData: row,
        firebaseData: fbData || null,
      });
      // Remove from map to see what is only in Firebase
      fbMap.delete(row.id_conferencista);
    });

    // Add remaining Firestore-only items
    fbMap.forEach((val, key) => {
      speakersList.push({
        id: key,
        nombre: val.nombre,
        email: val.email,
        especialidad: val.especialidad,
        biografia: val.biografia,
        empresa: val.empresa,
        redes_sociales: val.redes_sociales,
        inSupabase: false,
        inFirebase: true,
        syncStatus: 'Solo en Firebase',
        supabaseData: null,
        firebaseData: val,
      });
    });

    // Sort by id
    speakersList.sort((a, b) => a.id - b.id);
    res.json(speakersList);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Add Speaker
app.post('/api/speakers/:db', async (req, res) => {
  const targetDb = req.params.db;
  const { nombre, email, especialidad, biografia, empresa, redes_sociales } = req.body;
  let { id } = req.body;

  try {
    if (targetDb === 'supabase') {
      // Insert to Postgres
      let row;
      if (id) {
        [row] = await postgresAdapter.query(
          `INSERT INTO conferencista (id_conferencista, nombre, email, especialidad, biografia, empresa, redes_sociales)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
          [id, nombre, email, especialidad, biografia, empresa, JSON.stringify(redes_sociales || {})]
        );
      } else {
        [row] = await postgresAdapter.query(
          `INSERT INTO conferencista (nombre, email, especialidad, biografia, empresa, redes_sociales)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
          [nombre, email, especialidad, biografia, empresa, JSON.stringify(redes_sociales || {})]
        );
      }
      res.status(201).json(row);
    } else if (targetDb === 'firebase') {
      // Insert to Firestore
      if (!id) {
        // Generate an ID based on current max ID or timestamp
        const [maxRow] = await postgresAdapter.query('SELECT MAX(id_conferencista) as max FROM conferencista');
        id = (maxRow?.max || 0) + 1;
      }
      const data = {
        id_conferencista: Number(id),
        nombre,
        email,
        especialidad,
        biografia,
        empresa,
        redes_sociales: redes_sociales || {},
      };
      await db.collection('conferencistas').doc(String(id)).set(data);
      res.status(201).json(data);
    } else {
      res.status(400).json({ error: 'Database inválida' });
    }
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Update Speaker
app.put('/api/speakers/:db/:id', async (req, res) => {
  const { db: targetDb, id } = req.params;
  const { nombre, email, especialidad, biografia, empresa, redes_sociales } = req.body;

  try {
    if (targetDb === 'supabase') {
      const [row] = await postgresAdapter.query(
        `UPDATE conferencista SET nombre=$1, email=$2, especialidad=$3, biografia=$4, empresa=$5, redes_sociales=$6
         WHERE id_conferencista=$7 RETURNING *`,
        [nombre, email, especialidad, biografia, empresa, JSON.stringify(redes_sociales || {}), id]
      );
      if (!row) return res.status(404).json({ error: 'Registro no encontrado' });
      res.json(row);
    } else if (targetDb === 'firebase') {
      const docRef = db.collection('conferencistas').doc(String(id));
      const doc = await docRef.get();
      if (!doc.exists) return res.status(404).json({ error: 'Documento no encontrado' });

      await docRef.update({
        nombre,
        email,
        especialidad,
        biografia,
        empresa,
        redes_sociales: redes_sociales || {},
      });
      res.json({ id_conferencista: Number(id), nombre, email, especialidad, biografia, empresa, redes_sociales });
    } else {
      res.status(400).json({ error: 'Database inválida' });
    }
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Delete Speaker
app.delete('/api/speakers/:db/:id', async (req, res) => {
  const { db: targetDb, id } = req.params;
  try {
    if (targetDb === 'supabase') {
      await postgresAdapter.query('DELETE FROM conferencista WHERE id_conferencista = $1', [id]);
      res.json({ success: true });
    } else if (targetDb === 'firebase') {
      await db.collection('conferencistas').doc(String(id)).delete();
      res.json({ success: true });
    } else {
      res.status(400).json({ error: 'Database inválida' });
    }
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Migrate single Speaker
app.post('/api/speakers/migrate/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const [speaker] = await postgresAdapter.query('SELECT * FROM conferencista WHERE id_conferencista = $1', [id]);
    if (!speaker) return res.status(404).json({ error: 'Speaker no encontrado en Supabase' });

    await db.collection('conferencistas').doc(String(id)).set({
      id_conferencista: speaker.id_conferencista,
      nombre: speaker.nombre,
      email: speaker.email,
      especialidad: speaker.especialidad,
      biografia: speaker.biografia,
      empresa: speaker.empresa,
      redes_sociales: speaker.redes_sociales,
    });

    res.json({ success: true, message: `Conferencista ${id} migrado exitosamente.` });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// API: Events (Eventos)
app.get('/api/events', async (req, res) => {
  try {
    let pgRows: any[] = [];
    const fbMap = new Map();
    let supabaseError: string | null = null;
    let firebaseError: string | null = null;

    try {
      pgRows = await postgresAdapter.query('SELECT * FROM evento ORDER BY id_evento ASC');
    } catch (error: any) {
      supabaseError = error.message;
      logger.error('Error fetching PG events:', error);
    }

    try {
      const fbSnapshot = await db.collection('eventos').get();
      fbSnapshot.forEach((doc) => {
        fbMap.set(Number(doc.id), doc.data());
      });
    } catch (error: any) {
      firebaseError = error.message;
      logger.error('Error fetching FB events:', error);
    }

    if (supabaseError && firebaseError) {
      return res.status(500).json({ error: `Ambas bases de datos fallaron. Supabase: ${supabaseError}. Firebase: ${firebaseError}` });
    }

    const list: any[] = [];

    pgRows.forEach((row) => {
      const fbData = fbMap.get(row.id_evento);
      list.push({
        id: row.id_evento,
        nombre: row.nombre,
        descripcion: row.descripcion,
        fecha_inicio: row.fecha_inicio,
        fecha_fin: row.fecha_fin,
        estado: row.estado,
        capacidad: row.capacidad,
        precio_base: row.precio_base,
        moneda: row.moneda,
        categoria: row.categoria,
        inSupabase: true,
        inFirebase: !!fbData,
        syncStatus: firebaseError ? 'Firebase no disponible' : (!!fbData ? 'Sincronizado' : 'Solo en Supabase'),
        supabaseData: row,
        firebaseData: fbData || null,
      });
      fbMap.delete(row.id_evento);
    });

    fbMap.forEach((val, key) => {
      list.push({
        id: key,
        nombre: val.nombre,
        descripcion: val.descripcion,
        fecha_inicio: val.fecha_inicio,
        fecha_fin: val.fecha_fin,
        estado: val.estado,
        capacidad: val.capacidad,
        precio_base: val.precio_base,
        moneda: val.moneda,
        categoria: val.categoria,
        inSupabase: false,
        inFirebase: true,
        syncStatus: 'Solo en Firebase',
        supabaseData: null,
        firebaseData: val,
      });
    });

    list.sort((a, b) => a.id - b.id);
    res.json(list);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Add Event
app.post('/api/events/:db', async (req, res) => {
  const targetDb = req.params.db;
  const { nombre, descripcion, fecha_inicio, fecha_fin, estado, capacidad, precio_base, moneda, categoria, imagen_url } = req.body;
  let { id } = req.body;

  try {
    if (targetDb === 'supabase') {
      let row;
      if (id) {
        [row] = await postgresAdapter.query(
          `INSERT INTO evento (id_evento, nombre, descripcion, fecha_inicio, fecha_fin, estado, capacidad, precio_base, moneda, categoria, imagen_url)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
          [id, nombre, descripcion, fecha_inicio, fecha_fin, estado, capacidad, precio_base, moneda, categoria, imagen_url]
        );
      } else {
        [row] = await postgresAdapter.query(
          `INSERT INTO evento (nombre, descripcion, fecha_inicio, fecha_fin, estado, capacidad, precio_base, moneda, categoria, imagen_url)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
          [nombre, descripcion, fecha_inicio, fecha_fin, estado, capacidad, precio_base, moneda, categoria, imagen_url]
        );
      }
      res.status(201).json(row);
    } else if (targetDb === 'firebase') {
      if (!id) {
        const [maxRow] = await postgresAdapter.query('SELECT MAX(id_evento) as max FROM evento');
        id = (maxRow?.max || 0) + 1;
      }
      const data = {
        id_evento: Number(id),
        nombre,
        descripcion,
        fecha_inicio: fecha_inicio ? new Date(fecha_inicio) : null,
        fecha_fin: fecha_fin ? new Date(fecha_fin) : null,
        estado,
        capacidad: Number(capacidad),
        precio_base: Number(precio_base),
        moneda,
        categoria,
        imagen_url,
        tickets: [],
        agenda: [],
        promociones: [],
      };
      await db.collection('eventos').doc(String(id)).set(data);
      res.status(201).json(data);
    } else {
      res.status(400).json({ error: 'Database inválida' });
    }
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Update Event
app.put('/api/events/:db/:id', async (req, res) => {
  const { db: targetDb, id } = req.params;
  const { nombre, descripcion, fecha_inicio, fecha_fin, estado, capacidad, precio_base, moneda, categoria, imagen_url } = req.body;

  try {
    if (targetDb === 'supabase') {
      const [row] = await postgresAdapter.query(
        `UPDATE evento SET nombre=$1, descripcion=$2, fecha_inicio=$3, fecha_fin=$4, estado=$5, capacidad=$6, precio_base=$7, moneda=$8, categoria=$9, imagen_url=$10
         WHERE id_evento=$11 RETURNING *`,
        [nombre, descripcion, fecha_inicio, fecha_fin, estado, capacidad, precio_base, moneda, categoria, imagen_url, id]
      );
      if (!row) return res.status(404).json({ error: 'Registro no encontrado' });
      res.json(row);
    } else if (targetDb === 'firebase') {
      const docRef = db.collection('eventos').doc(String(id));
      const doc = await docRef.get();
      if (!doc.exists) return res.status(404).json({ error: 'Documento no encontrado' });

      await docRef.update({
        nombre,
        descripcion,
        fecha_inicio: fecha_inicio ? new Date(fecha_inicio) : null,
        fecha_fin: fecha_fin ? new Date(fecha_fin) : null,
        estado,
        capacidad: Number(capacidad),
        precio_base: Number(precio_base),
        moneda,
        categoria,
        imagen_url,
      });
      res.json({ id_evento: Number(id), nombre, descripcion, fecha_inicio, fecha_fin, estado, capacidad, precio_base, moneda, categoria, imagen_url });
    } else {
      res.status(400).json({ error: 'Database inválida' });
    }
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Delete Event
app.delete('/api/events/:db/:id', async (req, res) => {
  const { db: targetDb, id } = req.params;
  try {
    if (targetDb === 'supabase') {
      await postgresAdapter.query('DELETE FROM evento WHERE id_evento = $1', [id]);
      res.json({ success: true });
    } else if (targetDb === 'firebase') {
      await db.collection('eventos').doc(String(id)).delete();
      res.json({ success: true });
    } else {
      res.status(400).json({ error: 'Database inválida' });
    }
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Migrate single Event
app.post('/api/events/migrate/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const [event] = await postgresAdapter.query('SELECT * FROM evento WHERE id_evento = $1', [id]);
    if (!event) return res.status(404).json({ error: 'Evento no encontrado en Supabase' });

    // Fetch relations
    const tickets = await postgresAdapter.query('SELECT * FROM ticket WHERE id_evento = $1', [id]);
    const agenda = await postgresAdapter.query('SELECT * FROM agenda WHERE id_evento = $1', [id]);
    const promotions = await postgresAdapter.query('SELECT * FROM promocion WHERE id_evento_especifico = $1 AND aplica_a_todos = false', [id]);
    const comments = await postgresAdapter.query(
      'SELECT c.*, a.nombre as nombre_asistente FROM comentario c JOIN asistente a ON c.id_asistente = a.id_asistente WHERE c.id_evento = $1',
      [id]
    );

    const speakers = await postgresAdapter.query('SELECT * FROM conferencista');
    const speakersMap = new Map<number, any>(speakers.map((s) => [s.id_conferencista, s]));

    const docData = EventTransformer.toFirestoreDoc(
      event,
      tickets,
      agenda,
      speakersMap,
      promotions
    );

    const docRef = db.collection('eventos').doc(String(id));
    const batch = db.batch();
    batch.set(docRef, docData);

    for (const comment of comments) {
      const commentRef = docRef.collection('comentarios').doc(String(comment.id_comentario));
      batch.set(commentRef, {
        id_comentario: comment.id_comentario,
        id_asistente: comment.id_asistente,
        nombre_asistente: comment.nombre_asistente || `Asistente ${comment.id_asistente}`,
        calificacion: comment.calificacion,
        comentario: comment.comentario,
        fecha: comment.fecha ? new Date(comment.fecha) : null,
        me_gusta: comment.me_gusta || 0,
      });
    }

    await batch.commit();
    res.json({ success: true, message: `Evento ${id} y subcolecciones migradas exitosamente.` });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// API: Assistants (Asistentes)
app.get('/api/assistants', async (req, res) => {
  try {
    let pgRows: any[] = [];
    const fbMap = new Map();
    let supabaseError: string | null = null;
    let firebaseError: string | null = null;

    try {
      pgRows = await postgresAdapter.query('SELECT * FROM asistente ORDER BY id_asistente ASC');
    } catch (error: any) {
      supabaseError = error.message;
      logger.error('Error fetching PG assistants:', error);
    }

    try {
      const fbSnapshot = await db.collection('asistentes').get();
      fbSnapshot.forEach((doc) => {
        fbMap.set(Number(doc.id), doc.data());
      });
    } catch (error: any) {
      firebaseError = error.message;
      logger.error('Error fetching FB assistants:', error);
    }

    if (supabaseError && firebaseError) {
      return res.status(500).json({ error: `Ambas bases de datos fallaron. Supabase: ${supabaseError}. Firebase: ${firebaseError}` });
    }

    const list: any[] = [];

    pgRows.forEach((row) => {
      const fbData = fbMap.get(row.id_asistente);
      list.push({
        id: row.id_asistente,
        nombre: row.nombre,
        email: row.email,
        telefono: row.telefono,
        empresa: row.empresa,
        cargo: row.cargo,
        intereses: row.intereses,
        preferencias_alimenticias: row.preferencias_alimenticias,
        fecha_registro: row.fecha_registro,
        newsletter: row.newsletter,
        inSupabase: true,
        inFirebase: !!fbData,
        syncStatus: firebaseError ? 'Firebase no disponible' : (!!fbData ? 'Sincronizado' : 'Solo en Supabase'),
        supabaseData: row,
        firebaseData: fbData || null,
      });
      fbMap.delete(row.id_asistente);
    });

    fbMap.forEach((val, key) => {
      list.push({
        id: key,
        nombre: val.nombre,
        email: val.email,
        telefono: val.telefono,
        empresa: val.empresa,
        cargo: val.cargo,
        intereses: val.intereses,
        preferencias_alimenticias: val.preferencias_alimenticias,
        fecha_registro: val.fecha_registro,
        newsletter: val.newsletter,
        inSupabase: false,
        inFirebase: true,
        syncStatus: 'Solo en Firebase',
        supabaseData: null,
        firebaseData: val,
      });
    });

    list.sort((a, b) => a.id - b.id);
    res.json(list);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Add Assistant
app.post('/api/assistants/:db', async (req, res) => {
  const targetDb = req.params.db;
  const { nombre, email, telefono, empresa, cargo, intereses, preferencias_alimenticias, newsletter, fecha_registro } = req.body;
  let { id } = req.body;

  try {
    if (targetDb === 'supabase') {
      let row;
      if (id) {
        [row] = await postgresAdapter.query(
          `INSERT INTO asistente (id_asistente, nombre, email, telefono, empresa, cargo, intereses, preferencias_alimenticias, newsletter, fecha_registro)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
          [id, nombre, email, telefono, empresa, cargo, intereses, preferencias_alimenticias, !!newsletter, fecha_registro || new Date()]
        );
      } else {
        [row] = await postgresAdapter.query(
          `INSERT INTO asistente (nombre, email, telefono, empresa, cargo, intereses, preferencias_alimenticias, newsletter, fecha_registro)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
          [nombre, email, telefono, empresa, cargo, intereses, preferencias_alimenticias, !!newsletter, fecha_registro || new Date()]
        );
      }
      res.status(201).json(row);
    } else if (targetDb === 'firebase') {
      if (!id) {
        const [maxRow] = await postgresAdapter.query('SELECT MAX(id_asistente) as max FROM asistente');
        id = (maxRow?.max || 0) + 1;
      }
      const data = {
        id_asistente: Number(id),
        nombre,
        email,
        telefono,
        empresa,
        cargo,
        intereses,
        preferencias_alimenticias,
        newsletter: !!newsletter,
        fecha_registro: fecha_registro ? new Date(fecha_registro) : new Date(),
      };
      await db.collection('asistentes').doc(String(id)).set(data);
      res.status(201).json(data);
    } else {
      res.status(400).json({ error: 'Database inválida' });
    }
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Update Assistant
app.put('/api/assistants/:db/:id', async (req, res) => {
  const { db: targetDb, id } = req.params;
  const { nombre, email, telefono, empresa, cargo, intereses, preferencias_alimenticias, newsletter } = req.body;

  try {
    if (targetDb === 'supabase') {
      const [row] = await postgresAdapter.query(
        `UPDATE asistente SET nombre=$1, email=$2, telefono=$3, empresa=$4, cargo=$5, intereses=$6, preferencias_alimenticias=$7, newsletter=$8
         WHERE id_asistente=$9 RETURNING *`,
        [nombre, email, telefono, empresa, cargo, intereses, preferencias_alimenticias, !!newsletter, id]
      );
      if (!row) return res.status(404).json({ error: 'Registro no encontrado' });
      res.json(row);
    } else if (targetDb === 'firebase') {
      const docRef = db.collection('asistentes').doc(String(id));
      const doc = await docRef.get();
      if (!doc.exists) return res.status(404).json({ error: 'Documento no encontrado' });

      await docRef.update({
        nombre,
        email,
        telefono,
        empresa,
        cargo,
        intereses,
        preferencias_alimenticias,
        newsletter: !!newsletter,
      });
      res.json({ id_asistente: Number(id), nombre, email, telefono, empresa, cargo, intereses, preferencias_alimenticias, newsletter });
    } else {
      res.status(400).json({ error: 'Database inválida' });
    }
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Delete Assistant
app.delete('/api/assistants/:db/:id', async (req, res) => {
  const { db: targetDb, id } = req.params;
  try {
    if (targetDb === 'supabase') {
      await postgresAdapter.query('DELETE FROM asistente WHERE id_asistente = $1', [id]);
      res.json({ success: true });
    } else if (targetDb === 'firebase') {
      await db.collection('asistentes').doc(String(id)).delete();
      res.json({ success: true });
    } else {
      res.status(400).json({ error: 'Database inválida' });
    }
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Migrate single Assistant
app.post('/api/assistants/migrate/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const [assistant] = await postgresAdapter.query('SELECT * FROM asistente WHERE id_asistente = $1', [id]);
    if (!assistant) return res.status(404).json({ error: 'Asistente no encontrado en Supabase' });

    // Fetch relations
    const registrations = await postgresAdapter.query('SELECT * FROM registro_evento WHERE id_asistente = $1', [id]);
    const sales = await postgresAdapter.query('SELECT * FROM venta WHERE id_asistente = $1', [id]);

    const eventsRows = await postgresAdapter.query('SELECT id_evento, nombre FROM evento');
    const eventsMap = new Map<number, string>(eventsRows.map((r) => [r.id_evento, r.nombre]));

    const ticketsRows = await postgresAdapter.query('SELECT id_ticket, tipo, id_evento FROM ticket');
    const ticketsMap = new Map<number, { tipo: string; id_evento: number }>(
      ticketsRows.map((r) => [r.id_ticket, { tipo: r.tipo, id_evento: r.id_evento }])
    );

    const { primaryDoc, registrations: regDocs, purchases: saleDocs } =
      AssistantTransformer.toFirestoreStructure(
        assistant,
        registrations,
        sales,
        eventsMap,
        ticketsMap
      );

    const docRef = db.collection('asistentes').doc(String(id));
    const batch = db.batch();
    batch.set(docRef, primaryDoc);

    for (const reg of regDocs) {
      const regRef = docRef.collection('registros').doc(reg.id_registro);
      batch.set(regRef, reg.data);
    }

    for (const sale of saleDocs) {
      const saleRef = docRef.collection('compras').doc(sale.id_venta);
      batch.set(saleRef, sale.data);
    }

    await batch.commit();
    res.json({ success: true, message: `Asistente ${id} y subcolecciones de compras/registros migradas exitosamente.` });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Run full migration in background
app.post('/api/migration/run-full', (req, res) => {
  if (migrationRunning) {
    return res.status(400).json({ error: 'La migración ya se está ejecutando.' });
  }

  migrationRunning = true;
  migrationStatus = 'running';
  migrationStartTime = Date.now();
  migrationElapsedTime = 0;
  migrationError = null;

  // Execute in the background
  (async () => {
    try {
      logger.info('[Dashboard] Ejecutando migración completa desde el panel...');
      
      const authService = new AuthMigrationService();
      await authService.run();

      const dbService = new DBMigrationService();
      await dbService.run();

      await storageMigrationService.run(['public-assets', 'user-uploads']);

      migrationStatus = 'success';
      logger.info('[Dashboard] Migración completa terminada con éxito.');
    } catch (err: any) {
      migrationStatus = 'failed';
      migrationError = err.message || String(err);
      logger.error('[Dashboard] Error en migración completa:', err);
    } finally {
      migrationRunning = false;
      migrationElapsedTime = migrationStartTime ? Math.round((Date.now() - migrationStartTime) / 1000) : 0;
    }
  })();

  res.json({ success: true, message: 'Migración completa iniciada en segundo plano.' });
});

// Reset checkpoint
app.post('/api/migration/reset-checkpoint', (req, res) => {
  try {
    checkpointRepository.reset();
    res.json({ success: true, message: 'Checkpoint reseteado con éxito.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Start Server
app.listen(PORT, () => {
  logger.info(`======================================================================`);
  logger.info(`🚀 SERVER DASHBOARD MIGRACIÓN CORRIENDO EN: http://localhost:${PORT}`);
  logger.info(`======================================================================`);
});
