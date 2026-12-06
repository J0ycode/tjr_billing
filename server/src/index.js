import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auth, adminOnly } from './auth.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import masterRoutes from './routes/master.js';
import purchaseRoutes from './routes/purchases.js';
import saleRoutes from './routes/sales.js';
import paymentRoutes from './routes/payments.js';
import tallyRoutes from './routes/tally.js';
import adminRoutes from './routes/admin.js';
import { metricsMiddleware } from './metrics.js';

const app = express();
app.set('trust proxy', 1);
app.use(helmet());
app.use(express.json({ limit: '200kb' }));

app.use('/api', metricsMiddleware);
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 20 }), authRoutes);
app.use('/api', auth);
app.use('/api/users', adminOnly, userRoutes);
app.use('/api', masterRoutes);
app.use('/api', purchaseRoutes);
app.use('/api/sales', saleRoutes);
app.use('/api', paymentRoutes);
app.use('/api/tally', tallyRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
if (fs.existsSync(dist)) {
  app.use(
    express.static(dist, {
      setHeaders(res, filePath) {
        const rel = path.relative(dist, filePath).split(path.sep).join('/');
        if (rel.startsWith('assets/')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (rel === 'manifest.webmanifest') {
          res.setHeader('Content-Type', 'application/manifest+json');
          res.setHeader('Cache-Control', 'no-cache');
        } else if (rel === 'sw.js' || rel === 'index.html') {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }),
  );
  app.get('/{*splat}', (req, res, next) => {
    if (req.path === '/sw.js' || req.path === '/manifest.webmanifest') return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(dist, 'index.html'));
  });
}

app.use((err, req, res, next) => {
  let status = err.status || 500;
  if (err.code === '23505') status = 409;
  else if (typeof err.code === 'string' && err.code.startsWith('23')) status = 400;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Server error' : err.message });
});

const port = Number(process.env.PORT) || 4000;
app.listen(port, () => console.log(`API on :${port}`));
