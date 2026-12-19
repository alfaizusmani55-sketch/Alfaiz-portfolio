import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { ROOT } from './config.js';
import { makeCtx } from './lib/context.js';
import { sessionMiddleware } from './lib/auth.js';
import { HttpError, errorHandler } from './lib/http.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import clientRoutes from './routes/clients.js';
import dashboardRoutes from './routes/dashboard.js';
import campaignRoutes from './routes/campaigns.js';
import recordRoutes from './routes/records.js';
import importRoutes from './routes/imports.js';
import leadRoutes from './routes/leads.js';
import reportRoutes from './routes/reports.js';
import alertRoutes from './routes/alerts.js';
import billingRoutes from './routes/billing.js';
import settingsRoutes from './routes/settings.js';
import publicRoutes from './routes/public.js';
import metaRoutes, { metaWebhookRoutes } from './routes/meta.js';
import { switchOffDemoIfLive } from './lib/meta.js';

export function createApp({ db, config, mailer }) {
  const ctx = makeCtx({ db, config, mailer });
  // Once a real Meta token or app is set up, leftover demo data is removed
  switchOffDemoIfLive(ctx);
  const app = express();
  app.locals.ctx = ctx;
  app.disable('x-powered-by');
  if (config.isProd) app.set('trust proxy', 1);

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        mediaSrc: ["'self'", 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'", 'https://www.facebook.com'],
      },
    },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }));

  // Meta webhook needs the raw body to verify Meta's signature, so it is mounted before the JSON parser
  app.use('/api/meta/webhook', express.raw({ type: '*/*', limit: '2mb' }), metaWebhookRoutes(ctx));

  app.use(express.json({ limit: '15mb' }));
  app.use(cookieParser());
  app.use(sessionMiddleware(db));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  // CSRF protection: state-changing API calls must carry a custom header that other sites cannot send
  app.use('/api', (req, _res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (req.get('X-Requested-With') !== 'AlfaizCRM') return next(new HttpError(403, 'Request blocked (missing security header).'));
    next();
  });

  app.get('/api/health', (req, res) => res.json({ ok: true }));
  for (const routes of [authRoutes, userRoutes, clientRoutes, dashboardRoutes, campaignRoutes, recordRoutes, importRoutes, leadRoutes, reportRoutes, alertRoutes, billingRoutes, settingsRoutes, publicRoutes, metaRoutes]) {
    app.use('/api', routes(ctx));
  }
  app.use('/api', (req, _res, next) => next(new HttpError(404, 'Not found')));

  // Serve the built web app in production
  const dist = path.join(ROOT, 'client/dist');
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}
