import { logger } from '../observability/logger';

function toDate(val: any): Date | null {
  if (!val) return null;
  const parsed = Date.parse(val);
  return isNaN(parsed) ? null : new Date(val);
}

export interface AssistantFirestoreData {
  primaryDoc: any;
  registrations: Array<{ id_registro: string; data: any }>;
  purchases: Array<{ id_venta: string; data: any }>;
}

export class AssistantTransformer {
  /**
   * Transforms an Assistant and denormalizes its registrations and sales.
   */
  public static toFirestoreStructure(
    assistant: any,
    registrations: any[],
    sales: any[],
    eventsMap: Map<number, string>, // id_evento -> nombre
    ticketsMap: Map<number, { tipo: string; id_evento: number }> // id_ticket -> info
  ): AssistantFirestoreData {
    
    // 1. Primary Profile Document
    const primaryDoc = {
      id_asistente: assistant.id_asistente,
      email: assistant.email,
      nombre: assistant.nombre,
      telefono: assistant.telefono,
      empresa: assistant.empresa,
      cargo: assistant.cargo,
      intereses: assistant.intereses,
      preferencias_alimenticias: assistant.preferencias_alimenticias,
      fecha_registro: toDate(assistant.fecha_registro) || assistant.fecha_registro,
      newsletter: assistant.newsletter,
    };

    // 2. Denormalized registrations (Subcollection: asistentes/{id}/registros)
    const registrationsDocs = registrations.map((r) => {
      const eventName = eventsMap.get(r.id_evento) || `Evento ${r.id_evento}`;
      return {
        id_registro: String(r.id_registro),
        data: {
          id_registro: r.id_registro,
          id_evento: r.id_evento,
          nombre_evento: eventName,
          check_in: r.check_in,
          fecha_check_in: toDate(r.fecha_check_in) || r.fecha_check_in,
        },
      };
    });

    // 3. Denormalized purchases (Subcollection: asistentes/{id}/compras)
    const purchasesDocs = sales.map((s) => {
      const ticketInfo = ticketsMap.get(s.id_ticket) || { tipo: 'Ticket', id_evento: 0 };
      const eventName = eventsMap.get(ticketInfo.id_evento) || `Evento ${ticketInfo.id_evento}`;
      return {
        id_venta: String(s.id_venta),
        data: {
          id_venta: s.id_venta,
          id_ticket: s.id_ticket,
          tipo_ticket: ticketInfo.tipo,
          id_evento: ticketInfo.id_evento,
          nombre_evento: eventName,
          cantidad: Number(s.cantidad),
          precio_unitario: Number(s.precio_unitario),
          codigo_promocion: s.codigo_promocion,
          fecha_compra: toDate(s.fecha_compra) || s.fecha_compra,
          estado_pago: s.estado_pago,
        },
      };
    });

    return {
      primaryDoc,
      registrations: registrationsDocs,
      purchases: purchasesDocs,
    };
  }
}
