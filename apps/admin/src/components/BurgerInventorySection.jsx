import React, { useState } from 'react';

function getSpecialtyPill(level = '') {
  const s = level.toLowerCase();
  if (s.includes('real')) return { bg: '#FEF6E6', color: '#9C6512', border: '#F5DDA8' };
  if (s.includes('chef')) return { bg: '#FFF1EB', color: '#C23D12', border: '#FBC8B5' };
  if (s.includes('doble')) return { bg: '#EEF2FF', color: '#3730A3', border: '#C7D2FE' };
  if (s.includes('clásica') || s.includes('clasica')) return { bg: '#ECFDF5', color: '#166534', border: '#BBF7D0' };
  return { bg: '#F3EFEA', color: '#5C534C', border: '#E2D9CE' };
}

export default function BurgerInventorySection({ products, onCreateBurger, onDeleteBurger }) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('Todas');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    name: '',
    category: 'Especiales',
    specialty_level: 'Chef Especial',
    price: '12.99',
    stock: '40',
    calories: '750',
    prep_time: '10 min',
    description: ''
  });

  const filtered = products.filter((p) => {
    const matchCat = categoryFilter === 'Todas' || p.category === categoryFilter;
    const q = search.trim().toLowerCase();
    const matchQ = !q || p.name.toLowerCase().includes(q) || (p.specialty_level || '').toLowerCase().includes(q);
    return matchCat && matchQ;
  });

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    await onCreateBurger(form);
    setForm({
      name: '',
      category: 'Especiales',
      specialty_level: 'Chef Especial',
      price: '12.99',
      stock: '40',
      calories: '750',
      prep_time: '10 min',
      description: ''
    });
    setModalOpen(false);
  };

  return (
    <section
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: '18px',
        padding: '20px',
        boxShadow: 'var(--shadow-sm)'
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
        <div>
          <span style={{ fontSize: '0.72rem', fontWeight: 800, color: 'var(--primary)', textTransform: 'uppercase', letterSpacing: '0.07em' }}>
            Catálogo Comercial Activo
          </span>
          <h3 style={{ fontSize: '1.1rem', fontWeight: 800 }}>
            Hamburguesas Disponibles ({filtered.length})
          </h3>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar variante..."
            style={{
              padding: '8px 14px',
              borderRadius: '10px',
              border: '1px solid var(--border)',
              background: 'var(--bg)',
              fontSize: '0.84rem',
              minWidth: '200px'
            }}
          />

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            style={{
              padding: '8px 12px',
              borderRadius: '10px',
              border: '1px solid var(--border)',
              background: 'var(--bg)',
              fontSize: '0.84rem',
              fontWeight: 600
            }}
          >
            <option value="Todas">Todas las categorías</option>
            <option value="Edición Real">Edición Real</option>
            <option value="Especiales">Especiales</option>
            <option value="Clásicas">Clásicas</option>
          </select>

          <button
            type="button"
            onClick={() => setModalOpen(true)}
            style={{
              background: 'var(--primary)',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: '10px',
              padding: '9px 15px',
              fontSize: '0.84rem',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            + Nueva Hamburguesa
          </button>
        </div>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.86rem' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-soft)', fontSize: '0.74rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              <th style={{ padding: '10px 8px' }}>Hamburguesa</th>
              <th style={{ padding: '10px 8px' }}>Categoría</th>
              <th style={{ padding: '10px 8px' }}>Nivel Especialidad</th>
              <th style={{ padding: '10px 8px' }}>Precio</th>
              <th style={{ padding: '10px 8px' }}>Stock</th>
              <th style={{ padding: '10px 8px' }}>Consumo</th>
              <th style={{ padding: '10px 8px' }}>Rating</th>
              <th style={{ padding: '10px 8px', textAlign: 'right' }}>Acción</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((burger) => {
              const badge = getSpecialtyPill(burger.specialty_level || burger.category);
              const lowStock = Number(burger.stock) <= 25;
              return (
                <tr key={burger.id} style={{ borderBottom: '1px solid var(--surface-alt)' }}>
                  <td style={{ padding: '12px 8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <img
                        src={burger.image}
                        alt={burger.name}
                        style={{ width: '44px', height: '44px', borderRadius: '10px', objectFit: 'cover', background: 'var(--surface-alt)' }}
                      />
                      <div>
                        <div style={{ fontWeight: 800 }}>{burger.name}</div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-soft)', maxWidth: '280px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {burger.description}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td style={{ padding: '12px 8px', fontWeight: 600, color: 'var(--text-muted)' }}>
                    {burger.category}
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
                        border: `1px solid ${badge.border}`,
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {burger.specialty_level || 'Estándar'}
                    </span>
                  </td>
                  <td style={{ padding: '12px 8px', fontWeight: 800 }}>
                    ${Number(burger.price).toFixed(2)}
                  </td>
                  <td style={{ padding: '12px 8px' }}>
                    <span
                      style={{
                        fontSize: '0.76rem',
                        fontWeight: 700,
                        padding: '3px 8px',
                        borderRadius: '8px',
                        background: lowStock ? 'var(--warning-bg)' : 'var(--success-bg)',
                        color: lowStock ? 'var(--warning)' : 'var(--success)'
                      }}
                    >
                      {burger.stock} disp.
                    </span>
                  </td>
                  <td style={{ padding: '12px 8px', fontWeight: 700 }}>
                    {burger.sold_count || 0} uds
                  </td>
                  <td style={{ padding: '12px 8px', fontWeight: 700 }}>
                    ★ {burger.rating || 4.8}
                  </td>
                  <td style={{ padding: '12px 8px', textAlign: 'right' }}>
                    <button
                      type="button"
                      onClick={() => onDeleteBurger(burger.id)}
                      style={{
                        background: 'var(--danger-bg)',
                        color: 'var(--danger)',
                        border: 'none',
                        borderRadius: '8px',
                        padding: '6px 10px',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      Eliminar
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Add Burger Modal */}
      {modalOpen && (
        <div
          onClick={() => setModalOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 60,
            background: 'rgba(24, 20, 17, 0.5)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px'
          }}
        >
          <form
            onSubmit={handleSubmit}
            onClick={(e) => e.stopPropagation()}
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: '20px',
              padding: '22px',
              width: '100%',
              maxWidth: '480px',
              boxShadow: 'var(--shadow-md)'
            }}
          >
            <h3 style={{ fontSize: '1.15rem', fontWeight: 800, marginBottom: '14px' }}>
              Agregar Nueva Hamburguesa
            </h3>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
              <input
                required
                placeholder="Nombre (ej. Burger Imperial Fuego)"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--bg)' }}
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--bg)' }}
                >
                  <option value="Clásicas">Clásicas</option>
                  <option value="Especiales">Especiales</option>
                  <option value="Edición Real">Edición Real</option>
                </select>
                <select
                  value={form.specialty_level}
                  onChange={(e) => setForm({ ...form, specialty_level: e.target.value })}
                  style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--bg)' }}
                >
                  <option value="Clásica">Clásica</option>
                  <option value="Especial">Especial</option>
                  <option value="Doble Premium">Doble Premium</option>
                  <option value="Chef Especial">Chef Especial</option>
                  <option value="Edición Real">Edición Real</option>
                </select>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <input
                  type="number"
                  step="0.01"
                  required
                  placeholder="Precio ($)"
                  value={form.price}
                  onChange={(e) => setForm({ ...form, price: e.target.value })}
                  style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--bg)' }}
                />
                <input
                  type="number"
                  required
                  placeholder="Stock"
                  value={form.stock}
                  onChange={(e) => setForm({ ...form, stock: e.target.value })}
                  style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--bg)' }}
                />
              </div>
              <textarea
                rows={3}
                placeholder="Descripción de ingredientes..."
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--bg)' }}
              />
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                style={{
                  padding: '9px 14px',
                  borderRadius: '10px',
                  border: '1px solid var(--border)',
                  background: 'var(--surface)',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Cancelar
              </button>
              <button
                type="submit"
                style={{
                  padding: '9px 16px',
                  borderRadius: '10px',
                  border: 'none',
                  background: 'var(--primary)',
                  color: '#FFFFFF',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Guardar Variante
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
