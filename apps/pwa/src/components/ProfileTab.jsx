import React from 'react';

export default function ProfileTab({
  profile,
  onUpdateProfile,
  points,
  ordersCount,
  isOnline,
  canInstall,
  onInstallClick
}) {
  const tier = points >= 300 ? 'VIP Rapid' : points >= 120 ? 'Frecuente' : 'Rapid Club';
  const progressPct = Math.min(100, Math.round((points % 300) / 3));

  return (
    <div className="fade-in" style={{ padding: '16px 16px 120px' }}>
      {/* Profile Hero Card */}
      <div
        style={{
          background: 'linear-gradient(135deg, #FFF5EE 0%, #FFFFFF 65%, #FEF6E6 100%)',
          border: '1px solid var(--border)',
          borderRadius: '22px',
          padding: '18px',
          marginBottom: '14px',
          boxShadow: '0 8px 22px rgba(24, 20, 17, 0.05)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '14px' }}>
          <div
            style={{
              width: '54px',
              height: '54px',
              borderRadius: '9999px',
              background: 'var(--primary)',
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '1.35rem',
              fontWeight: 800
            }}
          >
            {profile.name.charAt(0).toUpperCase()}
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 800, fontSize: '1.1rem' }}>{profile.name}</div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>{profile.email}</div>
          </div>
          <span
            style={{
              background: 'var(--gold-bg)',
              color: 'var(--gold)',
              border: '1px solid #F5DDA8',
              fontSize: '0.72rem',
              fontWeight: 800,
              padding: '4px 10px',
              borderRadius: '9999px'
            }}
          >
            👑 {tier}
          </span>
        </div>

        {/* Points */}
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '14px', padding: '12px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', fontWeight: 700, marginBottom: '6px' }}>
            <span>Puntos Rapid Rewards</span>
            <span style={{ color: 'var(--primary)' }}>{points} pts &bull; {ordersCount} órdenes</span>
          </div>
          <div style={{ height: '8px', background: 'var(--surface-alt)', borderRadius: '9999px', overflow: 'hidden' }}>
            <div style={{ width: `${progressPct}%`, height: '100%', background: 'var(--primary)', borderRadius: '9999px' }} />
          </div>
          <div style={{ fontSize: '0.72rem', color: 'var(--text-soft)', marginTop: '6px' }}>
            Ganas 25 puntos cada vez que simulas una orden en la PWA.
          </div>
        </div>
      </div>

      {/* Editable Consumer Identity (syncs with Admin Consumer Metrics!) */}
      <div
        style={{
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: '18px',
          padding: '14px',
          marginBottom: '14px'
        }}
      >
        <h3 style={{ fontSize: '0.92rem', fontWeight: 800, marginBottom: '10px' }}>
          Datos del Consumidor (Simulación)
        </h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-soft)', marginBottom: '4px' }}>
              Nombre del Cliente
            </label>
            <input
              type="text"
              value={profile.name}
              onChange={(e) => onUpdateProfile({ ...profile, name: e.target.value })}
              style={{
                width: '100%',
                padding: '9px 12px',
                borderRadius: '10px',
                border: '1px solid var(--border)',
                background: 'var(--bg)',
                fontSize: '0.86rem'
              }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: 'var(--text-soft)', marginBottom: '4px' }}>
              Dirección de Entrega
            </label>
            <input
              type="text"
              value={profile.address}
              onChange={(e) => onUpdateProfile({ ...profile, address: e.target.value })}
              style={{
                width: '100%',
                padding: '9px 12px',
                borderRadius: '10px',
                border: '1px solid var(--border)',
                background: 'var(--bg)',
                fontSize: '0.86rem'
              }}
            />
          </div>
        </div>
      </div>

      {/* App Status & Quick Navigation */}
      <div
        style={{
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: '18px',
          padding: '14px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: '0.85rem', fontWeight: 700 }}>Estado de Red PWA</span>
          <span
            style={{
              fontSize: '0.74rem',
              fontWeight: 800,
              padding: '4px 10px',
              borderRadius: '9999px',
              background: isOnline ? 'var(--success-bg)' : '#FEE2E2',
              color: isOnline ? 'var(--success)' : 'var(--danger)'
            }}
          >
            {isOnline ? '● Conectado' : '● Modo Offline'}
          </span>
        </div>

        {canInstall && (
          <button
            type="button"
            onClick={onInstallClick}
            style={{
              width: '100%',
              background: 'var(--primary)',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: '12px',
              padding: '11px',
              fontWeight: 800,
              fontSize: '0.86rem',
              cursor: 'pointer'
            }}
          >
            📲 Instalar App Hamburger Rapid
          </button>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginTop: '4px' }}>
          <a
            href="/"
            style={{
              textAlign: 'center',
              textDecoration: 'none',
              background: 'var(--surface-alt)',
              color: 'var(--text)',
              border: '1px solid var(--border)',
              borderRadius: '12px',
              padding: '10px',
              fontSize: '0.8rem',
              fontWeight: 700
            }}
          >
            🌐 E-commerce
          </a>
          <a
            href="/admin"
            style={{
              textAlign: 'center',
              textDecoration: 'none',
              background: 'var(--surface-alt)',
              color: 'var(--text)',
              border: '1px solid var(--border)',
              borderRadius: '12px',
              padding: '10px',
              fontSize: '0.8rem',
              fontWeight: 700
            }}
          >
            ⚙️ Admin Metrics
          </a>
        </div>
      </div>
    </div>
  );
}
