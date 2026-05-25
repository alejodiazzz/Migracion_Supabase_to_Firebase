import { EventTransformer } from '../src/transformers/event.transformer';

describe('EventTransformer Tests', () => {
  it('should transform event and correctly nest related collections', () => {
    const rawEvent = {
      id_evento: 9,
      nombre: 'Evento Especial',
      descripcion: 'Prueba de desnormalizacion',
      fecha_inicio: '2026-07-28T04:29:50.139',
      fecha_fin: '2026-07-30T04:29:50.139',
      lugar: 'Centro de Convenciones',
      capacidad_max: 100,
      estado: 'publicado',
      categoria: 'Tecnologia',
      creado_en: '2026-05-21T04:29:50.139',
    };

    const rawTickets = [
      { id_ticket: 101, id_evento: 9, tipo: 'Premium', precio: '322510.63', cantidad_total: 400, cantidad_vendida: 10, beneficios: 'Todo' },
    ];

    const rawAgenda = [
      { id_agenda: 50, id_evento: 9, id_conferencista: 3, titulo_charla: 'Charla IA', horario_inicio: '2026-07-28T05:00:00', horario_fin: '2026-07-28T07:00:00', sala: 'Sala A' },
    ];

    const speakersMap = new Map<number, any>([
      [3, { id_conferencista: 3, nombre: 'Dr. John', empresa: 'AI Corp', especialidad: 'IA', redes_sociales: '@drjohn' }],
    ]);

    const rawPromotions = [
      { id_promocion: 4, codigo: 'DESC10', descripcion: 'Descuento 10%', tipo_descuento: 'porcentaje', valor_descuento: '10.00', fecha_inicio: '2026-05-21T00:00:00', fecha_fin: '2026-06-20T00:00:00', aplica_a_todos: false, id_evento_especifico: 9 },
    ];

    const result = EventTransformer.toFirestoreDoc(
      rawEvent,
      rawTickets,
      rawAgenda,
      speakersMap,
      rawPromotions
    );

    // Verify main fields
    expect(result.id_evento).toBe(9);
    expect(result.nombre).toBe('Evento Especial');
    expect(result.fecha_inicio).toBeInstanceOf(Date);
    expect(result.fecha_fin).toBeInstanceOf(Date);

    // Verify nested tickets
    expect(result.tickets).toHaveLength(1);
    expect(result.tickets[0].tipo).toBe('Premium');
    expect(result.tickets[0].precio).toBe(322510.63);

    // Verify nested agenda + speaker join
    expect(result.agenda).toHaveLength(1);
    expect(result.agenda[0].titulo_charla).toBe('Charla IA');
    expect(result.agenda[0].conferencista.nombre).toBe('Dr. John');
    expect(result.agenda[0].conferencista.empresa).toBe('AI Corp');

    // Verify nested promotions
    expect(result.promociones).toHaveLength(1);
    expect(result.promociones[0].codigo).toBe('DESC10');
    expect(result.promociones[0].valor_descuento).toBe(10);
  });
});
