import React, { useState } from 'react';

export default function CartDrawer({
  open,
  onClose,
  cart,
  onUpdateQty,
  promoCode,
  onApplyPromo,
  profile,
  onSubmitOrder,
  submitting
}) {
  const [promoInput, setPromoInput] = useState(promoCode || '');
  const [paymentMethod, setPaymentMethod] = useState('Tarjeta •••• 4821');

  if (!open) return null;

  const subtotal = cart.reduce((sum, item) => sum + item.unitPrice * item.qty, 0);
  const discountRate = promoCode === 'RAPID20' ? 0.2 : promoCode === 'REY15' ? 0.15 : 0;
  const discount = Number((subtotal * discountRate).toFixed(2));
  const total = Number(Math.max(0, subtotal - discount).toFixed(2));

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 70,
        background: 'rgba(24, 20, 17, 0.55)',
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center'
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '480px',
          background: 'var(--surface)',
          borderTopLeftRadius: '24px',
          borderTopRightRadius: '24px',
          padding: '18px',
          maxHeight: '88vh',
          overflowY: 'auto'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
          <h3 style={{ fontSize: '1.15rem', fontWeight: 800 }}>🛒 Tu Pedido Rapid</h3>
          <button
            type="button"
            onClick={onClose}
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '9999px',
              border: '1px solid var(--border)',
              background: 'var(--bg)',
              fontWeight: 800,
              cursor: 'pointer'
            }}
          >
            ×
          </button>
        </div>

        {/* Cart Items */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '14px' }}>
          {cart.map((item) => (
            <div
              key={item.cartKey}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                background: 'var(--bg)',
                border: '1px solid var(--border)',
                borderRadius: '14px',
                padding: '10px 12px',
                gap: '10px'
              }}
            >
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 800, fontSize: '0.88rem' }}>{item.name}</div>
                {item.extrasLabel && (
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>+ {item.extrasLabel}</div>
                )}
                <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--primary)' }}>
                  ${(item.unitPrice * item.qty).toFixed(2)}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => onUpdateQty(item.cartKey, -1)}
                  style={{
                    width: '28px',
                    height: '28px',
                    borderRadius: '8px',
                    border: '1px solid var(--border)',
                    background: 'var(--surface)',
                    fontWeight: 800,
                    cursor: 'pointer'
                  }}
                >
                  −
                </button>
                <span style={{ fontWeight: 800, minWidth: '18px', textAlign: 'center' }}>{item.qty}</span>
                <button
                  type="button"
                  onClick={() => onUpdateQty(item.cartKey, 1)}
                  style={{
                    width: '28px',
                    height: '28px',
                    borderRadius: '8px',
                    border: '1px solid var(--border)',
                    background: 'var(--surface)',
                    fontWeight: 800,
                    cursor: 'pointer'
                  }}
                >
                  +
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Promo Code */}
        <div style={{ display: 'flex', gap: '8px', marginBottom: '14px' }}>
          <input
            type="text"
            value={promoInput}
            onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
            placeholder="Cupón (ej: RAPID20)"
            style={{
              flex: 1,
              padding: '9px 12px',
              borderRadius: '10px',
              border: '1px solid var(--border)',
              background: 'var(--bg)',
              fontSize: '0.85rem'
            }}
          />
          <button
            type="button"
            onClick={() => onApplyPromo(promoInput)}
            style={{
              background: 'var(--text)',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: '10px',
              padding: '0 14px',
              fontSize: '0.8rem',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            Aplicar
          </button>
        </div>

        {/* Delivery & Payment */}
        <div style={{ background: 'var(--bg)', borderRadius: '14px', padding: '12px', marginBottom: '14px', fontSize: '0.82rem' }}>
          <div style={{ marginBottom: '8px' }}>
            <strong>📍 Entrega para {profile.name}:</strong>
            <div style={{ color: 'var(--text-muted)' }}>{profile.address}</div>
          </div>
          <div>
            <strong style={{ display: 'block', marginBottom: '4px' }}>💳 Método de Pago (Simulado):</strong>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              style={{
                width: '100%',
                padding: '8px 10px',
                borderRadius: '10px',
                border: '1px solid var(--border)',
                background: 'var(--surface)',
                fontSize: '0.84rem'
              }}
            >
              <option value="Tarjeta •••• 4821">Tarjeta •••• 4821</option>
              <option value="Apple Pay Express">Apple Pay Express</option>
              <option value="Efectivo contra entrega">Efectivo contra entrega</option>
            </select>
          </div>
        </div>

        {/* Totals */}
        <div style={{ borderTop: '1px solid var(--border)', paddingTop: '10px', marginBottom: '14px', fontSize: '0.88rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px', color: 'var(--text-muted)' }}>
            <span>Subtotal</span>
            <span>${subtotal.toFixed(2)}</span>
          </div>
          {discount > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px', color: 'var(--success)', fontWeight: 700 }}>
              <span>Descuento ({promoCode})</span>
              <span>-${discount.toFixed(2)}</span>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: '1.1rem', marginTop: '6px' }}>
            <span>Total</span>
            <span style={{ color: 'var(--primary)' }}>${total.toFixed(2)}</span>
          </div>
        </div>

        <button
          type="button"
          disabled={submitting}
          onClick={() => onSubmitOrder({ paymentMethod, discount, total })}
          style={{
            width: '100%',
            background: 'var(--primary)',
            color: '#FFFFFF',
            border: 'none',
            borderRadius: '14px',
            padding: '14px',
            fontSize: '0.96rem',
            fontWeight: 800,
            cursor: submitting ? 'not-allowed' : 'pointer',
            opacity: submitting ? 0.7 : 1
          }}
        >
          {submitting ? 'Enviando a cocina...' : `Simular Compra • $${total.toFixed(2)}`}
        </button>
      </div>
    </div>
  );
}
