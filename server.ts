import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

let cachedFirebaseConfig: FirebaseAppletConfig | null = null;
function getFirebaseAppletConfig(): FirebaseAppletConfig | null {
  if (cachedFirebaseConfig) return cachedFirebaseConfig;
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as Partial<FirebaseAppletConfig>;
    if (parsed.projectId && parsed.apiKey && parsed.firestoreDatabaseId) {
      cachedFirebaseConfig = {
        projectId: parsed.projectId,
        apiKey: parsed.apiKey,
        firestoreDatabaseId: parsed.firestoreDatabaseId,
      };
      return cachedFirebaseConfig;
    }
  } catch {
    // Config file unavailable
  }
  return null;
}

type FirestoreRestField = {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
};

function readFsNumber(field?: FirestoreRestField, fallback = 0): number {
  if (!field) return fallback;
  if (field.integerValue !== undefined) {
    const n = Number(field.integerValue);
    return Number.isFinite(n) ? n : fallback;
  }
  if (typeof field.doubleValue === 'number' && Number.isFinite(field.doubleValue)) {
    return field.doubleValue;
  }
  return fallback;
}

async function fetchPublicFirestoreDoc(
  docPath: string
): Promise<Record<string, FirestoreRestField> | null> {
  const cfg = getFirebaseAppletConfig();
  if (!cfg) return null;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.firestoreDatabaseId)}/documents/${docPath}?key=${encodeURIComponent(cfg.apiKey)}`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(8_000) });
  if (!resp.ok) return null;
  const json = (await resp.json()) as { fields?: Record<string, FirestoreRestField> };
  return json.fields || null;
}

// ============================================================================
// Security: In-Memory Rate Limiter for API Routes
// ============================================================================
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 60;
const rateStore = new Map<string, { count: number; resetAt: number }>();

function apiRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const ip = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
  const now = Date.now();
  const entry = rateStore.get(ip);
  if (!entry || now > entry.resetAt) {
    rateStore.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    next();
    return;
  }
  entry.count += 1;
  if (entry.count > RATE_MAX_REQUESTS) {
    res.status(429).json({ error: 'Too many requests. Please try again in a minute.' });
    return;
  }
  next();
}

// Periodically prune expired rate-limit entries
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateStore.entries()) {
    if (now > v.resetAt) rateStore.delete(k);
  }
}, 5 * 60_000).unref();

// ============================================================================
// Shipping Environment Configuration (Strictly Server-Side Secrets)
// ============================================================================
function getShiprocketCredentials(): {
  email: string;
  password: string;
  pickupPinCode: string;
} | null {
  const email = (process.env.SHIPROCKET_EMAIL || '').trim();
  const password = (process.env.SHIPROCKET_PASSWORD || '').trim();
  const pickupPinCode = (process.env.SHIPROCKET_PICKUP_PINCODE || '').trim();
  if (!email || !password || !/^[1-9]\d{5}$/.test(pickupPinCode)) {
    return null;
  }
  return { email, password, pickupPinCode };
}

let cachedShiprocketToken = '';
let shiprocketTokenExpiry = 0;

async function getShiprocketAuthToken(email: string, password: string): Promise<string> {
  if (cachedShiprocketToken && Date.now() < shiprocketTokenExpiry) {
    return cachedShiprocketToken;
  }
  const resp = await fetch('https://apiv2.shiprocket.in/v1/external/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!resp.ok) {
    throw new Error('Shipping provider authentication failed.');
  }
  const data = (await resp.json()) as { token?: string };
  if (!data.token) {
    throw new Error('Shipping provider did not return an auth token.');
  }
  cachedShiprocketToken = data.token;
  // Shiprocket tokens remain valid for up to 10 days; refresh every 12 hours
  shiprocketTokenExpiry = Date.now() + 12 * 60 * 60 * 1000;
  return cachedShiprocketToken;
}

// ============================================================================
// Express Server Setup
// ============================================================================
async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', apiRateLimiter);

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, status: 'healthy' });
  });

  // 1. Public Store Shipping & Payment Mode Readiness (COD Only, NO secrets returned)
  const handleConfigStatus = (_req: Request, res: Response) => {
    const ship = getShiprocketCredentials();
    res.json({
      currency: 'INR',
      country: 'India',
      paymentMethod: 'COD',
      codOnly: true,
      shippingProviderConfigured: Boolean(ship),
      shippingProviderName: ship ? 'Shiprocket' : null,
    });
  };
  app.get('/api/shipping/config', handleConfigStatus);
  app.get('/api/payments/config', handleConfigStatus);

  // 2. India PIN Code Serviceability Check (COD-only; uses Shiprocket API when configured)
  app.post('/api/shipping/check-pincode', async (req: Request, res: Response) => {
    const pinCode = typeof req.body?.pinCode === 'string' ? req.body.pinCode.trim() : '';
    const weightKg = Math.max(0.2, Math.min(20, Number(req.body?.weightKg) || 0.5));

    if (!/^[1-9]\d{5}$/.test(pinCode)) {
      res.status(400).json({
        validFormat: false,
        providerConfigured: Boolean(getShiprocketCredentials()),
        serviceable: false,
        error: 'Please enter a valid 6-digit Indian PIN code.',
      });
      return;
    }

    const ship = getShiprocketCredentials();
    if (!ship) {
      // Honest response: no external shipping provider configured; let storefront evaluate admin shipping rules
      res.json({
        validFormat: true,
        providerConfigured: false,
        pinCode,
      });
      return;
    }

    try {
      const token = await getShiprocketAuthToken(ship.email, ship.password);
      const url = new URL('https://apiv2.shiprocket.in/v1/external/courier/serviceability/');
      url.searchParams.set('pickup_postcode', ship.pickupPinCode);
      url.searchParams.set('delivery_postcode', pinCode);
      url.searchParams.set('cod', '1');
      url.searchParams.set('weight', String(weightKg));

      const srResp = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000),
      });

      if (!srResp.ok) {
        res.status(502).json({
          validFormat: true,
          providerConfigured: true,
          serviceable: false,
          error: 'Could not verify PIN code with shipping provider right now.',
        });
        return;
      }

      const srData = (await srResp.json()) as {
        status?: number;
        data?: {
          available_courier_companies?: Array<{
            courier_name?: string;
            estimated_delivery_days?: string | number;
            cod?: number;
            rate?: number;
          }>;
        };
      };

      const companies = (srData.data?.available_courier_companies || []).filter(
        (c) => Number(c.cod) === 1
      );
      if (companies.length === 0) {
        res.json({
          validFormat: true,
          providerConfigured: true,
          providerName: 'Shiprocket',
          pinCode,
          serviceable: false,
          codAvailable: false,
          message: `Cash on Delivery is currently not serviceable to PIN code ${pinCode} via Shiprocket.`,
        });
        return;
      }

      const sorted = [...companies].sort(
        (a, b) => Number(a.estimated_delivery_days || 99) - Number(b.estimated_delivery_days || 99)
      );
      const fastest = sorted[0];
      const estDaysNum = Number(fastest.estimated_delivery_days || 0);
      const estimatedDays =
        estDaysNum > 0 ? `${estDaysNum}–${estDaysNum + 2} business days` : '3–5 business days';

      res.json({
        validFormat: true,
        providerConfigured: true,
        providerName: fastest.courier_name || 'Shiprocket',
        pinCode,
        serviceable: true,
        codAvailable: true,
        estimatedDays,
        message: `Cash on Delivery available to ${pinCode} via ${fastest.courier_name || 'Shiprocket'} (${estimatedDays}).`,
      });
    } catch (err) {
      console.error('Shiprocket PIN code check error:', err);
      res.status(502).json({
        validFormat: true,
        providerConfigured: true,
        serviceable: false,
        error: 'Unable to verify delivery serviceability with shipping provider.',
      });
    }
  });

  // 3. Authoritative Server-Side Order Total Verification (mirrors firestore.rules 1:1)
  app.post('/api/orders/verify-totals', async (req: Request, res: Response) => {
    const rawItems = Array.isArray(req.body?.items) ? req.body.items.slice(0, 7) : [];
    const rawPromo = typeof req.body?.promoCode === 'string' ? req.body.promoCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32) : '';

    if (rawItems.length === 0) {
      res.status(400).json({ error: 'At least one cart item is required to verify order totals.' });
      return;
    }

    try {
      const verifiedItems: Array<{ productId: string; unitPrice: number; quantity: number; lineTotal: number }> = [];
      for (const item of rawItems) {
        const productId = typeof item?.productId === 'string' ? item.productId.trim() : '';
        const quantity = Math.max(1, Math.min(20, Math.round(Number(item?.quantity) || 1)));
        if (!/^[a-zA-Z0-9_-]{1,128}$/.test(productId)) {
          res.status(400).json({ error: 'Invalid product identifier in cart.' });
          return;
        }
        const fields = await fetchPublicFirestoreDoc(`products/${encodeURIComponent(productId)}`);
        if (!fields) {
          res.status(404).json({ error: `Product "${productId}" is not available in the live catalog.` });
          return;
        }
        const basePrice = Math.round(readFsNumber(fields.price, 0));
        const discPrice = Math.round(readFsNumber(fields.discountPrice, 0));
        const unitPrice = discPrice > 0 && discPrice < basePrice ? discPrice : basePrice;
        if (unitPrice < 1) {
          res.status(400).json({ error: `Invalid pricing for product "${productId}".` });
          return;
        }
        verifiedItems.push({
          productId,
          unitPrice,
          quantity,
          lineTotal: unitPrice * quantity,
        });
      }

      const subtotal = verifiedItems.reduce((sum, i) => sum + i.lineTotal, 0);

      let promoCode = '';
      let discountAmount = 0;
      let promoError: string | null = null;
      if (rawPromo) {
        const promoFields = await fetchPublicFirestoreDoc(`promotions/${encodeURIComponent(rawPromo)}`);
        if (!promoFields || promoFields.active?.booleanValue !== true) {
          promoError = `Promo code ${rawPromo} is not active.`;
        } else {
          const minOrder = Math.round(readFsNumber(promoFields.minOrderAmount, 0));
          const promoVal = Math.round(readFsNumber(promoFields.value, 0));
          const promoType = promoFields.type?.stringValue || 'percentage';
          const expiresAt = promoFields.expiresAt?.stringValue || '';
          if (expiresAt && new Date(expiresAt) < new Date()) {
            promoError = `Promo code ${rawPromo} has expired.`;
          } else if (subtotal < minOrder) {
            promoError = `Minimum order of ₹${minOrder.toLocaleString('en-IN')} required for ${rawPromo}.`;
          } else {
            promoCode = rawPromo;
            discountAmount =
              promoType === 'percentage'
                ? Math.round((subtotal * promoVal) / 100)
                : Math.min(subtotal, promoVal);
          }
        }
      }

      const settingsFields = await fetchPublicFirestoreDoc('siteSettings/store');
      const freeThreshold = settingsFields
        ? Math.round(readFsNumber(settingsFields.freeShippingThreshold, 999))
        : 999;
      const stdShipping = settingsFields
        ? Math.round(readFsNumber(settingsFields.standardShippingCost, 79))
        : 79;

      const netAfterDiscount = Math.max(0, subtotal - discountAmount);
      const shippingCost = netAfterDiscount >= freeThreshold ? 0 : stdShipping;
      const total = subtotal - discountAmount + shippingCost;

      res.json({
        verified: true,
        currency: 'INR',
        paymentMethod: 'COD',
        items: verifiedItems,
        subtotal,
        promoCode,
        discountAmount,
        promoError,
        freeShippingThreshold: freeThreshold,
        shippingCost,
        total,
      });
    } catch (err) {
      console.error('Order total verification error:', err);
      res.status(502).json({ error: 'Unable to verify live catalog totals right now.' });
    }
  });

  // Return clean 404 JSON for unknown /api routes instead of falling through to SPA HTML
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Clean JSON error handler for malformed JSON bodies or unexpected API errors
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (req.path.startsWith('/api')) {
      const status =
        typeof err === 'object' &&
        err !== null &&
        'status' in err &&
        typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      res.status(status >= 400 && status < 600 ? status : 500).json({
        error: status === 400 ? 'Invalid JSON request payload.' : 'Internal server error.',
      });
      return;
    }
    next(err);
  });

  // Frontend Vite Dev Middleware or Static Production Serving
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KOVA ATELIER server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
