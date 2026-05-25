import { logger } from '../observability/logger';

// Helper to convert date strings to JS Date objects
function toDate(val: any): Date | null {
  if (!val) return null;
  const parsed = Date.parse(val);
  return isNaN(parsed) ? null : new Date(val);
}

export class EventTransformer {
  /**
   * Transforms a relational Event row, merging nested collections, into a Firestore-ready document.
   */
  public static toFirestoreDoc(
    event: any,
    tickets: any[],
    agenda: any[],
    speakersMap: Map<number, any>,
    promotions: any[]
  ): any {
    // 1. Process Event basic fields and convert timestamps
    const doc: any = {
      ...event,
      fecha_inicio: toDate(event.fecha_inicio) || event.fecha_inicio,
      fecha_fin: toDate(event.fecha_fin) || event.fecha_fin,
      creado_en: toDate(event.creado_en) || event.creado_en,
    };

    // 2. Process and nest tickets
    doc.tickets = tickets.map((t) => ({
      id_ticket: t.id_ticket,
      tipo: t.tipo,
      precio: Number(t.precio),
      cantidad_total: Number(t.cantidad_total),
      cantidad_vendida: Number(t.cantidad_vendida),
      beneficios: t.beneficios,
    }));

    // 3. Process and nest agenda items with joined speaker details
    doc.agenda = agenda.map((a) => {
      const speakerId = a.id_conferencista;
      const speakerInfo = speakersMap.get(speakerId) || {};
      
      return {
        id_agenda: a.id_agenda,
        titulo_charla: a.titulo_charla,
        horario_inicio: toDate(a.horario_inicio) || a.horario_inicio,
        horario_fin: toDate(a.horario_fin) || a.horario_fin,
        sala: a.sala,
        conferencista: {
          id_conferencista: speakerId,
          nombre: speakerInfo.nombre || `Conferencista ${speakerId}`,
          empresa: speakerInfo.empresa || '',
          especialidad: speakerInfo.especialidad || '',
          redes_sociales: speakerInfo.redes_sociales || '',
        },
      };
    });

    // 4. Process and nest specific promotions
    doc.promociones = promotions.map((p) => ({
      id_promocion: p.id_promocion,
      codigo: p.codigo,
      descripcion: p.descripcion,
      tipo_descuento: p.tipo_descuento,
      valor_descuento: Number(p.valor_descuento),
      fecha_inicio: toDate(p.fecha_inicio) || p.fecha_inicio,
      fecha_fin: toDate(p.fecha_fin) || p.fecha_fin,
      aplica_a_todos: p.aplica_a_todos,
    }));

    return doc;
  }
}
