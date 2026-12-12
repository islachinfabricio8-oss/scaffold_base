import React, { useState, useEffect, useCallback } from 'react';
import DatabaseStatusCard from './components/DatabaseStatusCard';
import ConsumerMetricsSection from './components/ConsumerMetricsSection';
import BurgerInventorySection from './components/BurgerInventorySection';

export default function App() {
  const [health, setHealth] = useState(null);
  const [products, setProducts] = useState([]);
  const [metrics, setMetrics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadDashboard = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const [healthRes, prodRes, metricsRes] = await Promise.all([
        fetch('/api/health').then((r) => r.json()),
        fetch('/api/products').then((r) => r.json()),
        fetch('/api/metrics').then((r) => r.json())
      ]);
      setHealth(healthRes);
      if (prodRes?.success) setProducts(prodRes.data || []);
      if (metricsRes?.success) setMetrics(metricsRes.data || null);
    } catch (err) {
      console.error('Error cargando dashboard:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard(false);
  }, [loadDashboard]);

  const handleCreateBurger = async (form) => {
    try {
      const res = await fetch('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      const json = await res.json();
      if (json?.success) {
        await loadDashboard(true);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteBurger = async (id) => {
    try {
      await fetch(`/api/products/${id}`, { method: 'DELETE' });
      await loadDashboard(true);
    } catch (err) {
      console.error(err);
    }
  };

  const handleReset = async () => {
    try {
      await fetch('/api/reset', { method: 'POST' });
      await loadDashboard(true);
    } catch (err) {
      console.error(err);
    }
  };

  const summary = metrics?.summary || {
    totalBurgersAvailable: products.length,
    totalStock: products.reduce((s, p) => s + Number(p.stock || 0), 0),
    totalBurgersSold: products.reduce((s, p) => s + Number(p.sold_count || 0), 0),
    estimatedRevenue: 0,
    activeConsumers: 0,
    avgTicket: 0
  };

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)' }}>
      {/* Top Executive Header */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 30,
          background: 'rgba(250, 248, 245, 0.92)',
          backdropFilter: 'blur(12px)',
          borderBottom: '1px solid var(--border)'
        }}
      >
        <div
          style={{
            maxWidth: '1280px',
            margin: '0 auto',
            padding: '14px 24px',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #D94E1F 0%, #EA7A36 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '1.3rem',
                color: '#FFFFFF'
              }}
            >
              🍔
            </div>
            <div>
              <h1 style={{ fontSize: '1.15rem', fontWeight: 800, lineHeight: 1.15 }}>
                Hamburger Rapid <span style={{ color: 'var(--primary)' }}>Admin</span>
              </h1>
              <p style={{ fontSize: '0.76rem', color: 'var(--text-soft)', fontWeight: 600 }}>
                Control de Catálogo, Consumo de Clientes y Base de Datos
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <a
              href="/"
              style={{
                textDecoration: 'none',
                background: 'var(--surface)',
                color: 'var(--text)',
                border: '1px solid var(--border)',
                borderRadius: '9999px',
                padding: '8px 15px',
                fontSize: '0.82rem',
                fontWeight: 700
              }}
            >
              🌐 Landing E-commerce
            </a>
            <a
              href="/app"
              style={{
                textDecoration: 'none',
                background: 'var(--primary)',
                color: '#FFFFFF',
                borderRadius: '9999px',
                padding: '8px 15px',
                fontSize: '0.82rem',
                fontWeight: 700
              }}
            >
              📱 Abrir PWA Mobile
            </a>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main style={{ maxWidth: '1280px', margin: '0 auto', padding: '24px' }}>
        {loading ? (
          <div style={{ textAlign: 'center', padding: '80px 0', color: 'var(--text-muted)', fontWeight: 600 }}>
            Cargando métricas ejecutivas de Hamburger Rapid...
          </div>
        ) : (
          <>
            {/* Database Connection Status */}
            <DatabaseStatusCard
              health={health}
              dbStatus={metrics?.database || health?.database}
              onRefresh={() => loadDashboard(true)}
              onReset={handleReset}
              refreshing={refreshing}
            />

            {/* Executive KPI Strip */}
            <section
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: '16px',
                marginBottom: '24px'
              }}
            >
              {[
                {
                  label: 'Hamburguesas Disponibles',
                  value: `${summary.totalBurgersAvailable} variantes`,
                  sub: `${summary.totalStock} unidades en stock`,
                  accent: 'var(--primary)'
                },
                {
                  label: 'Consumo Total',
                  value: `${summary.totalBurgersSold} burgers`,
                  sub: 'Unidades vendidas acumuladas',
                  accent: 'var(--gold)'
                },
                {
                  label: 'Ingresos Estimados',
                  value: `$${Number(summary.estimatedRevenue || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
                  sub: `Ticket promedio $${Number(summary.avgTicket || 0).toFixed(2)}`,
                  accent: 'var(--success)'
                },
                {
                  label: 'Consumidores Activos',
                  value: `${summary.activeConsumers} clientes`,
                  sub: `${summary.recentOrdersCount || 0} órdenes recientes`,
                  accent: '#2563EB'
                }
              ].map((kpi) => (
                <div
                  key={kpi.label}
                  style={{
                    background: 'var(--surface)',
                    border: '1px solid var(--border)',
                    borderRadius: '18px',
                    padding: '18px 20px',
                    boxShadow: 'var(--shadow-sm)'
                  }}
                >
                  <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-soft)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '6px' }}>
                    {kpi.label}
                  </div>
                  <div style={{ fontSize: '1.6rem', fontWeight: 800, color: kpi.accent, lineHeight: 1.15, marginBottom: '4px' }}>
                    {kpi.value}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>{kpi.sub}</div>
                </div>
              ))}
            </section>

            {/* Consumer Consumption Metrics */}
            <ConsumerMetricsSection metrics={metrics} />

            {/* Available Burgers Table */}
            <BurgerInventorySection
              products={products}
              onCreateBurger={handleCreateBurger}
              onDeleteBurger={handleDeleteBurger}
            />
          </>
        )}
      </main>
    </div>
  );
}
