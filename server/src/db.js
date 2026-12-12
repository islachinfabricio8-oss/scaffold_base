const mysql = require('mysql2/promise');

const INITIAL_PRODUCTS = [
  {
    id: 1,
    name: 'Rey de las Burgers',
    category: 'Edición Real',
    specialty_level: 'Edición Real',
    price: 14.99,
    stock: 42,
    sold_count: 184,
    calories: 890,
    prep_time: '12 min',
    rating: 4.9,
    ingredients: 'Doble carne 100% Angus a la parrilla, queso cheddar añejo 12 meses, panceta ahumada crocante, cebolla caramelizada al bourbon, salsa secreta Real y pan brioche sellado con mantequilla.',
    image: 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=700&auto=format&fit=crop&q=80',
    description: 'Nuestra obra maestra insignia: doble Angus flameada a la leña de roble, cheddar añejo fundido, panceta crocante y reducción al bourbon.'
  },
  {
    id: 2,
    name: 'Burger Real Clásica',
    category: 'Clásicas',
    specialty_level: 'Clásica',
    price: 10.50,
    stock: 65,
    sold_count: 246,
    calories: 640,
    prep_time: '8 min',
    rating: 4.8,
    ingredients: 'Medallón de res Angus 160g, queso americano fundido, lechuga romana fresca, tomate maduro, pepinillos artesanales, cebolla morada y aderezo Rapid Clásico.',
    image: 'https://images.unsplash.com/photo-1586190848861-99aa4a171e90?w=700&auto=format&fit=crop&q=80',
    description: 'La receta tradicional elevada a estándar gourmet: carne jugosa sellada a la plancha, doble queso americano y vegetales crujientes del día.'
  },
  {
    id: 3,
    name: 'Burger Real Doble',
    category: 'Edición Real',
    specialty_level: 'Doble Premium',
    price: 13.99,
    stock: 38,
    sold_count: 162,
    calories: 860,
    prep_time: '10 min',
    rating: 4.9,
    ingredients: 'Doble medallón smash Angus (300g), doble lámina de cheddar dorado, pepinillos dulces, cebolla crujiente, mostaza Dijon y salsa imperial.',
    image: 'https://images.unsplash.com/photo-1550547660-d9450f859349?w=700&auto=format&fit=crop&q=80',
    description: 'Doble medallón smash con costra caramelizada perfecta, doble cheddar dorado y nuestra inconfundible emulsión imperial.'
  },
  {
    id: 4,
    name: 'Burger Doble Especial',
    category: 'Especiales',
    specialty_level: 'Chef Especial',
    price: 15.50,
    stock: 30,
    sold_count: 139,
    calories: 920,
    prep_time: '12 min',
    rating: 4.9,
    ingredients: 'Doble carne madurada 21 días, queso provolone ahumado, aros de cebolla crujientes, jalapeños confitados, alioli de ajo negro y brioche tostado.',
    image: 'https://images.unsplash.com/photo-1553979459-d2229ba7433b?w=700&auto=format&fit=crop&q=80',
    description: 'Combinación audaz de carne madurada doble, provolone ahumado, aros crujientes y alioli de ajo negro preparado en cocina.'
  },
  {
    id: 5,
    name: 'Clásica Americana Rapid',
    category: 'Clásicas',
    specialty_level: 'Clásica',
    price: 8.99,
    stock: 74,
    sold_count: 295,
    calories: 590,
    prep_time: '7 min',
    rating: 4.7,
    ingredients: 'Carne smash 140g, queso cheddar suave, cebolla picada fresca, ketchup orgánico, mostaza amarilla y pan de papa esponjoso.',
    image: 'https://images.unsplash.com/photo-1571091718767-18b5b1457add?w=700&auto=format&fit=crop&q=80',
    description: 'Rápida, honesta y adictiva: el bocado clásico de diner americano en pan de papa tibio listo en tiempo récord.'
  },
  {
    id: 6,
    name: 'Smash Crispy Cheddar',
    category: 'Clásicas',
    specialty_level: 'Clásica',
    price: 9.99,
    stock: 54,
    sold_count: 198,
    calories: 670,
    prep_time: '8 min',
    rating: 4.8,
    ingredients: 'Medallón smash con bordes ultra crujientes, salsa tibia de cheddar fundido, cebolla crispy, pepinillos y pan brioche.',
    image: 'https://images.unsplash.com/photo-1594212699903-ec8a3eca50f5?w=700&auto=format&fit=crop&q=80',
    description: 'Técnica smash de alta temperatura que sella los jugos con bordes crocantes y baño generoso de cheddar fundido.'
  },
  {
    id: 7,
    name: 'BBQ Bacon Smokehouse',
    category: 'Especiales',
    specialty_level: 'Doble Premium',
    price: 13.50,
    stock: 36,
    sold_count: 148,
    calories: 840,
    prep_time: '11 min',
    rating: 4.8,
    ingredients: 'Carne a la parrilla 180g, triple tira de tocino ahumado en nogal, queso Monterey Jack, aros dorados y salsa BBQ artesanal de miel.',
    image: 'https://images.unsplash.com/photo-1565299507177-b0ac66763828?w=700&auto=format&fit=crop&q=80',
    description: 'Notas intensas de humo de nogal, tocino glaseado y salsa barbacoa casera ligeramente dulce y especiada.'
  },
  {
    id: 8,
    name: 'Pollo Royal Crunch',
    category: 'Especiales',
    specialty_level: 'Chef Especial',
    price: 11.99,
    stock: 44,
    sold_count: 127,
    calories: 690,
    prep_time: '9 min',
    rating: 4.8,
    ingredients: 'Pechuga de pollo marinada 24h en buttermilk y 11 especias, coleslaw fresca con manzana verde, pepinillos y miel-mostaza.',
    image: 'https://images.unsplash.com/photo-1625813506062-0aeb1d7a094b?w=700&auto=format&fit=crop&q=80',
    description: 'Crujido dorado por fuera y ternura jugosa por dentro, balanceada con ensalada coleslaw fresca y miel-mostaza.'
  },
  {
    id: 9,
    name: 'Truffle Black Angus',
    category: 'Edición Real',
    specialty_level: 'Edición Real',
    price: 16.50,
    stock: 22,
    sold_count: 94,
    calories: 810,
    prep_time: '13 min',
    rating: 4.9,
    ingredients: 'Black Angus 200g, queso gruyère suizo derretido, champiñones portobello salteados, rúgula baby, mayonesa de trufa negra y brioche artesanal.',
    image: 'https://images.unsplash.com/photo-1572802419224-296b0aeee0d9?w=700&auto=format&fit=crop&q=80',
    description: 'Alta cocina en formato rápido: aroma de trufa negra, portobellos salteados y queso gruyère fundido sobre Black Angus.'
  },
  {
    id: 10,
    name: 'Veggie Garden Brioche',
    category: 'Clásicas',
    specialty_level: 'Especial',
    price: 10.99,
    stock: 34,
    sold_count: 82,
    calories: 520,
    prep_time: '9 min',
    rating: 4.7,
    ingredients: 'Medallón artesanal de portobello, garbanzos y quinoa tostada, queso gouda suave, aguacate laminado, brotes frescos y salsa verde.',
    image: 'https://images.unsplash.com/photo-1520072959219-c595dc870360?w=700&auto=format&fit=crop&q=80',
    description: 'Opción 100% vegetariana rica en textura y sabor, con aguacate fresco, queso gouda y pan brioche ligeramente tostado.'
  }
];

const INITIAL_CONSUMERS = [
  {
    id: 'C-101',
    name: 'Sofía Mendoza',
    email: 'sofia.mendoza@rapidclub.io',
    segment: 'VIP Rapid',
    orders_count: 14,
    burgers_consumed: 26,
    total_spent: 348.50,
    favorite_burger: 'Rey de las Burgers',
    avg_frequency: '3.5 / semana',
    last_order_at: '2026-12-12T15:40:00Z'
  },
  {
    id: 'C-102',
    name: 'Mateo Villalobos',
    email: 'mateo.v@empresa.com',
    segment: 'VIP Rapid',
    orders_count: 11,
    burgers_consumed: 19,
    total_spent: 264.80,
    favorite_burger: 'Burger Doble Especial',
    avg_frequency: '2.7 / semana',
    last_order_at: '2026-12-12T13:15:00Z'
  },
  {
    id: 'C-103',
    name: 'Valeria Cruz',
    email: 'valeria.cruz@mail.com',
    segment: 'Frecuente',
    orders_count: 7,
    burgers_consumed: 12,
    total_spent: 152.40,
    favorite_burger: 'Burger Real Doble',
    avg_frequency: '1.8 / semana',
    last_order_at: '2026-12-11T20:10:00Z'
  },
  {
    id: 'C-104',
    name: 'Andrés Salgado',
    email: 'andres.salgado@mail.com',
    segment: 'Frecuente',
    orders_count: 5,
    burgers_consumed: 9,
    total_spent: 108.90,
    favorite_burger: 'Burger Real Clásica',
    avg_frequency: '1.2 / semana',
    last_order_at: '2026-12-11T14:22:00Z'
  },
  {
    id: 'C-105',
    name: 'Camila Paredes',
    email: 'camila.p@mail.com',
    segment: 'Ocasional',
    orders_count: 3,
    burgers_consumed: 4,
    total_spent: 47.46,
    favorite_burger: 'Pollo Royal Crunch',
    avg_frequency: '2 / mes',
    last_order_at: '2026-12-10T19:05:00Z'
  },
  {
    id: 'C-106',
    name: 'Diego Navarro',
    email: 'diego.navarro@mail.com',
    segment: 'Nuevo',
    orders_count: 1,
    burgers_consumed: 2,
    total_spent: 25.49,
    favorite_burger: 'Clásica Americana Rapid',
    avg_frequency: '1ra compra',
    last_order_at: '2026-12-12T11:50:00Z'
  }
];

const INITIAL_ORDERS = [
  {
    id: 'ORD-8421',
    customerName: 'Sofía Mendoza',
    channel: 'PWA Mobile',
    status: 'Entregada',
    paymentMethod: 'Tarjeta •••• 4821',
    items: [
      { productId: 1, name: 'Rey de las Burgers', qty: 1, price: 14.99 },
      { productId: 2, name: 'Burger Real Clásica', qty: 1, price: 10.50 }
    ],
    subtotal: 25.49,
    discount: 0,
    total: 25.49,
    address: 'Av. Reforma 245, Piso 4',
    createdAt: '2026-12-12T15:40:00Z'
  },
  {
    id: 'ORD-8420',
    customerName: 'Mateo Villalobos',
    channel: 'PWA Mobile',
    status: 'En Camino',
    paymentMethod: 'Apple Pay',
    items: [
      { productId: 4, name: 'Burger Doble Especial', qty: 2, price: 15.50 }
    ],
    subtotal: 31.00,
    discount: 6.20,
    total: 24.80,
    address: 'Calle Roble 118, Zona Centro',
    createdAt: '2026-12-12T16:45:00Z'
  }
];

let inMemoryProducts = INITIAL_PRODUCTS.map((p) => ({ ...p }));
let inMemoryConsumers = INITIAL_CONSUMERS.map((c) => ({ ...c }));
let inMemoryOrders = INITIAL_ORDERS.map((o) => ({ ...o, items: [...o.items] }));

let pool = null;
let isConnectedToMySQL = false;
let lastDbError = null;

function computeSegment(burgersConsumed) {
  if (burgersConsumed >= 15) return 'VIP Rapid';
  if (burgersConsumed >= 6) return 'Frecuente';
  if (burgersConsumed >= 3) return 'Ocasional';
  return 'Nuevo';
}

async function ensureTables(connection) {
  await connection.query(`
    CREATE TABLE IF NOT EXISTS products (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      category VARCHAR(100) NOT NULL,
      specialty_level VARCHAR(100) NOT NULL DEFAULT 'Clásica',
      price DECIMAL(10,2) NOT NULL,
      stock INT NOT NULL DEFAULT 0,
      sold_count INT NOT NULL DEFAULT 0,
      calories INT NOT NULL DEFAULT 650,
      prep_time VARCHAR(50) DEFAULT '10 min',
      rating DECIMAL(3,1) DEFAULT 4.8,
      ingredients TEXT,
      image VARCHAR(500),
      description TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const [rows] = await connection.query('SELECT COUNT(*) as count FROM products');
  if (rows[0].count === 0) {
    console.log('🌱 [DB] Inicializando catálogo Hamburger Rapid en MySQL (10 variantes)...');
    for (const p of INITIAL_PRODUCTS) {
      await connection.query(
        `INSERT INTO products (name, category, specialty_level, price, stock, sold_count, calories, prep_time, rating, ingredients, image, description)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          p.name,
          p.category,
          p.specialty_level,
          p.price,
          p.stock,
          p.sold_count,
          p.calories,
          p.prep_time,
          p.rating,
          p.ingredients,
          p.image,
          p.description
        ]
      );
    }
  }
}

async function initDB() {
  const databaseUrl = process.env.DATABASE_URL || process.env.MYSQL_URL;
  const host = process.env.DB_HOST || process.env.MYSQL_HOST;
  const user = process.env.DB_USER || process.env.MYSQL_USER || 'root';
  const password = process.env.DB_PASSWORD || process.env.MYSQL_PASSWORD || '';
  const database = process.env.DB_NAME || process.env.MYSQL_DATABASE || 'demo';
  const port = parseInt(process.env.DB_PORT || '3306', 10);

  if (!databaseUrl && !host) {
    lastDbError = 'Variables DB_HOST ni DATABASE_URL configuradas en el entorno.';
    console.log(`ℹ️ [DB] ${lastDbError} Operando en modo In-Memory para Hamburger Rapid.`);
    return;
  }

  try {
    if (databaseUrl) {
      console.log('🔄 [DB] Intentando conectar a MySQL vía DATABASE_URL...');
      pool = mysql.createPool(databaseUrl);
    } else {
      console.log(`🔄 [DB] Intentando conectar a MySQL en ${host}:${port} con usuario "${user}" a la BD "${database}"...`);
      pool = mysql.createPool({
        host,
        user,
        password,
        database,
        port,
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0,
        connectTimeout: 8000
      });
    }

    const connection = await pool.getConnection();
    console.log(`✅ [DB] Conectado exitosamente a MySQL (${host || 'URL'} - BD: ${database})`);
    await ensureTables(connection);
    connection.release();
    isConnectedToMySQL = true;
    lastDbError = null;
  } catch (error) {
    console.warn(`⚠️ [DB] Conexión directa falló: ${error.message}. Escaneando red interna...`);
    try {
      const candidates = [];
      for (let i = 2; i <= 30; i++) candidates.push(`172.18.0.${i}`);
      for (let i = 1; i <= 254; i++) candidates.push(`10.0.1.${i}`);
      candidates.push('172.18.0.1', '172.17.0.1');

      const net = require('net');
      const check = (ip) => new Promise((resolve) => {
        const s = new net.Socket();
        s.setTimeout(250);
        s.once('connect', () => { s.destroy(); resolve(ip); });
        s.once('timeout', () => { s.destroy(); resolve(null); });
        s.once('error', () => { resolve(null); });
        s.connect(3306, ip);
      });

      const found = (await Promise.all(candidates.map(check))).filter(Boolean);
      if (found.length > 0) {
        const discoveredIp = found[0];
        console.log(`🎯 [DB Discovery] ¡MySQL encontrado automáticamente en IP ${discoveredIp}! Conectando...`);
        pool = mysql.createPool({
          host: discoveredIp,
          user,
          password,
          database,
          port: 3306,
          waitForConnections: true,
          connectionLimit: 10,
          connectTimeout: 5000
        });
        const conn = await pool.getConnection();
        console.log(`✅ [DB] Conectado exitosamente a MySQL en ${discoveredIp}`);
        await ensureTables(conn);
        conn.release();
        isConnectedToMySQL = true;
        lastDbError = null;
        return;
      }
    } catch (discoveryErr) {
      console.warn('Error en escaneo de red:', discoveryErr.message);
    }

    lastDbError = error.message;
    console.warn(`⚠️ [DB] No se pudo conectar a MySQL: ${error.message}. Operando en modo In-Memory.`);
    isConnectedToMySQL = false;
  }
}

async function getProducts() {
  if (!isConnectedToMySQL && (process.env.DB_HOST || process.env.DATABASE_URL)) {
    await initDB();
  }

  if (isConnectedToMySQL && pool) {
    try {
      const [rows] = await pool.query('SELECT * FROM products ORDER BY id ASC');
      return rows.map((row) => ({
        ...row,
        price: Number(row.price),
        rating: Number(row.rating || 4.8),
        sold_count: Number(row.sold_count || 0)
      }));
    } catch (err) {
      console.error('Error consultando MySQL, recurriendo a memoria temporal:', err.message);
      lastDbError = err.message;
    }
  }
  return inMemoryProducts;
}

async function addProduct({
  name,
  category,
  specialty_level,
  price,
  stock,
  image,
  description,
  calories,
  prep_time,
  ingredients
}) {
  if (!isConnectedToMySQL && (process.env.DB_HOST || process.env.DATABASE_URL)) {
    await initDB();
  }

  const parsedPrice = parseFloat(price) || 0;
  const parsedStock = parseInt(stock, 10) || 0;
  const parsedCalories = parseInt(calories, 10) || 680;
  const level = specialty_level || 'Especial';
  const prep = prep_time || '10 min';
  const defaultImg = 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=700&auto=format&fit=crop&q=80';

  if (isConnectedToMySQL && pool) {
    try {
      const [result] = await pool.query(
        `INSERT INTO products (name, category, specialty_level, price, stock, sold_count, calories, prep_time, rating, ingredients, image, description)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, 4.8, ?, ?, ?)`,
        [
          name,
          category || 'Especiales',
          level,
          parsedPrice,
          parsedStock,
          parsedCalories,
          prep,
          ingredients || description || 'Carne Angus a la parrilla, queso fundido y pan brioche.',
          image || defaultImg,
          description || 'Nueva variante gourmet de Hamburger Rapid.'
        ]
      );
      return {
        id: result.insertId,
        name,
        category: category || 'Especiales',
        specialty_level: level,
        price: parsedPrice,
        stock: parsedStock,
        sold_count: 0,
        calories: parsedCalories,
        prep_time: prep,
        rating: 4.8,
        ingredients: ingredients || description || '',
        image: image || defaultImg,
        description: description || ''
      };
    } catch (err) {
      console.warn('Fallback a memoria en addProduct:', err.message);
    }
  }

  const newProduct = {
    id: Date.now(),
    name,
    category: category || 'Especiales',
    specialty_level: level,
    price: parsedPrice,
    stock: parsedStock,
    sold_count: 0,
    calories: parsedCalories,
    prep_time: prep,
    rating: 4.8,
    ingredients: ingredients || 'Carne 100% Angus, queso artesanal y pan brioche.',
    image: image || defaultImg,
    description: description || 'Nueva variante agregada desde el Panel Administrativo.'
  };
  inMemoryProducts.unshift(newProduct);
  return newProduct;
}

async function deleteProduct(id) {
  const numId = parseInt(id, 10);
  if (isConnectedToMySQL && pool) {
    try {
      await pool.query('DELETE FROM products WHERE id = ?', [numId]);
      return true;
    } catch (err) {
      console.warn('Fallback a memoria en deleteProduct:', err.message);
    }
  }
  inMemoryProducts = inMemoryProducts.filter((p) => p.id !== numId);
  return true;
}

async function resetProducts() {
  if (isConnectedToMySQL && pool) {
    try {
      await pool.query('TRUNCATE TABLE products');
      for (const p of INITIAL_PRODUCTS) {
        await pool.query(
          `INSERT INTO products (name, category, specialty_level, price, stock, sold_count, calories, prep_time, rating, ingredients, image, description)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            p.name,
            p.category,
            p.specialty_level,
            p.price,
            p.stock,
            p.sold_count,
            p.calories,
            p.prep_time,
            p.rating,
            p.ingredients,
            p.image,
            p.description
          ]
        );
      }
    } catch (err) {
      console.warn('Error reseteando MySQL:', err.message);
    }
  }
  inMemoryProducts = INITIAL_PRODUCTS.map((p) => ({ ...p }));
  inMemoryConsumers = INITIAL_CONSUMERS.map((c) => ({ ...c }));
  inMemoryOrders = INITIAL_ORDERS.map((o) => ({ ...o, items: [...o.items] }));
}

function getOrders() {
  return inMemoryOrders;
}

async function createOrder({ customerName, customerEmail, items, paymentMethod, address, promoCode, discount = 0 }) {
  const safeItems = Array.isArray(items) ? items : [];
  const subtotal = safeItems.reduce((sum, item) => sum + (Number(item.price) * Number(item.qty || 1)), 0);
  const safeDiscount = Math.min(subtotal, Math.max(0, Number(discount) || 0));
  const total = Number((subtotal - safeDiscount).toFixed(2));
  const totalBurgers = safeItems.reduce((sum, item) => sum + Number(item.qty || 1), 0);

  // Update product stock & sold count
  for (const item of safeItems) {
    const pid = Number(item.productId || item.id);
    const qty = Number(item.qty || 1);
    const memProduct = inMemoryProducts.find((p) => p.id === pid || p.name === item.name);
    if (memProduct) {
      memProduct.stock = Math.max(0, memProduct.stock - qty);
      memProduct.sold_count = (memProduct.sold_count || 0) + qty;
    }
    if (isConnectedToMySQL && pool && !Number.isNaN(pid)) {
      try {
        await pool.query(
          'UPDATE products SET stock = GREATEST(0, stock - ?), sold_count = sold_count + ? WHERE id = ?',
          [qty, qty, pid]
        );
      } catch (err) {
        console.warn('No se pudo actualizar stock en MySQL:', err.message);
      }
    }
  }

  // Update or create consumer record
  const cleanName = (customerName || 'Cliente Rapid').trim();
  const existingConsumer = inMemoryConsumers.find(
    (c) => c.name.toLowerCase() === cleanName.toLowerCase() || (customerEmail && c.email.toLowerCase() === customerEmail.toLowerCase())
  );
  const favoriteItem = safeItems[0]?.name || 'Rey de las Burgers';
  const nowIso = new Date().toISOString();

  if (existingConsumer) {
    existingConsumer.orders_count += 1;
    existingConsumer.burgers_consumed += totalBurgers;
    existingConsumer.total_spent = Number((existingConsumer.total_spent + total).toFixed(2));
    existingConsumer.favorite_burger = favoriteItem;
    existingConsumer.last_order_at = nowIso;
    existingConsumer.segment = computeSegment(existingConsumer.burgers_consumed);
  } else {
    inMemoryConsumers.unshift({
      id: `C-${Math.floor(200 + Math.random() * 799)}`,
      name: cleanName,
      email: customerEmail || `${cleanName.toLowerCase().replace(/\s+/g, '.')}@rapidclub.io`,
      segment: computeSegment(totalBurgers),
      orders_count: 1,
      burgers_consumed: totalBurgers,
      total_spent: total,
      favorite_burger: favoriteItem,
      avg_frequency: '1ra compra',
      last_order_at: nowIso
    });
  }

  const order = {
    id: `ORD-${Math.floor(8500 + Math.random() * 1400)}`,
    customerName: cleanName,
    channel: 'PWA Mobile',
    status: 'Recibida',
    paymentMethod: paymentMethod || 'Tarjeta •••• 4821',
    promoCode: promoCode || null,
    items: safeItems.map((i) => ({
      productId: i.productId || i.id,
      name: i.name,
      qty: Number(i.qty || 1),
      price: Number(i.price)
    })),
    subtotal: Number(subtotal.toFixed(2)),
    discount: Number(safeDiscount.toFixed(2)),
    total,
    address: address || 'Av. Reforma 245, Piso 4',
    createdAt: nowIso
  };

  inMemoryOrders.unshift(order);
  return order;
}

function updateOrderStatus(orderId, status) {
  const order = inMemoryOrders.find((o) => o.id === orderId);
  if (!order) return null;
  order.status = status;
  return order;
}

async function getMetrics() {
  const products = await getProducts();
  const totalSold = products.reduce((sum, p) => sum + Number(p.sold_count || 0), 0);
  const estimatedRevenue = products.reduce(
    (sum, p) => sum + Number(p.sold_count || 0) * Number(p.price || 0),
    0
  );
  const totalStock = products.reduce((sum, p) => sum + Number(p.stock || 0), 0);
  const lowStockCount = products.filter((p) => Number(p.stock) <= 25).length;

  const totalOrders = inMemoryConsumers.reduce((sum, c) => sum + c.orders_count, 0);
  const totalSpentByConsumers = inMemoryConsumers.reduce((sum, c) => sum + c.total_spent, 0);
  const avgTicket = totalOrders > 0 ? totalSpentByConsumers / totalOrders : 0;

  const segmentsMap = {
    'VIP Rapid': { label: 'VIP Rapid (15+ burgers)', count: 0, burgers: 0, spent: 0, color: '#D94E1F' },
    'Frecuente': { label: 'Frecuentes (6-14 burgers)', count: 0, burgers: 0, spent: 0, color: '#C98A2C' },
    'Ocasional': { label: 'Ocasionales (3-5 burgers)', count: 0, burgers: 0, spent: 0, color: '#2563EB' },
    'Nuevo': { label: 'Nuevos (1-2 burgers)', count: 0, burgers: 0, spent: 0, color: '#15803D' }
  };

  for (const c of inMemoryConsumers) {
    const bucket = segmentsMap[c.segment] || segmentsMap['Nuevo'];
    bucket.count += 1;
    bucket.burgers += c.burgers_consumed;
    bucket.spent = Number((bucket.spent + c.total_spent).toFixed(2));
  }

  const totalConsumers = inMemoryConsumers.length || 1;
  const consumptionSegments = Object.entries(segmentsMap).map(([key, val]) => ({
    key,
    ...val,
    sharePct: Math.round((val.count / totalConsumers) * 100)
  }));

  const topBurgers = [...products]
    .sort((a, b) => Number(b.sold_count || 0) - Number(a.sold_count || 0))
    .slice(0, 6)
    .map((p) => ({
      id: p.id,
      name: p.name,
      specialty_level: p.specialty_level || 'Clásica',
      sold_count: Number(p.sold_count || 0),
      revenue: Number((Number(p.sold_count || 0) * Number(p.price || 0)).toFixed(2))
    }));

  return {
    summary: {
      totalBurgersAvailable: products.length,
      totalStock,
      lowStockCount,
      totalBurgersSold: totalSold,
      estimatedRevenue: Number(estimatedRevenue.toFixed(2)),
      activeConsumers: inMemoryConsumers.length,
      avgTicket: Number(avgTicket.toFixed(2)),
      recentOrdersCount: inMemoryOrders.length
    },
    consumptionSegments,
    consumers: [...inMemoryConsumers].sort((a, b) => b.burgers_consumed - a.burgers_consumed),
    topBurgers,
    recentOrders: inMemoryOrders.slice(0, 10),
    database: getDbStatus()
  };
}

function getDbStatus() {
  return {
    mode: isConnectedToMySQL ? 'mysql' : 'in-memory',
    connected: isConnectedToMySQL,
    host: process.env.DB_HOST || (process.env.DATABASE_URL ? 'via-database-url' : 'localhost (in-memory)'),
    database: process.env.DB_NAME || 'hamburger_rapid',
    user: process.env.DB_USER || 'rapid_admin',
    error: lastDbError
  };
}

module.exports = {
  initDB,
  getProducts,
  addProduct,
  deleteProduct,
  resetProducts,
  getOrders,
  createOrder,
  updateOrderStatus,
  getMetrics,
  getDbStatus
};
