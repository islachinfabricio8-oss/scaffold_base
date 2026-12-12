import React from 'react';

export default function DatabaseStatusCard({ health, dbStatus, onRefresh, onReset, refreshing }) {
  const connected = dbStatus?.connected;
  const mode = dbStatus?.mode || 'in-memory';

  return (
    <section
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: '18px',
        padding: '20px 22px',
        boxShadow: 'var(--shadow-sm)',
        marginBottom: '22px'
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '14px',
              background: connected ? 'var(--success-bg)' : 'var(--warning-bg)',
              color: connected ? 'var(--success)' : 'var(--warning)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '1.45rem'
            }}
          >
            {connected ? '🐬' : '⚡'}
          </div>

          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <h2 style={{ fontSize: '1.05rem', fontWeight: 800 }}>
                Estado de la Base de Datos
              </h2>
              <span
                style={{
                  fontSize: '0.74rem',
                  fontWeight: 800,
                  padding: '3px 10px',
                  borderRadius: '9999px',
                  background: connected ? 'var(--success-bg)' : 'var(--warning-bg)',
                  color: connected ? 'var(--success)' : 'var(--warning)'
                }}
              >
                {connected ? 'MySQL Conectado' : 'Modo In-Memory Activo'}
              </span>
            </div>

            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: '4px', display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
              <span><strong>Motor:</strong> {mode.toUpperCase()}</span>
              <span><strong>Host:</strong> {dbStatus?.host || 'localhost'}</span>
              <span><strong>Base de Datos:</strong> {dbStatus?.database || 'hamburger_rapid'}</span>
              <span><strong>Uptime API:</strong> {health?.uptime ? `${Math.round(health.uptime)}s` : 'N/A'}</span>
            </div>

            {!connected && dbStatus?.error && (
              <div style={{ fontSize: '0.75rem', color: 'var(--text-soft)', marginTop: '4px' }}>
                Detalle: {dbStatus.error}
              </div>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            style={{
              background: 'var(--surface-alt)',
              color: 'var(--text)',
              border: '1px solid var(--border)',
              borderRadius: '10px',
              padding: '9px 14px',
              fontSize: '0.82rem',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            {refreshing ? 'Actualizando...' : '🔄 Actualizar'}
          </button>
          <button
            type="button"
            onClick={onReset}
            style={{
              background: 'var(--surface)',
              color: 'var(--primary)',
              border: '1px solid #FBC8B5',
              borderRadius: '10px',
              padding: '9px 14px',
              fontSize: '0.82rem',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            ↺ Restablecer Demo
          </button>
        </div>
      </div>
    </section>
  );
}
