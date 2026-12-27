import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import dataRoute from './routes/dataRoute';
import authRoutes from './routes/auth';
import strategiesRoutes from './routes/strategies';
import adminRoutes from './routes/admin';
import accountRoutes from './routes/account/accountRoutes';
import orderRoutes from './routes/order/orderRoutes';
import historyRoutes from './routes/history/historyRoutes';
import eaRoutes from './routes/eaRoutes';
import novaRoutes from './routes/nova';
import nova3Routes from './routes/nova3';
import riskRoutes, { monitorRiskSessions } from './routes/risk';
import mt5DetailsRoutes from './routes/mt5Details';
import unsubscribeRoutes from './routes/unsubscribe';
import termsRoutes from './routes/terms';
import paymentRoutes from './payments/routes';
import bridgeRoutes from './bridge/routes';
import { autoMigrateBridge } from './bridge/autoMigrate';
import { autoMigratePayments } from './payments/autoMigrate';   // ← NEW
import { restoreStrategyStates } from './restoreStates';
import swaggerUi from 'swagger-ui-express';
import swaggerSpec from './swagger';
import { HttpError } from './utils/HttpError';
import { requireEmailVerified } from './middleware/requireEmailVerified';

const app = express();

// Behind Render/Vercel proxies — trust X-Forwarded-For for rate limit + IP
app.set('trust proxy', 1);

// Security headers (CSP disabled — this is an API, not HTML)
app.use(helmet({ contentSecurityPolicy: false }));

// CORS whitelist — only our known origins
const ALLOWED_ORIGINS = [
    'https://app.piptraderai.com',
    'https://www.piptraderai.com',
    'http://localhost:5173',
    'http://localhost:8002',
];
app.use(cors({
    origin: (origin, cb) => {
        // Allow requests with no Origin (EA, curl, mobile apps)
        if (!origin) return cb(null, true);
        if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
        // Allow GitHub Codespaces dev URLs (*.app.github.dev)
        if (/^https:\/\/[a-z0-9-]+\.(app\.github\.dev|preview\.app\.github\.dev)$/.test(origin)) {
            return cb(null, true);
        }
        // Silently deny — no CORS headers added, browser blocks the request
        return cb(null, false);
    },
    credentials: false,
}));
app.use(express.json());

// Health check
app.get('/health', (req, res) => {
    res.json({ status: 'ok' });
});

// API routes
app.use('/v1', dataRoute);
app.use('/v1', authRoutes);
app.use('/v1', strategiesRoutes);
app.use('/v1/admin', adminRoutes);
app.use('/v1', accountRoutes);
app.use('/v1', orderRoutes);
app.use('/v1', historyRoutes);
app.use('/v1', eaRoutes);
app.use('/v1', riskRoutes);
app.use('/v1', mt5DetailsRoutes);
app.use('/v1', unsubscribeRoutes);
app.use('/v1', termsRoutes);

// Nova Version II (grid bot with remote control)
// Rate limit Nova routes: 120 req/min per IP
// (EA polls every 5s = 12/min, UI polls every 5s = 12/min, plenty of headroom)
const novaRateLimit = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests — slow down' },
});
app.use('/v1/nova', novaRateLimit);
app.use('/v1/nova', requireEmailVerified, novaRoutes);
app.use('/v1/nova3', requireEmailVerified, nova3Routes);

// ─── Payments (feature-flagged) ───
if (process.env.PAYMENTS_ENABLED === 'true') {
    app.use('/v1/payments', paymentRoutes);
    console.log('💳 Payments enabled at /v1/payments');
} else {
    console.log('💤 Payments disabled (set PAYMENTS_ENABLED=true to enable)');
}

// ─── Bridge (feature-flagged) ───
if (process.env.BRIDGE_ENABLED === 'true') {
    app.use('/bridge', bridgeRoutes);
    console.log('🌉 Bridge enabled at /bridge');
} else {
    console.log('🌉 Bridge disabled (set BRIDGE_ENABLED=true to enable)');
}

app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// 404
app.use((req, res) => {
    res.status(404).json({ error: `Route ${req.method} ${req.path} not found` });
});

// Error handler
app.use((err: any, req: any, res: any, next: any) => {
    if (err instanceof HttpError) {
        res.status(err.statusCode).json({ error: { message: err.message, statusCode: err.statusCode } });
    } else {
        console.error('Unhandled error:', err);
        res.status(500).json({ error: { message: 'Internal Server Error', statusCode: 500 } });
    }
});

const PORT = process.env.PORT || 8891;
app.listen(PORT, async () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`);
    await autoMigratePayments();
    await autoMigrateBridge();
    await restoreStrategyStates();
    console.log('✅ Strategy states restored');

    // ─── Risk Monitor: runs every 15 seconds ───
    setInterval(async () => {
        try {
            await monitorRiskSessions();
        } catch (err) {
            console.error('Risk monitor tick error:', err);
        }
    }, 3000);
    console.log('🛡️ Risk monitor started (every 3s)');
});
