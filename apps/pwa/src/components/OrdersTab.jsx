import React from 'react';
import { ORDER_STAGES } from '../data/catalog';

export default function OrdersTab({ orders, onAdvanceStatus, onReorder, onGoToMenu }) {
  if (!orders || orders.length === 0) {
    return (
      <div className="fade-in" style={{ padding: '48px 20px', textAlign: 'center' }}>
        <div style={{ fontSize: '3rem', marginBottom: '12px' }}>🧾</div>
        <h2 style={{ fontSize: '1.2rem', fontWeight: 800, marginBottom: '6px' }}>Aún no tienes órdenes</h2>
        <p style={{ fontSize: '0.88rem', color: 'var(--text-muted)', marginBottom: '18px' }}>
          Explora nuestro menú y simula tu primera compra gourmet en segundos.
        </p>
        <button
          type="button"
          onClick={onGoToMenu}
          style={{
            background: 'var(--primary)',
            color: '#FFFFFF',
            border: 'none',
            borderRadius: '12px',
            padding: '12px 22px',
            fontWeight: 800,
            cursor: 'pointer'
          }}
        >
          Ir al Menú
        </button>
      </div>
    );
  }

  return (
    <div className="fade-in" style={{ padding: '16px 16px 120px' }}>
      <div style={{ marginBottom: '14px' }}>
        <span style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--primary)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
          Tracking Simulado en Vivo
        </span>
        <h2 style={{ fontSize: '1.25rem', fontWeight: 800, marginTop: '2px' }}>
          Mis Órdenes ({orders.length})
        </h2>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {orders.map((order) => {
          const stageIndex = Math.max(0, ORDER_STAGES.indexOf(order.status));
          const isDelivered = order.status === 'Entregada';
          const nextStage = !isDelivered ? ORDER_STAGES[stageIndex + 1] : null;

          return (
            <div
              key={order.id}
              style={{
                background: 'var(--surface)',
                border: isDelivered ? '1px solid var(--border)' : '1.5px solid var(--primary)',
                borderRadius: '20px',
                padding: '14px',
                boxShadow: '0 6px 18px rgba(24, 20, 17, 0.05)'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <div>
                  <span style={{ fontWeight: 800, fontSize: '0.95rem' }}>{order.id}</span>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-soft)' }}>
                    {new Date(order.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} &bull; {order.paymentMethod}
                  </div>
                </div>
                <span
                  style={{
                    fontSize: '0.74rem',
                    fontWeight: 800,
                    padding: '4px 10px',
                    borderRadius: '9999px',
                    background: isDelivered ? 'var(--success-bg)' : 'var(--primary-soft)',
                    color: isDelivered ? 'var(--success)' : 'var(--primary)'
                  }}
                >
                  {order.status}
                </span>
              </div>

              {/* Progress Steps */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '4px', marginBottom: '12px' }}>
                {ORDER_STAGES.map((stage, idx) => {
                  const done = idx <= stageIndex;
                  return (
                    <div key={stage} style={{ textAlign: 'center' }}>
                      <div
                        style={{
                          height: '5px',
                          borderRadius: '9999px',
                          background: done ? (isDelivered ? 'var(--success)' : 'var(--primary)') : 'var(--surface-alt)',
                          marginBottom: '4px'
                        }}
                      />
                      <span style={{ fontSize: '0.62rem', fontWeight: done ? 700 : 500, color: done ? 'var(--text)' : 'var(--text-soft)' }}>
                        {stage}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Items */}
              <div style={{ background: 'var(--bg)', borderRadius: '12px', padding: '10px', marginBottom: '10px' }}>
                {(order.items || []).map((item, idx) => (
                  <div
                    key={`${order.id}-${idx}`}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: '0.82rem',
                      padding: '2px 0'
                    }}
                  >
                    <span>
                      <strong>{item.qty}x</strong> {item.name}
                    </span>
                    <span style={{ fontWeight: 700 }}>${(Number(item.price) * Number(item.qty)).toFixed(2)}</span>
                  </div>
                ))}
                {order.discount > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: 'var(--success)', marginTop: '4px' }}>
                    <span>Descuento ({order.promoCode || 'PROMO'})</span>
                    <span>-${Number(order.discount).toFixed(2)}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: '0.92rem', borderTop: '1px solid var(--border)', paddingTop: '6px', marginTop: '6px' }}>
                  <span>Total pagado</span>
                  <span style={{ color: 'var(--primary)' }}>${Number(order.total).toFixed(2)}</span>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '8px' }}>
                {nextStage && (
                  <button
                    type="button"
                    onClick={() => onAdvanceStatus(order.id, nextStage)}
                    style={{
                      flex: 1,
                      background: 'var(--text)',
                      color: '#FFFFFF',
                      border: 'none',
                      borderRadius: '10px',
                      padding: '9px',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    Simular: {nextStage} &rarr;
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onReorder(order)}
                  style={{
                    flex: nextStage ? '0 0 auto' : 1,
                    background: 'var(--surface-alt)',
                    color: 'var(--text)',
                    border: '1px solid var(--border)',
                    borderRadius: '10px',
                    padding: '9px 14px',
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  🔁 Repetir
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
