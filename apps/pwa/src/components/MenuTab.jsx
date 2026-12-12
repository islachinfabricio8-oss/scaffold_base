import React, { useState } from 'react';
import { getSpecialtyStyle } from '../data/catalog';

const CATEGORIES = ['Todas', 'Edición Real', 'Especiales', 'Clásicas'];
const EXTRAS = [
  { id: 'cheese', label: 'Extra Cheddar Añejo', price: 1.50 },
  { id: 'bacon', label: 'Tiras de Tocino Ahumado', price: 2.00 },
  { id: 'fries', label: 'Papas Rapid Trufadas', price: 3.50 }
];

export default function MenuTab({
  burgers,
  loading,
  selectedBurger,
  onSelectBurger,
  onAddToCart
}) {
  const [category, setCategory] = useState('Todas');
  const [query, setQuery] = useState('');
  const [chosenExtras, setChosenExtras] = useState([]);

  const filtered = burgers.filter((b) => {
    const matchCat = category === 'Todas' || b.category === category;
    const q = query.trim().toLowerCase();
    const matchQuery = !q || b.name.toLowerCase().includes(q) || (b.description || '').toLowerCase().includes(q);
    return matchCat && matchQuery;
  });

  const toggleExtra = (extraId) => {
    setChosenExtras((prev) =>
      prev.includes(extraId) ? prev.filter((id) => id !== extraId) : [...prev, extraId]
    );
  };

  const handleConfirmAdd = () => {
    if (!selectedBurger) return;
    const extrasList = EXTRAS.filter((e) => chosenExtras.includes(e.id));
    const extrasPrice = extrasList.reduce((s, e) => s + e.price, 0);
    const extrasLabel = extrasList.map((e) => e.label).join(', ');
    onAddToCart({
      ...selectedBurger,
      unitPrice: Number((Number(selectedBurger.price) + extrasPrice).toFixed(2)),
      extrasLabel
    });
    setChosenExtras([]);
    onSelectBurger(null);
  };

  return (
    <div className="fade-in" style={{ padding: '16px 16px 120px' }}>
      {/* Search */}
      <div style={{ position: 'relative', marginBottom: '12px' }}>
        <span style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', fontSize: '0.9rem' }}>
          🔍
        </span>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar Rey de las Burgers, doble..."
          style={{
            width: '100%',
            padding: '11px 14px 11px 38px',
            borderRadius: '14px',
            border: '1px solid var(--border)',
            background: 'var(--surface)',
            color: 'var(--text)',
            fontSize: '0.9rem',
            outline: 'none'
          }}
        />
      </div>

      {/* Category Pills */}
      <div className="no-scrollbar" style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '10px', marginBottom: '8px' }}>
        {CATEGORIES.map((cat) => {
          const active = category === cat;
          return (
            <button
              key={cat}
              onClick={() => setCategory(cat)}
              style={{
                whiteSpace: 'nowrap',
                padding: '7px 14px',
                borderRadius: '9999px',
                border: active ? '1px solid var(--text)' : '1px solid var(--border)',
                background: active ? 'var(--text)' : 'var(--surface)',
                color: active ? '#FFFFFF' : 'var(--text-muted)',
                fontWeight: 700,
                fontSize: '0.8rem',
                cursor: 'pointer'
              }}
            >
              {cat}
            </button>
          );
        })}
      </div>

      {/* Section Title */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
        <h2 style={{ fontSize: '1.05rem', fontWeight: 800 }}>
          Menú Hamburger Rapid ({filtered.length})
        </h2>
        <span style={{ fontSize: '0.75rem', color: 'var(--text-soft)', fontWeight: 600 }}>
          ⚡ 8-13 min
        </span>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-muted)' }}>
          Cargando parrilla Rapid...
        </div>
      ) : filtered.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '40px 16px', background: 'var(--surface)', borderRadius: '16px', border: '1px solid var(--border)' }}>
          <div style={{ fontSize: '2rem', marginBottom: '8px' }}>🍔</div>
          <p style={{ fontWeight: 700, marginBottom: '4px' }}>Sin resultados</p>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Prueba con otra categoría o término.</p>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {filtered.map((burger) => {
            const badge = getSpecialtyStyle(burger.specialty_level);
            return (
              <div
                key={burger.id}
                onClick={() => {
                  setChosenExtras([]);
                  onSelectBurger(burger);
                }}
                style={{
                  display: 'flex',
                  gap: '12px',
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: '18px',
                  padding: '10px',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(24, 20, 17, 0.04)'
                }}
              >
                <img
                  src={burger.image}
                  alt={burger.name}
                  style={{
                    width: '96px',
                    height: '96px',
                    borderRadius: '14px',
                    objectFit: 'cover',
                    flexShrink: 0,
                    background: 'var(--surface-alt)'
                  }}
                />
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', minWidth: 0 }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                      <span
                        style={{
                          fontSize: '0.68rem',
                          fontWeight: 800,
                          padding: '2px 8px',
                          borderRadius: '9999px',
                          background: badge.bg,
                          color: badge.color,
                          border: `1px solid ${badge.border}`
                        }}
                      >
                        {burger.specialty_level || burger.category}
                      </span>
                      <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-soft)' }}>
                        ★ {burger.rating || 4.8}
                      </span>
                    </div>

                    <h3 style={{ fontSize: '0.96rem', fontWeight: 800, lineHeight: 1.2, marginBottom: '3px' }}>
                      {burger.name}
                    </h3>
                    <p style={{
                      fontSize: '0.78rem',
                      color: 'var(--text-muted)',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden'
                    }}>
                      {burger.description}
                    </p>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px' }}>
                    <span style={{ fontWeight: 800, fontSize: '1.05rem', color: 'var(--text)' }}>
                      ${Number(burger.price).toFixed(2)}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddToCart({ ...burger, unitPrice: Number(burger.price), extrasLabel: '' });
                      }}
                      style={{
                        background: 'var(--primary)',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '10px',
                        padding: '6px 12px',
                        fontSize: '0.78rem',
                        fontWeight: 800,
                        cursor: 'pointer'
                      }}
                    >
                      + Agregar
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Burger Customization Modal */}
      {selectedBurger && (
        <div
          onClick={() => onSelectBurger(null)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 60,
            background: 'rgba(24, 20, 17, 0.52)',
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
              overflow: 'hidden',
              maxHeight: '88vh',
              display: 'flex',
              flexDirection: 'column'
            }}
          >
            <div style={{ position: 'relative', height: '190px' }}>
              <img
                src={selectedBurger.image}
                alt={selectedBurger.name}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
              <button
                onClick={() => onSelectBurger(null)}
                style={{
                  position: 'absolute',
                  top: '12px',
                  right: '12px',
                  width: '34px',
                  height: '34px',
                  borderRadius: '9999px',
                  border: '1px solid var(--border)',
                  background: 'rgba(255,255,255,0.95)',
                  fontWeight: 800,
                  fontSize: '1.1rem',
                  cursor: 'pointer'
                }}
              >
                ×
              </button>
            </div>

            <div style={{ padding: '18px', overflowY: 'auto' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', marginBottom: '6px' }}>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 800 }}>{selectedBurger.name}</h3>
                <span style={{ fontSize: '1.2rem', fontWeight: 800, color: 'var(--primary)' }}>
                  ${Number(selectedBurger.price).toFixed(2)}
                </span>
              </div>

              <p style={{ fontSize: '0.86rem', color: 'var(--text-muted)', marginBottom: '12px' }}>
                {selectedBurger.ingredients || selectedBurger.description}
              </p>

              <div style={{ display: 'flex', gap: '8px', marginBottom: '16px', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-soft)' }}>
                <span style={{ background: 'var(--surface-alt)', padding: '4px 10px', borderRadius: '8px' }}>
                  🔥 {selectedBurger.calories || 720} kcal
                </span>
                <span style={{ background: 'var(--surface-alt)', padding: '4px 10px', borderRadius: '8px' }}>
                  ⏱ {selectedBurger.prep_time || '10 min'}
                </span>
                <span style={{ background: 'var(--surface-alt)', padding: '4px 10px', borderRadius: '8px' }}>
                  Stock: {selectedBurger.stock}
                </span>
              </div>

              <div style={{ marginBottom: '16px' }}>
                <div style={{ fontSize: '0.82rem', fontWeight: 800, marginBottom: '8px' }}>
                  Personaliza tu burger (opcional):
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {EXTRAS.map((extra) => {
                    const checked = chosenExtras.includes(extra.id);
                    return (
                      <label
                        key={extra.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '10px 12px',
                          borderRadius: '12px',
                          border: checked ? '1.5px solid var(--primary)' : '1px solid var(--border)',
                          background: checked ? 'var(--primary-soft)' : 'var(--bg)',
                          cursor: 'pointer',
                          fontSize: '0.85rem',
                          fontWeight: 600
                        }}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleExtra(extra.id)}
                          />
                          {extra.label}
                        </span>
                        <span style={{ fontWeight: 800, color: 'var(--primary)' }}>
                          +${extra.price.toFixed(2)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={handleConfirmAdd}
                style={{
                  width: '100%',
                  background: 'var(--primary)',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '14px',
                  padding: '14px',
                  fontSize: '0.95rem',
                  fontWeight: 800,
                  cursor: 'pointer'
                }}
              >
                Agregar al pedido • $
                {(
                  Number(selectedBurger.price) +
                  EXTRAS.filter((e) => chosenExtras.includes(e.id)).reduce((s, e) => s + e.price, 0)
                ).toFixed(2)}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
