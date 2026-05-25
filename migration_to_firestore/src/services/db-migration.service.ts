import * as admin from 'firebase-admin';
import { firebaseAdapter } from '../adapters/firebase.adapter';
import { postgresAdapter } from '../adapters/postgres.adapter';
import { EventTransformer } from '../transformers/event.transformer';
import { AssistantTransformer } from '../transformers/assistant.transformer';
import { checkpointRepository } from '../repositories/checkpoint.repository';
import { logger, MigrationMonitor } from '../observability/logger';
import { env } from '../config/env';

export class DBMigrationService {
  private db = firebaseAdapter.getFirestore();
  private batchLimit = 500; // Firestore batch limit

  public async run(): Promise<void> {
    logger.info('🚀 Iniciando Migración de Base de Datos (PostgreSQL -> Firestore)...');

    // 1. Migrate Speakers (Conferencistas)
    await this.migrateSpeakers();

    // 2. Cache reference tables (events & tickets) for denormalization
    const eventsMap = await this.cacheEventsMap();
    const ticketsMap = await this.cacheTicketsMap();

    // 3. Migrate Events (with Nested Tickets, Agenda, Promotions & Comments Subcollection)
    await this.migrateEvents();

    // 4. Migrate Assistants (with Registrations & Sales Subcollections)
    await this.migrateAssistants(eventsMap, ticketsMap);

    // 5. Migrate Global Promotions
    await this.migrateGlobalPromotions();

    logger.info('🎉 Migración de Base de Datos completada con éxito.');
  }

  /**
   * Commits a Firestore write batch with exponential backoff retry mechanism.
   */
  private async commitWithRetry(batch: admin.firestore.WriteBatch, retries = 3, delay = 1000): Promise<void> {
    try {
      await batch.commit();
    } catch (error: any) {
      if (retries > 0) {
        logger.warn(`[RETRY] El lote de Firestore falló. Reintentando en ${delay}ms... Motivo: ${error.message}`);
        await new Promise((res) => setTimeout(res, delay));
        return this.commitWithRetry(batch, retries - 1, delay * 2);
      }
      logger.error('❌ Reintentos de lote agotados.', error);
      throw error;
    }
  }

  /**
   * Migrates Speakers (Conferencistas)
   */
  private async migrateSpeakers(): Promise<void> {
    const jobName = 'db_speakers';
    const monitor = new MigrationMonitor('Speakers Migration');
    const checkpoint = checkpointRepository.getCheckpoint();

    if (checkpoint.completedJobs.includes(jobName)) {
      logger.info('✓ Conferencistas ya migrados. Omitiendo.');
      return;
    }

    let lastId = checkpoint.currentJob === jobName ? (checkpoint.lastProcessedId as number) : null;
    let hasMore = true;

    try {
      while (hasMore) {
        let sql = 'SELECT * FROM conferencista';
        const params: any[] = [];
        if (lastId) {
          sql += ' WHERE id_conferencista > $1';
          params.push(lastId);
          params.push(env.BATCH_SIZE);
          sql += ' ORDER BY id_conferencista ASC LIMIT $2';
        } else {
          params.push(env.BATCH_SIZE);
          sql += ' ORDER BY id_conferencista ASC LIMIT $1';
        }

        const rows = await postgresAdapter.query(sql, params);
        if (rows.length === 0) {
          hasMore = false;
          break;
        }

        let batch = this.db.batch();
        let count = 0;

        for (const row of rows) {
          const docRef = this.db.collection('conferencistas').doc(String(row.id_conferencista));
          batch.set(docRef, {
            id_conferencista: row.id_conferencista,
            nombre: row.nombre,
            email: row.email,
            especialidad: row.especialidad,
            biografia: row.biografia,
            empresa: row.empresa,
            redes_sociales: row.redes_sociales,
          });
          count++;
        }

        await this.commitWithRetry(batch);
        monitor.incrementProcessed(count);

        lastId = rows[rows.length - 1].id_conferencista;
        checkpointRepository.saveCheckpoint({ currentJob: jobName, lastProcessedId: lastId });
        monitor.logProgress();

        if (rows.length < env.BATCH_SIZE) {
          hasMore = false;
        }
      }

      checkpointRepository.markJobComplete(jobName);
      monitor.logSuccess();
    } catch (error: any) {
      monitor.logFailure(error);
      throw error;
    }
  }

  /**
   * Migrates Events (with Nested Tickets, Agenda, Promotions & Comments Subcollection)
   */
  private async migrateEvents(): Promise<void> {
    const jobName = 'db_events';
    const monitor = new MigrationMonitor('Events Migration');
    const checkpoint = checkpointRepository.getCheckpoint();

    if (checkpoint.completedJobs.includes(jobName)) {
      logger.info('✓ Eventos (desnormalizados) ya migrados. Omitiendo.');
      return;
    }

    let lastId = checkpoint.currentJob === jobName ? (checkpoint.lastProcessedId as number) : null;
    let hasMore = true;

    try {
      // Load all speakers for in-memory mapping in agenda
      const speakers = await postgresAdapter.query('SELECT * FROM conferencista');
      const speakersMap = new Map<number, any>(speakers.map((s) => [s.id_conferencista, s]));

      while (hasMore) {
        let sql = 'SELECT * FROM evento';
        const params: any[] = [];
        if (lastId) {
          sql += ' WHERE id_evento > $1';
          params.push(lastId);
          params.push(Math.min(env.BATCH_SIZE, 100)); // smaller batch for complex joins
          sql += ' ORDER BY id_evento ASC LIMIT $2';
        } else {
          params.push(Math.min(env.BATCH_SIZE, 100));
          sql += ' ORDER BY id_evento ASC LIMIT $1';
        }

        const events = await postgresAdapter.query(sql, params);
        if (events.length === 0) {
          hasMore = false;
          break;
        }

        const eventIds = events.map((e) => e.id_evento);

        // Batch load all relations
        const tickets = await postgresAdapter.query(
          'SELECT * FROM ticket WHERE id_evento = ANY($1)',
          [eventIds]
        );
        const agenda = await postgresAdapter.query(
          'SELECT * FROM agenda WHERE id_evento = ANY($1)',
          [eventIds]
        );
        const promotions = await postgresAdapter.query(
          'SELECT * FROM promocion WHERE id_evento_especifico = ANY($1) AND aplica_a_todos = false',
          [eventIds]
        );
        const comments = await postgresAdapter.query(
          'SELECT c.*, a.nombre as nombre_asistente FROM comentario c JOIN asistente a ON c.id_asistente = a.id_asistente WHERE c.id_evento = ANY($1)',
          [eventIds]
        );

        // Group relations by event id
        const ticketsMap = this.groupBy(tickets, 'id_evento');
        const agendaMap = this.groupBy(agenda, 'id_evento');
        const promotionsMap = this.groupBy(promotions, 'id_evento_especifico');
        const commentsMap = this.groupBy(comments, 'id_evento');

        let batch = this.db.batch();
        let operationCount = 0;

        for (const event of events) {
          const evId = event.id_evento;
          const evTickets = ticketsMap.get(evId) || [];
          const evAgenda = agendaMap.get(evId) || [];
          const evPromotions = promotionsMap.get(evId) || [];
          const evComments = commentsMap.get(evId) || [];

          // Transform event
          const docData = EventTransformer.toFirestoreDoc(
            event,
            evTickets,
            evAgenda,
            speakersMap,
            evPromotions
          );

          // Write main Event document
          const docRef = this.db.collection('eventos').doc(String(evId));
          batch.set(docRef, docData);
          operationCount++;

          // Write Event Comments in subcollection (max 500 batch limit check)
          for (const comment of evComments) {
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
            operationCount++;

            if (operationCount >= this.batchLimit) {
              await this.commitWithRetry(batch);
              batch = this.db.batch();
              operationCount = 0;
            }
          }

          if (operationCount >= this.batchLimit) {
            await this.commitWithRetry(batch);
            batch = this.db.batch();
            operationCount = 0;
          }
        }

        if (operationCount > 0) {
          await this.commitWithRetry(batch);
        }

        monitor.incrementProcessed(events.length);
        lastId = events[events.length - 1].id_evento;
        checkpointRepository.saveCheckpoint({ currentJob: jobName, lastProcessedId: lastId });
        monitor.logProgress();

        if (events.length < Math.min(env.BATCH_SIZE, 100)) {
          hasMore = false;
        }
      }

      checkpointRepository.markJobComplete(jobName);
      monitor.logSuccess();
    } catch (error: any) {
      monitor.logFailure(error);
      throw error;
    }
  }

  /**
   * Migrates Assistants (with Registrations & Sales Subcollections)
   */
  private async migrateAssistants(
    eventsMap: Map<number, string>,
    ticketsMap: Map<number, { tipo: string; id_evento: number }>
  ): Promise<void> {
    const jobName = 'db_assistants';
    const monitor = new MigrationMonitor('Assistants Migration');
    const checkpoint = checkpointRepository.getCheckpoint();

    if (checkpoint.completedJobs.includes(jobName)) {
      logger.info('✓ Asistentes (desnormalizados) ya migrados. Omitiendo.');
      return;
    }

    let lastId = checkpoint.currentJob === jobName ? (checkpoint.lastProcessedId as number) : null;
    let hasMore = true;

    try {
      while (hasMore) {
        let sql = 'SELECT * FROM asistente';
        const params: any[] = [];
        if (lastId) {
          sql += ' WHERE id_asistente > $1';
          params.push(lastId);
          params.push(Math.min(env.BATCH_SIZE, 200)); // moderate batch size for subcollection writes
          sql += ' ORDER BY id_asistente ASC LIMIT $2';
        } else {
          params.push(Math.min(env.BATCH_SIZE, 200));
          sql += ' ORDER BY id_asistente ASC LIMIT $1';
        }

        const assistants = await postgresAdapter.query(sql, params);
        if (assistants.length === 0) {
          hasMore = false;
          break;
        }

        const assistantIds = assistants.map((a) => a.id_asistente);

        // Fetch subcollection records for current batch
        const registrations = await postgresAdapter.query(
          'SELECT * FROM registro_evento WHERE id_asistente = ANY($1)',
          [assistantIds]
        );
        const sales = await postgresAdapter.query(
          'SELECT * FROM venta WHERE id_asistente = ANY($1)',
          [assistantIds]
        );

        const registrationsMap = this.groupBy(registrations, 'id_asistente');
        const salesMap = this.groupBy(sales, 'id_asistente');

        let batch = this.db.batch();
        let operationCount = 0;

        for (const assistant of assistants) {
          const assId = assistant.id_asistente;
          const assRegs = registrationsMap.get(assId) || [];
          const assSales = salesMap.get(assId) || [];

          // Transform assistant structure
          const { primaryDoc, registrations: regDocs, purchases: saleDocs } =
            AssistantTransformer.toFirestoreStructure(
              assistant,
              assRegs,
              assSales,
              eventsMap,
              ticketsMap
            );

          // 1. Primary Assistant Doc
          const docRef = this.db.collection('asistentes').doc(String(assId));
          batch.set(docRef, primaryDoc);
          operationCount++;

          // 2. Subcollection: registros
          for (const reg of regDocs) {
            const regRef = docRef.collection('registros').doc(reg.id_registro);
            batch.set(regRef, reg.data);
            operationCount++;

            if (operationCount >= this.batchLimit) {
              await this.commitWithRetry(batch);
              batch = this.db.batch();
              operationCount = 0;
            }
          }

          // 3. Subcollection: compras
          for (const sale of saleDocs) {
            const saleRef = docRef.collection('compras').doc(sale.id_venta);
            batch.set(saleRef, sale.data);
            operationCount++;

            if (operationCount >= this.batchLimit) {
              await this.commitWithRetry(batch);
              batch = this.db.batch();
              operationCount = 0;
            }
          }

          if (operationCount >= this.batchLimit) {
            await this.commitWithRetry(batch);
            batch = this.db.batch();
            operationCount = 0;
          }
        }

        if (operationCount > 0) {
          await this.commitWithRetry(batch);
        }

        monitor.incrementProcessed(assistants.length);
        lastId = assistants[assistants.length - 1].id_asistente;
        checkpointRepository.saveCheckpoint({ currentJob: jobName, lastProcessedId: lastId });
        monitor.logProgress();

        if (assistants.length < Math.min(env.BATCH_SIZE, 200)) {
          hasMore = false;
        }
      }

      checkpointRepository.markJobComplete(jobName);
      monitor.logSuccess();
    } catch (error: any) {
      monitor.logFailure(error);
      throw error;
    }
  }

  /**
   * Migrates Global Promotions
   */
  private async migrateGlobalPromotions(): Promise<void> {
    const jobName = 'db_global_promotions';
    const monitor = new MigrationMonitor('Global Promotions Migration');
    const checkpoint = checkpointRepository.getCheckpoint();

    if (checkpoint.completedJobs.includes(jobName)) {
      logger.info('✓ Promociones globales ya migradas. Omitiendo.');
      return;
    }

    try {
      const promos = await postgresAdapter.query('SELECT * FROM promocion WHERE aplica_a_todos = true');
      if (promos.length > 0) {
        let batch = this.db.batch();
        let count = 0;

        for (const p of promos) {
          const docRef = this.db.collection('promociones_globales').doc(String(p.id_promocion));
          batch.set(docRef, {
            id_promocion: p.id_promocion,
            codigo: p.codigo,
            descripcion: p.descripcion,
            tipo_descuento: p.tipo_descuento,
            valor_descuento: Number(p.valor_descuento),
            fecha_inicio: p.fecha_inicio ? new Date(p.fecha_inicio) : null,
            fecha_fin: p.fecha_fin ? new Date(p.fecha_fin) : null,
            aplica_a_todos: true,
          });
          count++;
        }

        await this.commitWithRetry(batch);
        monitor.incrementProcessed(count);
      }

      checkpointRepository.markJobComplete(jobName);
      monitor.logSuccess();
    } catch (error: any) {
      monitor.logFailure(error);
      throw error;
    }
  }

  // --- Utility Caching Methods ---

  private async cacheEventsMap(): Promise<Map<number, string>> {
    logger.debug('Cargando mapa de eventos en memoria...');
    const rows = await postgresAdapter.query('SELECT id_evento, nombre FROM evento');
    return new Map<number, string>(rows.map((r) => [r.id_evento, r.nombre]));
  }

  private async cacheTicketsMap(): Promise<Map<number, { tipo: string; id_evento: number }>> {
    logger.debug('Cargando mapa de tickets en memoria...');
    const rows = await postgresAdapter.query('SELECT id_ticket, tipo, id_evento FROM ticket');
    return new Map<number, { tipo: string; id_evento: number }>(
      rows.map((r) => [r.id_ticket, { tipo: r.tipo, id_evento: r.id_evento }])
    );
  }

  private groupBy<T>(array: T[], key: keyof T): Map<any, T[]> {
    const map = new Map<any, T[]>();
    for (const item of array) {
      const groupKey = item[key];
      const list = map.get(groupKey) || [];
      list.push(item);
      map.set(groupKey, list);
    }
    return map;
  }
}
