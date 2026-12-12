import React, { useState, useEffect } from 'react';
import { FALLBACK_BURGERS } from './data/catalog';
import MenuTab from './components/MenuTab';
import OffersTab from './components/OffersTab';
import OrdersTab from './components/OrdersTab';
import ProfileTab from './components/ProfileTab';
import CartDrawer from './components/CartDrawer';

const TABS = [
  { id: 'menu', label: 'Menú', icon: '🍔' },
  { id: 'ofertas', label: 'Ofertas', icon: '🏷️' },
  { id: 'ordenes', label: 'Órdenes', icon: '🧾' },
  { id: 'perfil', label: 'Perfil', icon: '👤' }
];

export default function App() {
  const [activeTab, setActiveTab] = useState('menu');
  const [burgers, setBurgers] = useState(FALLBACK_BURGERS);
  const [loadingMenu, setLoadingMenu] = useState(true);
  const [selectedBurger, setSelectedBurger] = useState(null);
  const [cart, setCart] = useState([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [promoCode, setPromoCode] = useState('');
  const [orders, setOrders] = useState(() => {
    try {
      const saved = localStorage.getItem('rapid_orders');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [points, setPoints] = useState(() => {
    const saved = localStorage.getItem('rapid_points');
    return saved ? parseInt(saved, 10) : 145;
  });
  const [profile, setProfile] = useState(() => {
    try {
      const saved = localStorage.getItem('rapid_profile');
      return saved
        ? JSON.parse(saved)
        : {
            name: 'Sofía Mendoza',
            email: 'sofia.mendoza@rapidclub.io',
            address: 'Av. Reforma 245, Piso 4'
          };
    } catch {
      return {
        name: 'Sofía Mendoza',
        email: 'sofia.mendoza@rapidclub.io',
        address: 'Av. Reforma 245, Piso 4'
      };
    }
  });
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState('');
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [deferredPrompt, setDeferredPrompt] = useState(null);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2600);
  };

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const handleInstallPrompt = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handleInstallPrompt);

    // Fetch live menu & recent orders from backend
    fetch('/api/products')
      .then((res) => res.json())
      .then((payload) => {
        if (payload?.success && Array.isArray(payload.data) && payload.data.length > 0) {
          setBurgers(payload.data);
          // Check ?burger=id query param from E-commerce
          const params = new URLSearchParams(window.location.search);
          const burgerId = Number(params.get('burger'));
          if (burgerId) {
            const match = payload.data.find((b) => Number(b.id) === burgerId);
            if (match) setSelectedBurger(match);
          }
        }
      })
      .catch(() => {
        // Keep FALLBACK_BURGERS seamlessly
      })
      .finally(() => setLoadingMenu(false));

    fetch('/api/orders')
      .then((res) => res.json())
      .then((payload) => {
        if (payload?.success && Array.isArray(payload.data) && payload.data.length > 0) {
          setOrders((prev) => {
            const existingIds = new Set(prev.map((o) => o.id));
            const merged = [...prev, ...payload.data.filter((o) => !existingIds.has(o.id))];
            return merged;
          });
        }
      })
      .catch(() => {});

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('beforeinstallprompt', handleInstallPrompt);
    };
  }, []);

  useEffect(() => {
    localStorage.setItem('rapid_orders', JSON.stringify(orders));
  }, [orders]);

  useEffect(() => {
    localStorage.setItem('rapid_points', String(points));
  }, [points]);

  useEffect(() => {
    localStorage.setItem('rapid_profile', JSON.stringify(profile));
  }, [profile]);

  const handleAddToCart = (item) => {
    const cartKey = `${item.id}-${item.extrasLabel || 'base'}`;
    setCart((prev) => {
      const existing = prev.find((i) => i.cartKey === cartKey);
      if (existing) {
        return prev.map((i) => (i.cartKey === cartKey ? { ...i, qty: i.qty + 1 } : i));
      }
      return [
        ...prev,
        {
          cartKey,
          id: item.id,
          name: item.name,
          unitPrice: Number(item.unitPrice || item.price),
          extrasLabel: item.extrasLabel || '',
          qty: 1
        }
      ];
    });
    showToast(`🍔 ${item.name} agregada al pedido`);
  };

  const handleUpdateQty = (cartKey, delta) => {
    setCart((prev) =>
      prev
        .map((i) => (i.cartKey === cartKey ? { ...i, qty: i.qty + delta } : i))
        .filter((i) => i.qty > 0)
    );
  };

  const handleApplyPromo = (code) => {
    const clean = (code || '').trim().toUpperCase();
    if (clean === 'RAPID20' || clean === 'REY15') {
      setPromoCode(clean);
      showToast(`🎉 Cupón ${clean} aplicado`);
    } else {
      setPromoCode('');
      showToast('Cupón no válido (usa RAPID20 o REY15)');
    }
  };

  const handleApplyOfferCombo = (offer, menuList) => {
    offer.productIds.forEach((pid) => {
      const burger = menuList.find((b) => Number(b.id) === Number(pid));
      if (burger) {
        handleAddToCart({ ...burger, unitPrice: Number(burger.price), extrasLabel: '' });
      }
    });
    setPromoCode(offer.code);
    setCartOpen(true);
  };

  const handleSubmitOrder = async ({ paymentMethod, discount, total }) => {
    if (cart.length === 0) return;
    setSubmitting(true);
    const itemsPayload = cart.map((i) => ({
      productId: i.id,
      name: i.extrasLabel ? `${i.name} (${i.extrasLabel})` : i.name,
      qty: i.qty,
      price: i.unitPrice
    }));

    let createdOrder = null;
    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: profile.name,
          customerEmail: profile.email,
          address: profile.address,
          paymentMethod,
          promoCode: promoCode || null,
          discount,
          items: itemsPayload
        })
      });
      const json = await res.json();
      if (json?.success && json.data) {
        createdOrder = json.data;
      }
    } catch {
      // Offline fallback order
    }

    if (!createdOrder) {
      createdOrder = {
        id: `ORD-${Math.floor(8500 + Math.random() * 1400)}`,
        customerName: profile.name,
        channel: 'PWA Mobile',
        status: 'Recibida',
        paymentMethod,
        promoCode: promoCode || null,
        items: itemsPayload,
        subtotal: Number((total + discount).toFixed(2)),
        discount,
        total,
        address: profile.address,
        createdAt: new Date().toISOString()
      };
    }

    setOrders((prev) => [createdOrder, ...prev]);
    setPoints((p) => p + 25);
    setCart([]);
    setCartOpen(false);
    setSubmitting(false);
    setActiveTab('ordenes');
    showToast(`✅ ¡Orden ${createdOrder.id} enviada a la parrilla!`);
  };

  const handleAdvanceStatus = async (orderId, nextStage) => {
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? { ...o, status: nextStage } : o))
    );
    try {
      await fetch(`/api/orders/${orderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStage })
      });
    } catch {
      // Ignore if offline
    }
    showToast(`📦 Orden ${orderId}: ${nextStage}`);
  };

  const handleReorder = (order) => {
    const newItems = (order.items || []).map((item, idx) => ({
      cartKey: `${item.productId || idx}-reorder-${Date.now()}`,
      id: item.productId || idx + 1,
      name: item.name,
      unitPrice: Number(item.price),
      extrasLabel: '',
      qty: Number(item.qty || 1)
    }));
    setCart(newItems);
    setCartOpen(true);
  };

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    setDeferredPrompt(null);
  };

  const cartCount = cart.reduce((s, i) => s + i.qty, 0);
  const cartTotal = cart.reduce((s, i) => s + i.unitPrice * i.qty, 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', position: 'relative' }}>
      {/* Top App Header */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 30,
          background: 'rgba(250, 248, 245, 0.92)',
          backdropFilter: 'blur(12px)',
          borderBottom: '1px solid var(--border)',
          padding: '12px 16px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '11px',
              background: 'linear-gradient(135deg, #D94E1F 0%, #EA7A36 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '1.15rem',
              color: '#FFFFFF'
            }}
          >
            🍔
          </div>
          <div>
            <div style={{ fontWeight: 800, fontSize: '0.98rem', lineHeight: 1.1 }}>Hamburger Rapid</div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-soft)', fontWeight: 600 }}>
              📍 {profile.address.split(',')[0]}
            </div>
          </div>
        </div>

        <span
          style={{
            fontSize: '0.7rem',
            fontWeight: 800,
            padding: '4px 9px',
            borderRadius: '9999px',
            background: isOnline ? 'var(--success-bg)' : '#FEE2E2',
            color: isOnline ? 'var(--success)' : 'var(--danger)'
          }}
        >
          {isOnline ? '● En Línea' : '● Offline'}
        </span>
      </header>

      {/* Toast Notification */}
      {toast && (
        <div
          style={{
            position: 'fixed',
            top: '68px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 80,
            background: 'var(--text)',
            color: '#FFFFFF',
            padding: '9px 16px',
            borderRadius: '9999px',
            fontSize: '0.8rem',
            fontWeight: 700,
            boxShadow: '0 10px 24px rgba(0,0,0,0.2)',
            whiteSpace: 'nowrap'
          }}
        >
          {toast}
        </div>
      )}

      {/* Main Content */}
      <main style={{ flex: 1 }}>
        {activeTab === 'menu' && (
          <MenuTab
            burgers={burgers}
            loading={loadingMenu}
            selectedBurger={selectedBurger}
            onSelectBurger={setSelectedBurger}
            onAddToCart={handleAddToCart}
          />
        )}
        {activeTab === 'ofertas' && (
          <OffersTab
            burgers={burgers}
            activePromo={promoCode}
            onApplyCoupon={handleApplyPromo}
            onApplyOfferCombo={handleApplyOfferCombo}
          />
        )}
        {activeTab === 'ordenes' && (
          <OrdersTab
            orders={orders}
            onAdvanceStatus={handleAdvanceStatus}
            onReorder={handleReorder}
            onGoToMenu={() => setActiveTab('menu')}
          />
        )}
        {activeTab === 'perfil' && (
          <ProfileTab
            profile={profile}
            onUpdateProfile={setProfile}
            points={points}
            ordersCount={orders.length}
            isOnline={isOnline}
            canInstall={!!deferredPrompt}
            onInstallClick={handleInstallClick}
          />
        )}
      </main>

      {/* Floating Cart Button above Bottom Tab Bar */}
      {cartCount > 0 && !cartOpen && (
        <div
          style={{
            position: 'fixed',
            bottom: '76px',
            left: '50%',
            transform: 'translateX(-50%)',
            width: 'calc(100% - 32px)',
            maxWidth: '448px',
            zIndex: 40
          }}
        >
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            style={{
              width: '100%',
              background: 'var(--primary)',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: '16px',
              padding: '13px 16px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontWeight: 800,
              fontSize: '0.92rem',
              cursor: 'pointer',
              boxShadow: '0 12px 28px rgba(217, 78, 31, 0.35)'
            }}
          >
            <span>🛒 Ver Pedido ({cartCount})</span>
            <span>${cartTotal.toFixed(2)} &rarr;</span>
          </button>
        </div>
      )}

      {/* Bottom Tab Bar (Menú, Ofertas, Órdenes, Perfil) */}
      <nav
        aria-label="Navegación principal móvil"
        style={{
          position: 'fixed',
          bottom: 0,
          left: '50%',
          transform: 'translateX(-50%)',
          width: '100%',
          maxWidth: '480px',
          height: '66px',
          background: 'rgba(255, 255, 255, 0.96)',
          backdropFilter: 'blur(12px)',
          borderTop: '1px solid var(--border)',
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          zIndex: 45,
          paddingBottom: 'env(safe-area-inset-bottom)'
        }}
      >
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              style={{
                border: 'none',
                background: 'transparent',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '2px',
                cursor: 'pointer',
                color: isActive ? 'var(--primary)' : 'var(--text-soft)',
                fontWeight: isActive ? 800 : 600,
                position: 'relative'
              }}
            >
              {isActive && (
                <span
                  style={{
                    position: 'absolute',
                    top: 0,
                    width: '32px',
                    height: '3px',
                    borderBottomLeftRadius: '4px',
                    borderBottomRightRadius: '4px',
                    background: 'var(--primary)'
                  }}
                />
              )}
              <span style={{ fontSize: '1.15rem', lineHeight: 1 }}>{tab.icon}</span>
              <span style={{ fontSize: '0.72rem' }}>{tab.label}</span>
              {tab.id === 'ordenes' && orders.some((o) => o.status !== 'Entregada') && (
                <span
                  style={{
                    position: 'absolute',
                    top: '8px',
                    right: '24%',
                    width: '8px',
                    height: '8px',
                    borderRadius: '9999px',
                    background: 'var(--primary)'
                  }}
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Cart & Checkout Drawer */}
      <CartDrawer
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        cart={cart}
        onUpdateQty={handleUpdateQty}
        promoCode={promoCode}
        onApplyPromo={handleApplyPromo}
        profile={profile}
        onSubmitOrder={handleSubmitOrder}
        submitting={submitting}
      />
    </div>
  );
}
