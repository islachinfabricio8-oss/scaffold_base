import React from 'react';
import { OFFERS } from '../data/catalog';

export default function OffersTab({ burgers, onApplyOfferCombo, onApplyCoupon, activePromo }) {
  return (
    <div className="fade-in" style={{ padding: '16px 16px 120px' }}>
      <div style={{ marginBottom: '16px' }}>
        <span style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--primary)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
          Beneficios Exclusivos PWA
        </span>
        <h2 style={{ fontSize: '1.25rem', fontWeight: 800, marginTop: '2px' }}>
          Ofertas &amp; Combos Rapid
        </h2>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
          Activa un cupón o agrega un combo directamente a tu carrito para simular la compra.
        </p>
      </div>

      {/* Coupons */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '18px' }}>
        {[
          { code: 'RAPID20', desc: '20% OFF en toda tu orden' },
          { code: 'REY15', desc: '15% OFF en Edición Real' }
        ].map((coupon) => {
          const isApplied = activePromo === coupon.code;
          return (
            <div
              key={coupon.code}
              style={{
                background: isApplied ? 'var(--primary-soft)' : 'var(--surface)',
                border: isApplied ? '1.5px solid var(--primary)' : '1px dashed var(--gold)',
                borderRadius: '16px',
                padding: '12px'
              }}
            >
              <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--primary)' }}>
                {coupon.code}
              </div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', margin: '4px 0 10px' }}>
                {coupon.desc}
              </div>
              <button
                type="button"
                onClick={() => onApplyCoupon(coupon.code)}
                style={{
                  width: '100%',
                  background: isApplied ? 'var(--primary)' : 'var(--text)',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '10px',
                  padding: '7px',
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                {isApplied ? '✓ Cupón Activo' : 'Aplicar Cupón'}
              </button>
            </div>
          );
        })}
      </div>

      {/* Combo Cards */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {OFFERS.map((offer) => (
          <div
            key={offer.id}
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: '20px',
              overflow: 'hidden',
              boxShadow: '0 8px 20px rgba(24, 20, 17, 0.05)'
            }}
          >
            <div style={{ position: 'relative', height: '140px' }}>
              <img
                src={offer.image}
                alt={offer.title}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
              <span
                style={{
                  position: 'absolute',
                  top: '10px',
                  left: '10px',
                  background: 'rgba(255,255,255,0.95)',
                  color: 'var(--primary)',
                  fontSize: '0.7rem',
                  fontWeight: 800,
                  padding: '4px 10px',
                  borderRadius: '9999px'
                }}
              >
                {offer.badge}
              </span>
            </div>

            <div style={{ padding: '14px' }}>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 800, marginBottom: '4px' }}>
                {offer.title}
              </h3>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginBottom: '12px' }}>
                {offer.subtitle}
              </p>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <span style={{ fontSize: '0.78rem', color: 'var(--text-soft)', textDecoration: 'line-through', marginRight: '6px' }}>
                    ${offer.originalPrice.toFixed(2)}
                  </span>
                  <span style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--primary)' }}>
                    ${offer.offerPrice.toFixed(2)}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => onApplyOfferCombo(offer, burgers)}
                  style={{
                    background: 'var(--primary)',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '12px',
                    padding: '9px 14px',
                    fontSize: '0.82rem',
                    fontWeight: 800,
                    cursor: 'pointer'
                  }}
                >
                  Aprovechar Oferta
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
