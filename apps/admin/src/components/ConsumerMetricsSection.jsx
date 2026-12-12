import React, { useState } from 'react';

const SEGMENT_BADGES = {
  'VIP Rapid': { bg: '#FFF1EB', color: '#C23D12', border: '#FBC8B5' },
  'Frecuente': { bg: '#FEF6E6', color: '#9C6512', border: '#F5DDA8' },
  'Ocasional': { bg: '#EEF2FF', color: '#3730A3', border: '#C7D2FE' },
  'Nuevo': { bg: '#DCFCE7', color: '#15803D', border: '#BBF7D0' }
};

export default function ConsumerMetricsSection({ metrics }) {
  const [segmentFilter, setSegmentFilter] = useState('Todos');

  const segments = metrics?.consumptionSegments || [];
  const topBurgers = metrics?.topBurgers || [];
  const consumers = metrics?.consumers || [];
  const maxSold = Math.max(1, ...topBurgers.map((b) => b.sold_count || 0));

  const filteredConsumers = consumers.filter(
    (c) => segmentFilter === 'Todos' || c.segment === segmentFilter
  );

  return (
    <section style={{ marginBottom: '26px' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '18px', marginBottom: '18px' }}>
        {/* Consumer Consumption Segments */}
        <div
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '18px',
            padding: '20px',
            boxShadow: 'var(--shadow-sm)'
          }}
        >
          <div style={{ marginBottom: '14px' }}>
            <span style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--primary)', textTransform: 'uppercase', letterSpacing: '0.07em' }}>
              Segmentación de Clientes
            </span>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 800 }}>
              Consumidores según Nivel de Consumo
            </h3>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {segments.map((seg) => (
              <div key={seg.key}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.84rem', marginBottom: '5px' }}>
                  <span style={{ fontWeight: 700 }}>{seg.label}</span>
                  <span style={{ color: 'var(--text-muted)', fontWeight: 700 }}>
                    {seg.count} clientes ({seg.sharePct}%) &bull; {seg.burgers} uds
                  </span>
                </div>
                <div style={{ height: '9px', background: 'var(--surface-alt)', borderRadius: '9999px', overflow: 'hidden' }}>
                  <div
                    style={{
                      width: `${Math.max(6, seg.sharePct)}%`,
                      height: '100%',
                      background: seg.color || 'var(--primary)',
                      borderRadius: '9999px'
                    }}
                  />
                </div>
                <div style={{ fontSize: '0.74rem', color: 'var(--text-soft)', marginTop: '3px' }}>
                  Facturación acumulada: <strong>${Number(seg.spent || 0).toFixed(2)}</strong>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Top Consumed Burgers */}
        <div
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: '18px',
            padding: '20px',
            boxShadow: 'var(--shadow-sm)'
          }}
        >
          <div style={{ marginBottom: '14px' }}>
            <span style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--gold)', textTransform: 'uppercase', letterSpacing: '0.07em' }}>
              Ranking de Preferencia
            </span>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 800 }}>
              Hamburguesas Más Consumidas
            </h3>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {topBurgers.map((b, idx) => {
              const pct = Math.round(((b.sold_count || 0) / maxSold) * 100);
              return (
                <div key={b.id || b.name}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.84rem', marginBottom: '4px' }}>
                    <span style={{ fontWeight: 700 }}>
                      <span style={{ color: 'var(--primary)', marginRight: '6px' }}>#{idx + 1}</span>
                      {b.name}
                    </span>
                    <span style={{ fontWeight: 800, color: 'var(--text)' }}>
                      {b.sold_count} uds <small style={{ color: 'var(--text-soft)', fontWeight: 600 }}>(${Number(b.revenue).toFixed(0)})</small>
                    </span>
                  </div>
                  <div style={{ height: '8px', background: 'var(--surface-alt)', borderRadius: '9999px', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${pct}%`,
                        height: '100%',
                        background: idx === 0 ? 'var(--primary)' : 'linear-gradient(90deg, #D94E1F 0%, #E3963E 100%)',
                        borderRadius: '9999px'
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Consumer Detail Table */}
      <div
        style={{
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: '18px',
          padding: '20px',
          boxShadow: 'var(--shadow-sm)'
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginBottom: '14px' }}>
          <div>
            <h3 style={{ fontSize: '1.05rem', fontWeight: 800 }}>
              Detalle de Consumidores / Clientes ({filteredConsumers.length})
            </h3>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              Se actualiza automáticamente cuando se simulan compras desde la PWA Mobile.
            </p>
          </div>

          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {['Todos', 'VIP Rapid', 'Frecuente', 'Ocasional', 'Nuevo'].map((seg) => {
              const active = segmentFilter === seg;
              return (
                <button
                  key={seg}
                  type="button"
                  onClick={() => setSegmentFilter(seg)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '9999px',
                    border: active ? '1px solid var(--text)' : '1px solid var(--border)',
                    background: active ? 'var(--text)' : 'var(--bg)',
                    color: active ? '#FFFFFF' : 'var(--text-muted)',
                    fontSize: '0.76rem',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  {seg}
                </button>
              );
            })}
          </div>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.86rem' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-soft)', fontSize: '0.74rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                <th style={{ padding: '10px 8px' }}>Consumidor</th>
                <th style={{ padding: '10px 8px' }}>Nivel Consumo</th>
                <th style={{ padding: '10px 8px' }}>Órdenes</th>
                <th style={{ padding: '10px 8px' }}>Burgers Consumidas</th>
                <th style={{ padding: '10px 8px' }}>Favorita</th>
                <th style={{ padding: '10px 8px' }}>Frecuencia</th>
                <th style={{ padding: '10px 8px', textAlign: 'right' }}>Total Consumido</th>
              </tr>
            </thead>
            <tbody>
              {filteredConsumers.map((c) => {
                const badge = SEGMENT_BADGES[c.segment] || SEGMENT_BADGES['Nuevo'];
                return (
                  <tr key={c.id} style={{ borderBottom: '1px solid var(--surface-alt)' }}>
                    <td style={{ padding: '12px 8px' }}>
                      <div style={{ fontWeight: 700 }}>{c.name}</div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--text-soft)' }}>{c.email}</div>
                    </td>
                    <td style={{ padding: '12px 8px' }}>
                      <span
                        style={{
                          fontSize: '0.72rem',
                          fontWeight: 800,
                          padding: '3px 9px',
                          borderRadius: '9999px',
                          background: badge.bg,
                          color: badge.color,
                          border: `1px solid ${badge.border}`
                        }}
                      >
                        {c.segment}
                      </span>
                    </td>
                    <td style={{ padding: '12px 8px', fontWeight: 700 }}>{c.orders_count}</td>
                    <td style={{ padding: '12px 8px', fontWeight: 800, color: 'var(--primary)' }}>
                      {c.burgers_consumed} uds
                    </td>
                    <td style={{ padding: '12px 8px', color: 'var(--text-muted)' }}>{c.favorite_burger}</td>
                    <td style={{ padding: '12px 8px', color: 'var(--text-soft)' }}>{c.avg_frequency}</td>
                    <td style={{ padding: '12px 8px', textAlign: 'right', fontWeight: 800 }}>
                      ${Number(c.total_spent).toFixed(2)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
