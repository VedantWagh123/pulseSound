import express from "express";
import cors from 'cors';
import 'dotenv/config';
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import mongoose from "mongoose";
import connectCloudinary from "./src/config/cloudinary.js";
import connectDB from "./src/config/mongodb.js";
import songRouter from "./src/routes/songRoute.js";
import albumRouter from "./src/routes/albumRoute.js";
import userRouter from "./src/routes/userRoute.js";
import playlistRouter from "./src/routes/playlistRoute.js";
import recognitionRouter from "./src/routes/recognitionRoute.js";
import youtubeRouter from "./src/routes/youtubeRoute.js";

import { rateLimiter } from "./src/middleware/rateLimiter.js";

// App config
const app = express();
const port = process.env.PORT || 4000;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Trust proxy for Render / Cloudflare SSL termination
app.set('trust proxy', 1);

// Automatic Comprehensive Self-Patch for @distube/ytdl-core on Render & local servers
try {
    const candidateDirs = [
        path.resolve(__dirname),
        path.resolve(process.cwd()),
        path.resolve(process.cwd(), 'spotify-backend'),
    ];
    for (const dir of candidateDirs) {
        const solverDir = path.resolve(dir, 'node_modules/@distube/ytdl-core/dist/solver');
        const workerPath = path.resolve(solverDir, 'worker.js');
        const indexPath = path.resolve(solverDir, 'index.js');

        if (fs.existsSync(workerPath)) {
            let content = fs.readFileSync(workerPath, 'utf8');
            let modified = false;

            if (!content.includes('Object.prototype.addOnDisposeCallback')) {
                if (content.includes('globalThis.addOnDisposeCallback = function() {};')) {
                    content = content.replace(
                        'globalThis.addOnDisposeCallback = function() {};',
                        'globalThis.addOnDisposeCallback = function() {};\nObject.prototype.addOnDisposeCallback = function() {};\nObject.prototype.dispose = function() {};'
                    );
                    modified = true;
                } else {
                    const target = 'var document = Object.create(null), navigator = Object.create(null), self = globalThis, window = globalThis;';
                    const replacement = 'var document = { addOnDisposeCallback: function() {} }, navigator = Object.create(null), self = globalThis, window = globalThis;\nObject.prototype.addOnDisposeCallback = function() {};\nObject.prototype.dispose = function() {};\nglobalThis.addOnDisposeCallback = function() {};';
                    if (content.includes(target)) {
                        content = content.replace(target, replacement);
                        modified = true;
                    } else if (content.includes('var document = Object.create(null)')) {
                        content = content.replace(
                            'var document = Object.create(null)',
                            'var document = { addOnDisposeCallback: function() {} }; Object.prototype.addOnDisposeCallback = function() {}; Object.prototype.dispose = function() {}; globalThis.addOnDisposeCallback = function() {}; var _unused = Object.create(null)'
                        );
                        modified = true;
                    }
                }
            }

            if (content.includes('const TIMEOUT_MS = 2000;')) {
                content = content.replace('const TIMEOUT_MS = 2000;', 'const TIMEOUT_MS = 15000;');
                modified = true;
            }

            if (modified) {
                fs.writeFileSync(workerPath, content, 'utf8');
                console.log(`⚡ [Startup] Patched worker.js (Object.prototype.addOnDisposeCallback + TIMEOUT_MS=15s) at ${workerPath}`);
            }
        }

        if (fs.existsSync(indexPath)) {
            let indexContent = fs.readFileSync(indexPath, 'utf8');
            if (indexContent.includes('const CALL_DEADLINE_MS = 10_000;')) {
                indexContent = indexContent.replace('const CALL_DEADLINE_MS = 10_000;', 'const CALL_DEADLINE_MS = 30_000;');
                fs.writeFileSync(indexPath, indexContent, 'utf8');
                console.log(`⚡ [Startup] Patched index.js (CALL_DEADLINE_MS=30s) at ${indexPath}`);
            }
        }
    }
} catch (e) {
    console.warn('[Startup Patch Note]:', e.message);
}

// Direct LAN APK download endpoint
app.use('/download', express.static(path.join(__dirname, 'public', 'download')));

// Initialize Services
connectCloudinary();
connectDB();

// Middlewares
app.use(express.json({ limit: '10mb' }));
app.use(cors());

// ─── Native Enterprise Security Headers Middleware ──────────────────────────
app.use((req, res, next) => {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    next();
});

// ─── NoSQL Query Injection Sanitizer Middleware ─────────────────────────────
app.use((req, res, next) => {
    const sanitize = (obj) => {
        if (!obj || typeof obj !== 'object') return;
        for (const key of Object.keys(obj)) {
            if (key.startsWith('$') || key.includes('.')) {
                delete obj[key];
            } else if (typeof obj[key] === 'object') {
                sanitize(obj[key]);
            }
        }
    };
    if (req.body) sanitize(req.body);
    if (req.query) sanitize(req.query);
    if (req.params) sanitize(req.params);
    next();
});

// ─── HTTP Cache Headers for Static Catalogue Endpoints ───────────────────────
// Songs, albums, playlists rarely change — cache them 60s on client + CDN edge.
// This makes the app feel Spotify-fast: second open loads instantly from cache.
app.use('/api/song/list', (req, res, next) => {
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=30');
    next();
});
app.use('/api/album/list', (req, res, next) => {
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=30');
    next();
});
app.use('/api/playlist/list', (req, res, next) => {
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=30');
    next();
});

// Global Rate Limiter: max 120 reqs/minute
app.use(rateLimiter({ max: 120, message: "Too many requests. Please slow down." }));

// Live Request Logger
app.use((req, res, next) => {
    console.log(`📡 [API] ${req.method} ${req.url} (from ${req.ip || 'client'})`);
    next();
});

// Stricter Rate Limiter for Auth endpoints: max 30 reqs/minute
app.use("/api/user", rateLimiter({ max: 30, message: "Too many authentication attempts. Please try again in a minute." }));

// Initializing Routers
app.use("/api/song", songRouter);
app.use("/api/album", albumRouter);
app.use("/api/user", userRouter);
app.use("/api/playlist", playlistRouter);
app.use("/api/recognition", recognitionRouter);
app.use("/api/youtube", youtubeRouter);

// Health check & lightweight Keep-Alive endpoint (for cron-job.org / uptime monitoring)
app.get(['/api/health', '/ping'], (req, res) => {
    let patchStatus = 'unknown';
    try {
        const p = path.resolve(__dirname, 'node_modules/@distube/ytdl-core/dist/solver/worker.js');
        if (fs.existsSync(p)) {
            const raw = fs.readFileSync(p, 'utf8');
            patchStatus = raw.includes('addOnDisposeCallback') ? 'patched' : 'unpatched';
        } else {
            patchStatus = 'not_found';
        }
    } catch (e) {
        patchStatus = 'err: ' + e.message;
    }

    res.status(200).json({
        status: 'OK',
        uptime: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
        service: 'Pulse Sound API (Keep-Alive Active)',
        mongoConnected: mongoose.connection.readyState === 1,
        patchStatus,
        cwd: process.cwd(),
    });
});

app.get("/", (req, res) => {
    res.json({
        status: "Online",
        service: "Pulse Sound Music API",
        version: "1.0.3",
        build: "innertube-v3-stable",
        mongoConnected: mongoose.connection.readyState === 1,
        endpoints: {
            songs: "/api/song/list",
            albums: "/api/album/list",
            playlists: "/api/playlist/list",
            recognition: "/api/recognition/identify",
            recognitionHistory: "/api/recognition/history",
        }
    });
});

// Global Centralized Express Error Handling Middleware (Ensures clean JSON responses for Multer & runtime errors)
app.use((err, req, res, next) => {
    console.error('🚨 [Express Error Handler]:', err.message || err);
    if (err.name === 'MulterError') {
        let userMessage = `Upload Error: ${err.message}`;
        if (err.code === 'LIMIT_FILE_SIZE') {
            userMessage = 'File is too large. Maximum allowed file size is 250MB.';
        }
        return res.status(400).json({ success: false, message: userMessage });
    }
    return res.status(err.status || 500).json({
        success: false,
        message: err.message || 'An unexpected server error occurred',
    });
});

// Fail-safe protection against unexpected network drops or stream errors
process.on('uncaughtException', (err) => {
    console.error('💥 Uncaught Exception caught safely:', err?.message || err);
});

process.on('unhandledRejection', (reason) => {
    console.error('💥 Unhandled Rejection caught safely:', reason?.message || reason);
});

app.listen(port, () => {
    console.log(`🚀 Pulse Sound Server running on port ${port} (http://localhost:${port})`);

    // ─── Automated Render Free-Tier Keep-Alive Heartbeat ──────────────────────────
    // Render free-tier web services go to sleep after 15 minutes of inactivity.
    // This recurring pinger keeps the server warm and awake 24/7 so users get instant response.
    const RENDER_PUBLIC_URL = process.env.RENDER_EXTERNAL_URL || 'https://pulsesound.onrender.com';
    const KEEP_ALIVE_INTERVAL = 10 * 60 * 1000; // 10 minutes

    const pingHeartbeat = async () => {
        try {
            const targetUrl = `${RENDER_PUBLIC_URL}/api/health`;
            const res = await fetch(targetUrl, {
                headers: { 'User-Agent': 'PulseSound-KeepAlive-Worker/1.0' }
            });
            if (res.ok) {
                console.log(`💓 [Render Keep-Alive] Heartbeat ping OK at ${new Date().toLocaleTimeString()} -> ${targetUrl}`);
            }
        } catch (err) {
            console.log(`⚠️ [Render Keep-Alive] Ping notice: ${err.message}`);
        }
    };

    // First ping after 45 seconds, then recurring every 10 minutes
    setTimeout(pingHeartbeat, 45000);
    setInterval(pingHeartbeat, KEEP_ALIVE_INTERVAL);
});
