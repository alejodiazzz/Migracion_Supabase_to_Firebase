import { AssistantTransformer } from '../src/transformers/assistant.transformer';

describe('AssistantTransformer Tests', () => {
  it('should transform assistant profile and separate subcollections with denormalization', () => {
    const rawAssistant = {
      id_asistente: 1,
      email: 'usuario1@correo.com',
      nombre: 'Asistente 1',
      telefono: '3007259292',
      empresa: 'Empresa 7',
      cargo: 'Cargo 8',
      intereses: 'Tecnologia',
      preferencias_alimenticias: 'Vegano',
      fecha_registro: '2025-12-10',
      newsletter: true,
    };

    const rawRegistrations = [
      { id_registro: 1736, id_asistente: 1, id_evento: 108, check_in: false, fecha_check_in: '2026-05-21T04:34:36' },
    ];

    const rawSales = [
      { id_venta: 2, id_asistente: 1, id_ticket: 848, cantidad: 1, precio_unitario: '50000.36', codigo_promocion: 'DESC10', fecha_compra: '2026-05-21T04:35:58', estado_pago: 'pendiente' },
    ];

    const eventsMap = new Map<number, string>([[108, 'Conferencia Tech']]);
    const ticketsMap = new Map<number, { tipo: string; id_evento: number }>([[848, { tipo: 'VIP', id_evento: 108 }]]);

    const result = AssistantTransformer.toFirestoreStructure(
      rawAssistant,
      rawRegistrations,
      rawSales,
      eventsMap,
      ticketsMap
    );

    // Primary profile check
    expect(result.primaryDoc.id_asistente).toBe(1);
    expect(result.primaryDoc.nombre).toBe('Asistente 1');
    expect(result.primaryDoc.fecha_registro).toBeInstanceOf(Date);

    // Registrations subcollection check
    expect(result.registrations).toHaveLength(1);
    expect(result.registrations[0].id_registro).toBe('1736');
    expect(result.registrations[0].data.nombre_evento).toBe('Conferencia Tech');
    expect(result.registrations[0].data.check_in).toBe(false);

    // Sales subcollection check
    expect(result.purchases).toHaveLength(1);
    expect(result.purchases[0].id_venta).toBe('2');
    expect(result.purchases[0].data.tipo_ticket).toBe('VIP');
    expect(result.purchases[0].data.nombre_evento).toBe('Conferencia Tech');
    expect(result.purchases[0].data.precio_unitario).toBe(50000.36);
  });
});
