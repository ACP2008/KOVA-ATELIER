import 'dotenv/config';
import path from 'path';
import express, { NextFunction, Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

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
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', apiRateLimiter);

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

  // Return clean 404 JSON for unknown /api routes instead of falling through to SPA HTML
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Frontend Vite Dev Middleware or Static Production Serving
  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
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
