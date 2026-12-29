import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// In-memory cache for Serverless resilience
let memoryDB = null;

function getDBPath() {
  const candidates = [
    path.join(__dirname, '..', 'data', 'db.json'),
    path.join(process.cwd(), 'data', 'db.json'),
    path.join(__dirname, 'data', 'db.json')
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

function getDB() {
  if (memoryDB) return memoryDB;
  try {
    const dbPath = getDBPath();
    const raw = fs.readFileSync(dbPath, 'utf8');
    memoryDB = JSON.parse(raw);
  } catch (err) {
    console.error('Error loading db.json:', err);
    memoryDB = { products: [], orders: [], inquiries: [] };
  }
  return memoryDB;
}

function saveDB(data) {
  memoryDB = data;
  try {
    const dbPath = getDBPath();
    fs.writeFileSync(dbPath, JSON.stringify(data, null, 2), 'utf8');
  } catch (e) {
    // Read-only filesystem in serverless environments (e.g. AWS Lambda / Vercel Edge)
  }
}

// Helper to extract JSON body
async function getRequestBody(req) {
  if (req.body) {
    return typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  }
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        resolve({});
      }
    });
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  // CORS Configuration
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url, `https://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  // 1. GET /api/products
  if (pathname === '/api/products' && req.method === 'GET') {
    const db = getDB();
    let result = db.products || [];

    const category = parsedUrl.searchParams.get('category');
    const brand = parsedUrl.searchParams.get('brand');
    const batteryType = parsedUrl.searchParams.get('batteryType');
    const search = parsedUrl.searchParams.get('search');

    if (category && category !== 'all') {
      result = result.filter(p => p.category.toLowerCase().includes(category.toLowerCase()));
    }
    if (brand && brand !== 'all') {
      result = result.filter(p => p.brand.toLowerCase() === brand.toLowerCase());
    }
    if (batteryType && batteryType !== 'all') {
      result = result.filter(p => p.batteryType.toLowerCase() === batteryType.toLowerCase());
    }
    if (search) {
      result = result.filter(p => 
        p.title.toLowerCase().includes(search.toLowerCase()) || 
        p.brand.toLowerCase().includes(search.toLowerCase())
      );
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
    return;
  }

  // 2. POST /api/products
  if (pathname === '/api/products' && req.method === 'POST') {
    const newProduct = await getRequestBody(req);
    newProduct.id = newProduct.id || `qe-p${Date.now()}`;
    const db = getDB();
    if (!db.products) db.products = [];
    db.products.unshift(newProduct);
    saveDB(db);

    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, product: newProduct }));
    return;
  }

  // 3. PUT /api/products/:id
  if (pathname.startsWith('/api/products/') && req.method === 'PUT') {
    const id = pathname.replace('/api/products/', '');
    const updates = await getRequestBody(req);
    const db = getDB();
    const index = (db.products || []).findIndex(p => p.id === id);
    if (index === -1) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Product not found' }));
      return;
    }
    db.products[index] = { ...db.products[index], ...updates };
    saveDB(db);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, product: db.products[index] }));
    return;
  }

  // 4. DELETE /api/products/:id
  if (pathname.startsWith('/api/products/') && req.method === 'DELETE') {
    const id = pathname.replace('/api/products/', '');
    const db = getDB();
    db.products = (db.products || []).filter(p => p.id !== id);
    saveDB(db);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true }));
    return;
  }

  // 5. GET /api/orders
  if (pathname === '/api/orders' && req.method === 'GET') {
    const db = getDB();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(db.orders || []));
    return;
  }

  // 6. POST /api/orders
  if (pathname === '/api/orders' && req.method === 'POST') {
    const orderData = await getRequestBody(req);
    const db = getDB();
    const newOrder = {
      id: `#QE-${Math.floor(10000 + Math.random() * 90000)}`,
      customer: orderData.customer,
      phone: orderData.phone,
      city: orderData.city,
      address: orderData.address,
      amount: orderData.amount,
      status: 'Pending',
      date: 'Just Now',
      items: orderData.items,
      itemsDetail: orderData.itemsDetail || [],
      paymentMethod: orderData.paymentMethod || 'Cash on Delivery (COD)'
    };
    if (!db.orders) db.orders = [];
    db.orders.unshift(newOrder);
    saveDB(db);

    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, order: newOrder }));
    return;
  }

  // 7. PUT /api/orders/:id/status
  if (pathname.startsWith('/api/orders/') && pathname.endsWith('/status') && req.method === 'PUT') {
    const parts = pathname.split('/');
    const orderId = decodeURIComponent(parts[3]);
    const { status } = await getRequestBody(req);
    const db = getDB();
    const order = (db.orders || []).find(o => o.id === orderId);
    if (order) {
      order.status = status;
      saveDB(db);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, order }));
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Order not found' }));
    }
    return;
  }

  // 8. GET /api/track/:orderId
  if (pathname.startsWith('/api/track/') && req.method === 'GET') {
    const orderId = decodeURIComponent(pathname.replace('/api/track/', ''));
    const db = getDB();
    const order = (db.orders || []).find(o => 
      o.id.toLowerCase() === orderId.toLowerCase() || 
      o.id.replace('#', '').toLowerCase() === orderId.replace('#', '').toLowerCase()
    );
    if (order) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, order }));
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: 'Order not found. Please check Order ID format (e.g. #QE-10248).' }));
    }
    return;
  }

  // 9. POST /api/contact
  if (pathname === '/api/contact' && req.method === 'POST') {
    const inquiry = await getRequestBody(req);
    inquiry.id = `inq-${Date.now()}`;
    inquiry.date = 'Just Now';
    const db = getDB();
    if (!db.inquiries) db.inquiries = [];
    db.inquiries.unshift(inquiry);
    saveDB(db);

    res.writeHead(201, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, inquiry }));
    return;
  }

  // 10. GET /api/stats
  if (pathname === '/api/stats' && req.method === 'GET') {
    const db = getDB();
    const totalRevenue = (db.orders || []).reduce((sum, o) => sum + (o.amount || 0), 0);
    const stats = {
      totalOrders: (db.orders || []).length + 1248,
      totalCustomers: 8750 + Math.floor((db.orders || []).length * 1.5),
      totalRevenue: 562840 + totalRevenue,
      totalProducts: (db.products || []).length
    };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(stats));
    return;
  }

  // 11. GET /api/settings
  if (pathname === '/api/settings' && req.method === 'GET') {
    const db = getDB();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(db.settings || {}));
    return;
  }

  // 12. PUT /api/settings
  if (pathname === '/api/settings' && req.method === 'PUT') {
    const updates = await getRequestBody(req);
    const db = getDB();
    db.settings = { ...(db.settings || {}), ...updates };
    saveDB(db);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, settings: db.settings }));
    return;
  }

  // Default fallback for unmatched /api routes
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: `API route ${pathname} not found` }));
}
