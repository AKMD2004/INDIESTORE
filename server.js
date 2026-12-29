require('dotenv').config();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const payments = require('./payments');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const JWT_SECRET = process.env.JWT_SECRET || '';
const ADMIN_API_KEY = process.env.ADMIN_API_KEY || '';
const frontendDir = process.env.FRONTEND_DIR
  ? path.resolve(process.env.FRONTEND_DIR)
  : path.resolve(__dirname, 'public');

if (!JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('JWT_SECRET must be configured in production.');
}
if (!JWT_SECRET) {
  console.warn('[auth] JWT_SECRET is unset; using a development-only secret.');
}
const signingSecret = JWT_SECRET || 'indiestore-development-only-change-this-secret-before-deployment';
const PAYMENT_PROVIDER = payments.validateConfiguration();
const db = require('./db');
if (process.env.ADMIN_EMAIL) {
  db.prepare("UPDATE users SET role = 'Yönetici' WHERE LOWER(email) = LOWER(?)").run(process.env.ADMIN_EMAIL.trim());
}

const ALLOWED_ROLES = ['Oyuncu', 'Geliştirici', 'Yönetici'];
const ROLE_ALIAS_MAP = {
  user: 'Oyuncu',
  player: 'Oyuncu',
  oyuncu: 'Oyuncu',
  developer: 'Geliştirici',
  dev: 'Geliştirici',
  geliştirici: 'Geliştirici',
  admin: 'Yönetici',
  yönetici: 'Yönetici'
};

function normalizeRole(role) {
  if (typeof role !== 'string') return 'Oyuncu';
  const trimmed = role.trim();
  if (ALLOWED_ROLES.includes(trimmed)) return trimmed;
  return ROLE_ALIAS_MAP[trimmed.toLowerCase()] || 'Oyuncu';
}

function asyncRoute(handler) {
  return function wrappedRoute(req, res, next) {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.indexOf('Bearer ') === 0
    ? authHeader.slice(7).trim()
    : '';
  if (!token) return res.status(401).json({ error: 'Giriş yapmanız gerekiyor.' });

  jwt.verify(token, signingSecret, (error, user) => {
    if (error) return res.status(403).json({ error: 'Geçersiz veya süresi dolmuş oturum.' });
    req.user = user;
    next();
  });
}

function safeKeyMatch(expected, provided) {
  if (!expected || typeof provided !== 'string') return false;
  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);
  return expectedBuffer.length === providedBuffer.length && crypto.timingSafeEqual(expectedBuffer, providedBuffer);
}

function requireAdmin(req, res, next) {
  const providedKey = req.headers['x-admin-key'];
  if (safeKeyMatch(ADMIN_API_KEY, providedKey)) return next();
  const user = db.prepare('SELECT role FROM users WHERE id = ?').get(req.user.id);
  if (user && normalizeRole(user.role) === 'Yönetici') return next();
  return res.status(403).json({ error: 'Yönetici yetkisi gerekiyor.' });
}

function requireVerifiedDeveloper(req, res, next) {
  const user = db.prepare('SELECT role, developer_verified FROM users WHERE id = ?').get(req.user.id);
  if (!user || normalizeRole(user.role) !== 'Geliştirici' || Number(user.developer_verified) !== 1) {
    return res.status(403).json({ error: 'Bu işlem için doğrulanmış geliştirici hesabı gerekiyor.' });
  }
  next();
}

function parseGameId(value) {
  const id = String(value || '').trim();
  if (!id || id.length > 120) return null;
  return /^\d+$/.test(id)
    ? db.prepare('SELECT * FROM games WHERE id = ? AND onay_durumu = 1').get(Number(id))
    : db.prepare('SELECT * FROM games WHERE slug = ? AND onay_durumu = 1').get(id);
}

function gameSummary(row) {
  return {
    id: row.slug || String(row.id),
    dbId: Number(row.id),
    title: row.title,
    developer: row.developer,
    developerVerified: row.developer_verified === undefined ? true : Number(row.developer_verified) === 1,
    category: row.category,
    genre: row.genre || 'MACERA',
    rating: row.rating === null || row.rating === undefined ? null : Number(row.rating),
    isIndie: Boolean(row.is_indie),
    price: Number(row.price),
    image: row.image_url || '',
    imageAlt: row.image_alt || `${row.title} oyun görseli`,
    description: row.description || '',
    stock: Number(row.stock || 0)
  };
}

function getUserKeys(userId, paymentId) {
  const keys = db.prepare(`
    SELECT o.id AS order_id, g.slug AS game_id, g.title, g.developer,
      k.key_code, o.price_paid, o.created_at
    FROM orders o
    JOIN games g ON o.game_id = g.id
    JOIN game_keys k ON o.key_id = k.id
    WHERE o.user_id = ? AND (? IS NULL OR o.payment_id = ?)
    ORDER BY o.created_at DESC, o.id DESC
  `).all(userId, paymentId === undefined ? null : paymentId, paymentId === undefined ? null : paymentId);
  return keys;
}

function markPaymentExpired(paymentId) {
  const release = db.prepare(`
    UPDATE game_keys SET reserved_payment_id = NULL, reserved_until = NULL
    WHERE reserved_payment_id = ? AND is_claimed = 0
  `);
  const expire = db.prepare("UPDATE payments SET status = 'expired' WHERE id = ? AND status = 'pending'");
  return db.transaction(() => {
    release.run(paymentId);
    expire.run(paymentId);
  })();
}

function fulfillPayment(session) {
  const paymentId = Number(session && session.metadata && session.metadata.payment_id);
  if (!Number.isSafeInteger(paymentId) || paymentId < 1) {
    throw new Error('Stripe event does not identify a valid payment.');
  }

  const fulfill = db.transaction(() => {
    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
    if (!payment) throw new Error('Payment record was not found.');
    if (payment.provider !== 'stripe' || payment.provider_session_id !== session.id) {
      throw new Error('Stripe session does not match the pending payment.');
    }
    if (payment.status === 'paid') return;
    if (payment.status !== 'pending') throw new Error('Payment is not in a fulfillable state.');
    if (
      Number(session.amount_total) !== Math.round(Number(payment.amount) * 100) ||
      String(session.currency).toLowerCase() !== String(payment.currency).toLowerCase() ||
      session.payment_status !== 'paid'
    ) {
      throw new Error('Stripe payment amount, currency, or status did not match the order.');
    }

    const items = JSON.parse(payment.items_json);
    const insertOrder = db.prepare(`
      INSERT INTO orders (user_id, game_id, key_id, price_paid, payment_id)
      VALUES (?, ?, ?, ?, ?)
    `);
    const claimKey = db.prepare(`
      UPDATE game_keys
      SET is_claimed = 1, claimed_by = ?, claimed_at = CURRENT_TIMESTAMP,
        reserved_payment_id = NULL, reserved_until = NULL
      WHERE id = ? AND game_id = ? AND is_claimed = 0 AND reserved_payment_id = ?
    `);

    items.forEach((item) => {
      item.keyIds.forEach((keyId) => {
        const result = claimKey.run(payment.user_id, keyId, item.dbId, paymentId);
        if (!result.changes) throw new Error('Reserved game stock is no longer available.');
        insertOrder.run(payment.user_id, item.dbId, keyId, item.price, paymentId);
      });
    });
    db.prepare("UPDATE payments SET status = 'paid' WHERE id = ?").run(paymentId);
  });
  fulfill();
}

app.use(cors({ origin: true, credentials: true }));
app.post('/api/payments/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }), asyncRoute((req, res) => {
  if (payments.providerName() !== 'stripe') {
    return res.status(404).json({ error: 'Stripe payments are not enabled.' });
  }
  let event;
  try {
    event = payments.verifyStripeWebhook(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
  } catch (error) {
    console.error(`[payments] Stripe webhook rejected: ${error.message}`);
    return res.status(400).json({ error: 'Webhook signature verification failed.' });
  }

  if (event.type === 'checkout.session.completed') {
    fulfillPayment(event.data.object);
  } else if (event.type === 'checkout.session.expired') {
    const paymentId = Number(event.data.object.metadata && event.data.object.metadata.payment_id);
    if (Number.isSafeInteger(paymentId) && paymentId > 0) markPaymentExpired(paymentId);
  }
  res.json({ received: true });
}));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'indiestore-backend',
    driver: db.driver,
    paymentProvider: PAYMENT_PROVIDER,
    timestamp: new Date().toISOString()
  });
});

app.post('/api/auth/register', (req, res) => {
  const body = req.body || {};
  const username = String(body.username || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const requestedRole = normalizeRole(body.role);
  if (
    username.length < 2 ||
    username.length > 40 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    password.length < 8 ||
    password.length > 128 ||
    (body.role && !['Oyuncu', 'Geliştirici'].includes(requestedRole))
  ) {
    return res.status(400).json({ error: 'Geçerli kullanıcı adı, e-posta ve 8-128 karakterli şifre girin. Yönetici hesabı oluşturulamaz.' });
  }

  try {
    const role = requestedRole === 'Geliştirici' ? 'Geliştirici' : 'Oyuncu';
    const info = db.prepare(
      'INSERT INTO users (username, email, password_hash, role, developer_verified) VALUES (?, ?, ?, ?, 0)'
    ).run(username, email, bcrypt.hashSync(password, 10), role);
    const user = { id: Number(info.lastInsertRowid), username, email, role, developerVerified: false };
    const token = jwt.sign(user, signingSecret, { expiresIn: '7d' });
    res.status(201).json({ message: role === 'Geliştirici' ? 'Geliştirici başvurunuz alındı; hesap doğrulaması bekleniyor.' : 'Kayıt başarılı.', token, user });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Bu kullanıcı adı veya e-posta zaten kayıtlı.' });
    }
    console.error(`[auth] Registration failed: ${error.message}`);
    res.status(500).json({ error: 'Kayıt sırasında sunucu hatası oluştu.' });
  }
});

app.post('/api/auth/login', (req, res) => {
  const body = req.body || {};
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (!email || !password) return res.status(400).json({ error: 'E-posta ve şifre zorunludur.' });

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'E-posta veya şifre hatalı.' });
  }
  const role = normalizeRole(user.role);
  const payload = {
    id: Number(user.id),
    username: user.username,
    email: user.email,
    role,
    developerVerified: Number(user.developer_verified) === 1
  };
  res.json({ token: jwt.sign(payload, signingSecret, { expiresIn: '7d' }), user: payload });
});

app.get('/api/auth/me', authenticateToken, (req, res) => {
  const user = db.prepare('SELECT id, username, email, role, developer_verified FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
  res.json({
    user: {
      id: Number(user.id),
      username: user.username,
      email: user.email,
      role: normalizeRole(user.role),
      developerVerified: Number(user.developer_verified) === 1
    }
  });
});

app.post('/api/developer/apply', authenticateToken, (req, res) => {
  const user = db.prepare('SELECT role, developer_verified FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'Kullanıcı bulunamadı.' });
  if (normalizeRole(user.role) === 'Yönetici') return res.status(400).json({ error: 'Yönetici hesabı geliştirici başvurusu yapamaz.' });
  if (Number(user.developer_verified) === 1) return res.status(409).json({ error: 'Geliştirici hesabınız zaten doğrulanmış.' });
  db.prepare("UPDATE users SET role = 'Geliştirici', developer_verified = 0 WHERE id = ?").run(req.user.id);
  res.json({ message: 'Geliştirici başvurunuz yönetici onayına gönderildi.' });
});

app.get('/api/games', (req, res) => {
  const category = String(req.query.category || '').trim().toLowerCase();
  const search = String(req.query.search || '').trim();
  let sql = `
    SELECT g.*,
      (SELECT COUNT(*) FROM game_keys k
        WHERE k.game_id = g.id AND k.is_claimed = 0
          AND (k.reserved_until IS NULL OR k.reserved_until <= CURRENT_TIMESTAMP)) AS stock,
      COALESCE(u.developer_verified, 0) AS developer_verified
    FROM games g
    LEFT JOIN users u ON u.id = g.developer_id
    WHERE g.onay_durumu = 1
  `;
  const params = [];
  if (category && category !== 'all' && category !== 'tümü') {
    sql += ' AND LOWER(g.category) = ?';
    params.push(category);
  }
  if (search) {
    sql += ' AND (g.title LIKE ? OR g.developer LIKE ? OR g.description LIKE ? OR g.genre LIKE ?)';
    const query = `%${search}%`;
    params.push(query, query, query, query);
  }
  sql += ' ORDER BY g.id ASC';
  res.json({ games: db.prepare(sql).all(...params).map(gameSummary) });
});

app.get('/api/games/:gameId', (req, res) => {
  const game = parseGameId(req.params.gameId);
  if (!game) return res.status(404).json({ error: 'Oyun bulunamadı.' });
  const score = db.prepare('SELECT AVG(rating) AS rating, COUNT(*) AS review_count FROM reviews WHERE game_id = ? AND is_visible = 1').get(game.id);
  const reviews = db.prepare(`
    SELECT r.id, r.rating, r.feedback, r.created_at, u.username
    FROM reviews r JOIN users u ON u.id = r.user_id
    WHERE r.game_id = ? AND r.is_visible = 1
    ORDER BY r.created_at DESC, r.id DESC LIMIT 50
  `).all(game.id);
  res.json({
    game: Object.assign(gameSummary(game), {
      rating: score.rating === null ? game.rating : Number(score.rating),
      reviewCount: Number(score.review_count),
      minimumRequirements: game.minimum_requirements || '',
      recommendedRequirements: game.recommended_requirements || '',
      reviews
    })
  });
});

app.post('/api/games/:gameId/reviews', authenticateToken, (req, res) => {
  const game = parseGameId(req.params.gameId);
  if (!game) return res.status(404).json({ error: 'Oyun bulunamadı.' });
  const body = req.body || {};
  const rating = Number(body.rating);
  const feedback = typeof body.feedback === 'string' ? body.feedback.trim() : '';
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 || feedback.length < 1 || feedback.length > 1000) {
    return res.status(400).json({ error: 'Puan 1-5 arasında olmalı; yorum 1-1000 karakter içermelidir.' });
  }
  const owned = db.prepare('SELECT 1 FROM orders WHERE user_id = ? AND game_id = ? LIMIT 1').get(req.user.id, game.id);
  if (!owned) return res.status(403).json({ error: 'Yalnızca satın aldığınız oyunları değerlendirebilirsiniz.' });
  try {
    const createReview = db.transaction(() => {
      db.prepare('INSERT INTO reviews (user_id, game_id, rating, feedback) VALUES (?, ?, ?, ?)').run(req.user.id, game.id, rating, feedback);
      db.prepare(`
        UPDATE games SET rating = (
          SELECT AVG(rating) FROM reviews WHERE game_id = ? AND is_visible = 1
        ) WHERE id = ?
      `).run(game.id, game.id);
    });
    createReview();
    res.status(201).json({ message: 'Değerlendirmeniz yayınlandı.' });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Bu oyun için daha önce değerlendirme yaptınız.' });
    }
    throw error;
  }
});

app.post('/api/orders/checkout', authenticateToken, asyncRoute(async (req, res) => {
  const body = req.body || {};
  const inputItems = Array.isArray(body.items)
    ? body.items
    : Array.isArray(body.gameIds)
      ? body.gameIds.map((gameId) => ({ gameId, quantity: 1 }))
      : [];
  if (inputItems.length < 1 || inputItems.length > 20) {
    return res.status(400).json({ error: 'Sepet 1-20 farklı oyun içermelidir.' });
  }
  if (body.currency !== undefined && String(body.currency).toUpperCase() !== 'TRY') {
    return res.status(400).json({ error: 'Yalnızca TRY para birimi desteklenir.' });
  }
  const idempotencyKey = String(req.headers['idempotency-key'] || body.idempotencyKey || '').trim();
  if (!idempotencyKey || idempotencyKey.length > 120) {
    return res.status(400).json({ error: 'Geçerli bir Idempotency-Key başlığı gönderilmelidir.' });
  }

  const requested = [];
  const seenGames = new Set();
  for (const entry of inputItems) {
    const item = entry && typeof entry === 'object' ? entry : { gameId: entry, quantity: 1 };
    const gameId = String(item.gameId || '').trim();
    const quantity = Number(item.quantity);
    if (!gameId || !Number.isInteger(quantity) || quantity < 1 || quantity > 10 || seenGames.has(gameId)) {
      return res.status(400).json({ error: 'Sepet öğeleri geçersiz veya yineleniyor; her oyun için 1-10 adet seçin.' });
    }
    seenGames.add(gameId);
    requested.push({ gameId, quantity });
  }

  const requestHash = crypto.createHash('sha256').update(JSON.stringify({
    items: requested,
    amount: body.amount,
    currency: body.currency === undefined ? 'TRY' : String(body.currency)
  })).digest('hex');
  const provider = payments.providerName();
  const payment = db.transaction(() => {
    const previous = db.prepare('SELECT * FROM payments WHERE user_id = ? AND idempotency_key = ?').get(req.user.id, idempotencyKey);
    if (previous) {
      if (previous.request_hash !== requestHash) {
        throw Object.assign(new Error('Bu Idempotency-Key farklı bir sepet için daha önce kullanıldı.'), { statusCode: 409 });
      }
      if (previous.status === 'paid') {
        return { replay: true, paymentId: Number(previous.id), keys: getUserKeys(req.user.id, Number(previous.id)) };
      }
      if (previous.status === 'pending' && previous.provider === 'stripe' && previous.checkout_url) {
        return {
          replay: true,
          pending: true,
          paymentId: Number(previous.id),
          redirectUrl: previous.checkout_url,
          amount: Number(previous.amount)
        };
      }
      throw Object.assign(new Error('Bu ödeme isteği zaten işleniyor veya tamamlanmadı.'), { statusCode: 409 });
    }

    db.exec(`
      UPDATE game_keys SET reserved_payment_id = NULL, reserved_until = NULL
      WHERE is_claimed = 0 AND reserved_until IS NOT NULL AND reserved_until <= CURRENT_TIMESTAMP;
      UPDATE payments SET status = 'expired'
      WHERE status = 'pending' AND id IN (
        SELECT id FROM payments WHERE created_at <= datetime('now', '-35 minutes')
      );
    `);

    const items = requested.map((item) => {
      const game = /^\d+$/.test(item.gameId)
        ? db.prepare('SELECT * FROM games WHERE (id = ? OR slug = ?) AND onay_durumu = 1').get(Number(item.gameId), item.gameId)
        : db.prepare('SELECT * FROM games WHERE slug = ? AND onay_durumu = 1').get(item.gameId);
      if (!game) throw Object.assign(new Error(`Onaylı oyun bulunamadı (${item.gameId}).`), { statusCode: 400 });
      if (db.prepare('SELECT 1 FROM orders WHERE user_id = ? AND game_id = ? LIMIT 1').get(req.user.id, game.id)) {
        throw Object.assign(new Error(`${game.title} hesabınızda zaten bulunuyor.`), { statusCode: 409 });
      }
      const available = db.prepare(`
        SELECT id FROM game_keys
        WHERE game_id = ? AND is_claimed = 0
          AND (reserved_until IS NULL OR reserved_until <= CURRENT_TIMESTAMP)
        ORDER BY id ASC LIMIT ?
      `).all(game.id, item.quantity);
      if (available.length !== item.quantity) {
        throw Object.assign(new Error(`${game.title} için yeterli stok bulunmuyor.`), { statusCode: 409 });
      }
      return {
        dbId: Number(game.id),
        gameId: game.slug,
        title: game.title,
        quantity: item.quantity,
        price: Number(game.price),
        keyIds: available.map((key) => Number(key.id))
      };
    });
    const amountCents = items.reduce((total, item) => total + Math.round(item.price * 100) * item.quantity, 0);
    const amount = amountCents / 100;
    if (
      !Number.isSafeInteger(amountCents) ||
      amountCents < 0 ||
      (body.amount !== undefined && Math.round(Number(body.amount) * 100) !== amountCents)
    ) {
      throw Object.assign(new Error('Sipariş tutarı geçersiz veya güncel fiyatlarla uyuşmuyor.'), { statusCode: 400 });
    }

    const info = db.prepare(`
      INSERT INTO payments (user_id, provider, amount, currency, items_json, status, idempotency_key, request_hash)
      VALUES (?, ?, ?, 'TRY', ?, 'pending', ?, ?)
    `).run(req.user.id, provider, amount, JSON.stringify(items), idempotencyKey, requestHash);
    const paymentId = Number(info.lastInsertRowid);

    if (provider === 'sandbox') {
      const claim = db.prepare(`
        UPDATE game_keys
        SET is_claimed = 1, claimed_by = ?, claimed_at = CURRENT_TIMESTAMP,
          reserved_payment_id = NULL, reserved_until = NULL
        WHERE id = ? AND game_id = ? AND is_claimed = 0
      `);
      const insertOrder = db.prepare(`
        INSERT INTO orders (user_id, game_id, key_id, price_paid, payment_id)
        VALUES (?, ?, ?, ?, ?)
      `);
      items.forEach((item) => {
        item.keyIds.forEach((keyId) => {
          if (!claim.run(req.user.id, keyId, item.dbId).changes) {
            throw Object.assign(new Error(`${item.title} stok durumu değişti; lütfen tekrar deneyin.`), { statusCode: 409 });
          }
          insertOrder.run(req.user.id, item.dbId, keyId, item.price, paymentId);
        });
      });
      db.prepare("UPDATE payments SET status = 'paid' WHERE id = ?").run(paymentId);
      return { replay: false, paymentId, keys: getUserKeys(req.user.id, paymentId), amount };
    }

    const reserve = db.prepare(`
      UPDATE game_keys SET reserved_payment_id = ?, reserved_until = datetime('now', '+35 minutes')
      WHERE id = ? AND is_claimed = 0
        AND (reserved_until IS NULL OR reserved_until <= CURRENT_TIMESTAMP)
    `);
    items.forEach((item) => {
      item.keyIds.forEach((keyId) => {
        if (!reserve.run(paymentId, keyId).changes) {
          throw Object.assign(new Error(`${item.title} stok durumu değişti; lütfen tekrar deneyin.`), { statusCode: 409 });
        }
      });
    });
    return { replay: false, paymentId, items, amount };
  })();

  if (payment.replay && payment.pending) {
    return res.json({
      message: 'Ödeme oturumunuz devam ediyor.',
      redirectUrl: payment.redirectUrl,
      paymentId: payment.paymentId,
      amount: payment.amount,
      currency: 'TRY',
      mode: 'stripe'
    });
  }
  if (payment.replay) return res.json({ message: 'Bu sipariş daha önce tamamlandı.', keys: payment.keys, paymentId: payment.paymentId });
  if (provider === 'sandbox') {
    return res.json({ message: 'Oyun anahtarlarınız hazır!', keys: payment.keys, paymentId: payment.paymentId, amount: payment.amount, currency: 'TRY', mode: 'sandbox' });
  }

  try {
    const session = await payments.createStripeCheckout({
      id: payment.paymentId,
      userId: req.user.id,
      email: req.user.email,
      items: payment.items
    });
    if (!session.id || !session.url) throw new Error('Stripe Checkout session response is incomplete.');
    db.prepare('UPDATE payments SET provider_session_id = ?, checkout_url = ? WHERE id = ? AND status = ?')
      .run(session.id, session.url, payment.paymentId, 'pending');
    res.json({ message: 'Ödeme sayfasına yönlendiriliyorsunuz.', redirectUrl: session.url, paymentId: payment.paymentId, amount: payment.amount, currency: 'TRY', mode: 'stripe' });
  } catch (error) {
    console.error(`[payments] Stripe checkout creation failed: ${error.message}`);
    db.transaction(() => {
      db.prepare("UPDATE payments SET status = 'failed' WHERE id = ? AND status = 'pending'").run(payment.paymentId);
      db.prepare('UPDATE game_keys SET reserved_payment_id = NULL, reserved_until = NULL WHERE reserved_payment_id = ? AND is_claimed = 0').run(payment.paymentId);
    })();
    res.status(502).json({ error: 'Ödeme oturumu oluşturulamadı. Lütfen daha sonra tekrar deneyin.' });
  }
}));

app.get('/api/orders/my-keys', authenticateToken, (req, res) => {
  res.json({ keys: getUserKeys(req.user.id) });
});

app.get('/api/orders/payment-status', authenticateToken, (req, res) => {
  const sessionId = String(req.query.session_id || '').trim();
  if (!sessionId) return res.status(400).json({ error: 'session_id zorunludur.' });
  const payment = db.prepare(`
    SELECT id, status, amount, currency FROM payments
    WHERE user_id = ? AND provider = 'stripe' AND provider_session_id = ?
  `).get(req.user.id, sessionId);
  if (!payment) return res.status(404).json({ error: 'Ödeme oturumu bulunamadı.' });
  res.json({
    status: payment.status,
    amount: Number(payment.amount),
    currency: payment.currency,
    keys: payment.status === 'paid' ? getUserKeys(req.user.id, Number(payment.id)) : []
  });
});

app.post('/api/developer/games', authenticateToken, requireVerifiedDeveloper, (req, res) => {
  const body = req.body || {};
  const title = String(body.title || '').trim();
  const developer = String(body.developer || req.user.username || '').trim();
  const category = String(body.category || '').trim().toLowerCase();
  const genre = String(body.genre || '').trim().slice(0, 80);
  const description = String(body.description || '').trim();
  const price = Number(body.price);
  const imageUrl = String(body.imageUrl || '').trim();
  if (
    title.length < 2 || title.length > 120 ||
    developer.length < 2 || developer.length > 100 ||
    !['adventure', 'action', 'strategy'].includes(category) ||
    !genre || description.length < 10 || description.length > 5000 ||
    !Number.isFinite(price) || price < 0 || price > 100000 || Math.round(price * 100) !== price * 100 ||
    (imageUrl && !/^(https?:\/\/|\/(?!\/))/i.test(imageUrl))
  ) {
    return res.status(400).json({ error: 'Oyun adı, tür, açıklama, fiyat veya görsel adresi geçersiz.' });
  }
  const slug = String(body.slug || title.toLowerCase())
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100);
  if (!slug) return res.status(400).json({ error: 'Geçerli bir oyun adresi oluşturulamadı.' });
  try {
    const info = db.prepare(`
      INSERT INTO games (
        slug, title, developer, category, genre, is_indie, price, image_url,
        image_alt, description, onay_durumu, minimum_requirements,
        recommended_requirements, developer_id
      ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 0, ?, ?, ?)
    `).run(
      slug, title, developer, category, genre, price, imageUrl,
      String(body.imageAlt || `${title} oyun görseli`).slice(0, 250),
      description,
      String(body.minimumRequirements || '').slice(0, 2000),
      String(body.recommendedRequirements || '').slice(0, 2000),
      req.user.id
    );
    res.status(201).json({ message: 'Oyun yöneticinin onayına gönderildi.', gameId: Number(info.lastInsertRowid), slug });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) return res.status(409).json({ error: 'Bu oyun adresi kullanımda.' });
    throw error;
  }
});

app.post('/api/developer/games/:gameId/keys', authenticateToken, requireVerifiedDeveloper, (req, res) => {
  const gameId = String(req.params.gameId);
  const game = /^\d+$/.test(gameId)
    ? db.prepare('SELECT id FROM games WHERE (id = ? OR slug = ?) AND developer_id = ?').get(Number(gameId), gameId, req.user.id)
    : db.prepare('SELECT id FROM games WHERE slug = ? AND developer_id = ?').get(gameId, req.user.id);
  if (!game) return res.status(404).json({ error: 'Geliştirici hesabınıza ait oyun bulunamadı.' });
  const keys = req.body && req.body.keys;
  if (!Array.isArray(keys) || keys.length < 1 || keys.length > 1000) {
    return res.status(400).json({ error: '1-1000 arası oyun anahtarı göndermelisiniz.' });
  }
  const insert = db.prepare('INSERT OR IGNORE INTO game_keys (game_id, key_code) VALUES (?, ?)');
  const addKeys = db.transaction((keyList) => {
    let added = 0;
    keyList.forEach((key) => {
      const code = String(key || '').trim();
      if (!code || code.length > 250) throw new Error('Oyun anahtarları 1-250 karakter olmalıdır.');
      added += Number(insert.run(game.id, code).changes || 0);
    });
    return added;
  });
  const addedCount = addKeys(keys);
  res.json({ message: `${addedCount} yeni anahtar eklendi.`, addedCount });
});

app.get('/api/developer/analytics', authenticateToken, requireVerifiedDeveloper, (req, res) => {
  const games = db.prepare(`
    SELECT g.id, g.slug, g.title, g.onay_durumu,
      COUNT(o.id) AS sales, COALESCE(SUM(o.price_paid), 0) AS revenue,
      (SELECT COUNT(*) FROM game_keys k WHERE k.game_id = g.id AND k.is_claimed = 0) AS stock
    FROM games g LEFT JOIN orders o ON o.game_id = g.id
    WHERE g.developer_id = ? GROUP BY g.id ORDER BY g.id DESC
  `).all(req.user.id);
  res.json({ games });
});

app.get('/api/admin/developers/pending', authenticateToken, requireAdmin, (_req, res) => {
  const developers = db.prepare(`
    SELECT id, username, email, created_at FROM users
    WHERE role = 'Geliştirici' AND developer_verified = 0 ORDER BY created_at ASC
  `).all();
  res.json({ developers });
});

app.patch('/api/admin/developers/:userId/verification', authenticateToken, requireAdmin, (req, res) => {
  const verified = req.body && req.body.verified;
  if (typeof verified !== 'boolean') return res.status(400).json({ error: 'verified alanı true veya false olmalıdır.' });
  const result = db.prepare(`
    UPDATE users SET developer_verified = ? WHERE id = ? AND role = 'Geliştirici'
  `).run(verified ? 1 : 0, Number(req.params.userId));
  if (!result.changes) return res.status(404).json({ error: 'Geliştirici başvurusu bulunamadı.' });
  res.json({ message: verified ? 'Geliştirici doğrulandı.' : 'Geliştirici doğrulaması kaldırıldı.' });
});

app.get('/api/admin/games/pending', authenticateToken, requireAdmin, (_req, res) => {
  const games = db.prepare(`
    SELECT g.id, g.slug, g.title, g.developer, g.description, g.price, g.created_at, u.email AS developer_email
    FROM games g LEFT JOIN users u ON u.id = g.developer_id
    WHERE g.onay_durumu = 0 ORDER BY g.created_at ASC
  `).all();
  res.json({ games });
});

app.patch('/api/admin/games/:gameId/approval', authenticateToken, requireAdmin, (req, res) => {
  const approved = req.body && req.body.approved;
  if (typeof approved !== 'boolean') return res.status(400).json({ error: 'approved alanı true veya false olmalıdır.' });
  const result = db.prepare('UPDATE games SET onay_durumu = ? WHERE id = ?').run(approved ? 1 : 0, Number(req.params.gameId));
  if (!result.changes) return res.status(404).json({ error: 'Oyun bulunamadı.' });
  res.json({ message: approved ? 'Oyun kataloğa onaylandı.' : 'Oyun katalogdan kaldırıldı.' });
});

app.get('/api/admin/reviews', authenticateToken, requireAdmin, (_req, res) => {
  const reviews = db.prepare(`
    SELECT r.id, r.rating, r.feedback, r.is_visible, r.created_at, u.username, g.title
    FROM reviews r JOIN users u ON u.id = r.user_id JOIN games g ON g.id = r.game_id
    ORDER BY r.created_at DESC LIMIT 200
  `).all();
  res.json({ reviews });
});

app.patch('/api/admin/reviews/:reviewId/moderation', authenticateToken, requireAdmin, (req, res) => {
  const visible = req.body && req.body.visible;
  if (typeof visible !== 'boolean') return res.status(400).json({ error: 'visible alanı true veya false olmalıdır.' });
  const review = db.prepare('SELECT game_id FROM reviews WHERE id = ?').get(Number(req.params.reviewId));
  if (!review) return res.status(404).json({ error: 'Değerlendirme bulunamadı.' });
  const moderateReview = db.transaction(() => {
    db.prepare('UPDATE reviews SET is_visible = ? WHERE id = ?').run(visible ? 1 : 0, Number(req.params.reviewId));
    db.prepare(`
      UPDATE games SET rating = (
        SELECT AVG(rating) FROM reviews WHERE game_id = ? AND is_visible = 1
      ) WHERE id = ?
    `).run(review.game_id, review.game_id);
  });
  moderateReview();
  res.json({ message: visible ? 'Değerlendirme görünür yapıldı.' : 'Değerlendirme gizlendi.' });
});

app.post('/api/admin/keys', authenticateToken, requireAdmin, (req, res) => {
  const body = req.body || {};
  const gameId = String(body.gameId || '');
  const game = /^\d+$/.test(gameId)
    ? db.prepare('SELECT id FROM games WHERE id = ? OR slug = ?').get(Number(gameId), gameId)
    : db.prepare('SELECT id FROM games WHERE slug = ?').get(gameId);
  if (!game) return res.status(404).json({ error: 'Oyun bulunamadı.' });
  if (!Array.isArray(body.keys) || body.keys.length < 1 || body.keys.length > 1000) {
    return res.status(400).json({ error: 'gameId ve 1-1000 arası keys dizisi gerekli.' });
  }
  const insert = db.prepare('INSERT OR IGNORE INTO game_keys (game_id, key_code) VALUES (?, ?)');
  const addKeys = db.transaction((keyList) => {
    let added = 0;
    keyList.forEach((key) => {
      const code = String(key || '').trim();
      if (!code || code.length > 250) throw new Error('Anahtarlar 1-250 karakter olmalıdır.');
      added += Number(insert.run(game.id, code).changes || 0);
    });
    return added;
  });
  const addedCount = addKeys(body.keys);
  res.json({ message: `${addedCount} adet yeni key havuza eklendi.`, addedCount });
});

if (fs.existsSync(path.join(frontendDir, 'index.html'))) {
  app.use(express.static(frontendDir, { fallthrough: true }));
}

app.use((err, _req, res, _next) => {
  const statusCode = err.statusCode || 500;
  if (statusCode < 500) {
    console.warn(`[request] ${statusCode}: ${err.message}`);
  } else {
    console.error(`[server] ${err && err.stack ? err.stack : err}`);
  }
  if (res.headersSent) return;
  res.status(statusCode).json({
    error: statusCode < 500 ? err.message : 'Beklenmeyen sunucu hatası.'
  });
});

const server = app.listen(PORT, HOST, () => {
  console.log(`INDIESTORE Backend (${db.driver}) çalışıyor: http://localhost:${PORT} (host: ${HOST})`);
});
function closeDatabaseSafely() {
  try {
    db.close();
  } catch (error) {
    console.error(`[database] Close failed: ${error.message}`);
    process.exitCode = 1;
  }
}

server.on('error', (error) => {
  console.error(`[server] Failed to listen on ${HOST}:${PORT}: ${error.message}`);
  closeDatabaseSafely();
  process.exitCode = 1;
});
server.on('close', closeDatabaseSafely);

let shutdownStarted = false;
function shutdown(signal) {
  if (shutdownStarted) return;
  shutdownStarted = true;
  console.log(`[server] ${signal} received; closing HTTP server and database.`);
  server.close((error) => {
    if (error) {
      console.error(`[server] HTTP shutdown failed: ${error.message}`);
      process.exitCode = 1;
    }
    closeDatabaseSafely();
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('exit', closeDatabaseSafely);

module.exports = { app, server };
