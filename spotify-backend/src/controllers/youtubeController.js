import { Ytdl, chooseFormat, Client } from '@distube/ytdl-core';
import { v2 as cloudinary } from 'cloudinary';
import fs from 'fs';
import { Readable } from 'stream';
import songModel from '../models/songModel.js';
import playlistModel from '../models/playlistModel.js';
import { uploadVideoFast } from './songController.js';
import { fileURLToPath } from 'url';
import path from 'path';
import ytDlp from 'yt-dlp-exec';

// Runtime Self-Patch: Guarantees @distube/ytdl-core player solver never crashes with addOnDisposeCallback or deadline timeouts on cloud/Render
try {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const candidateDirs = [
        path.resolve(currentDir, '../..'),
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
                console.log('⚡ [Self-Patch] Applied Object.prototype.addOnDisposeCallback & TIMEOUT_MS=15s patch to worker.js');
            }
        }

        if (fs.existsSync(indexPath)) {
            let indexContent = fs.readFileSync(indexPath, 'utf8');
            if (indexContent.includes('const CALL_DEADLINE_MS = 10_000;')) {
                indexContent = indexContent.replace('const CALL_DEADLINE_MS = 10_000;', 'const CALL_DEADLINE_MS = 30_000;');
                fs.writeFileSync(indexPath, indexContent, 'utf8');
                console.log('⚡ [Self-Patch] Applied CALL_DEADLINE_MS=30s patch to index.js');
            }
        }
    }
} catch (patchErr) {
    console.warn('[Self-Patch] Note:', patchErr.message);
}

// In-memory format cache to make stream resolutions instant (TTL 2 hours)
const streamCache = new Map();
// In-flight request deduplication map (collapses identical concurrent resolves into 1 Promise)
const inFlightResolves = new Map();
// In-memory 512KB initial audio chunk cache for 0ms instant playback starts
export const chunkCache = new Map(); // videoId -> { buffer, contentType, totalLength, streamUrl, timestamp }

// Persistent Singleton Ytdl instance to reuse decipher tokens & AST across requests
let primaryYtdl = null;

const getPrimaryYtdl = () => {
    if (!primaryYtdl) {
        primaryYtdl = new Ytdl({
            clients: [Client.WebEmbedded, Client.Tv],
            timeoutMs: 8000,
            cookie: process.env.YOUTUBE_COOKIE || undefined,
        });
    }
    return primaryYtdl;
};

// Prefetch initial 512KB audio segment so mobile player starts in 1-2 seconds with zero buffering
export const prefetchInitialChunk = async (videoId, streamUrl) => {
    if (!videoId || !streamUrl) return;
    try {
        const res = await fetch(streamUrl, {
            headers: { range: 'bytes=0-524287' },
        });
        if (res.ok && (res.status === 206 || res.status === 200)) {
            const arrayBuf = await res.arrayBuffer();
            const cr = res.headers.get('content-range'); // e.g. bytes 0-524287/58372619
            const totalLen = cr ? parseInt(cr.split('/')[1], 10) : parseInt(res.headers.get('content-length'), 10);
            chunkCache.set(videoId, {
                buffer: Buffer.from(arrayBuf),
                contentType: res.headers.get('content-type') || 'audio/mp4',
                totalLength: totalLen || 10000000,
                streamUrl,
                timestamp: Date.now(),
            });
            console.log(`⚡ [Pre-Buffer] Ready initial 512KB chunk for ${videoId} (${(arrayBuf.byteLength / 1024).toFixed(0)} KB)`);
        }
    } catch (e) {
        // Non-blocking background prefetch
    }
};

// yt-dlp based resolver — works on Render cloud (bypasses all YouTube IP blocks)
// Returns a ytdl-core compatible info object so rest of the code stays unchanged
const resolveWithYtDlp = async (videoId) => {
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    const data = await ytDlp(url, {
        dumpSingleJson: true,
        noWarnings: true,
        noCheckCertificates: true,
        youtubeSkipDashManifest: true,
        format: 'bestaudio[ext=m4a]/bestaudio/best',
    });

    // Build a ytdl-core compatible info object
    const formats = [];

    // Primary selected format
    if (data.url) {
        formats.push({
            url: data.url,
            itag: data.format_id ? parseInt(data.format_id) || 140 : 140,
            mimeType: data.ext === 'm4a' ? 'audio/mp4; codecs="mp4a.40.2"' : 'audio/webm; codecs="opus"',
            hasAudio: true,
            hasVideo: false,
            container: data.ext === 'm4a' ? 'mp4' : 'webm',
            audioBitrate: data.abr || data.tbr || 128,
            contentLength: String(data.filesize || data.filesize_approx || 0),
        });
    }

    // Also add all audio-only formats
    if (data.formats) {
        for (const f of data.formats) {
            if (f.acodec && f.acodec !== 'none' && f.vcodec === 'none' && f.url) {
                formats.push({
                    url: f.url,
                    itag: parseInt(f.format_id) || 0,
                    mimeType: f.ext === 'm4a' ? 'audio/mp4; codecs="mp4a.40.2"' : 'audio/webm; codecs="opus"',
                    hasAudio: true,
                    hasVideo: false,
                    container: f.ext === 'm4a' ? 'mp4' : 'webm',
                    audioBitrate: f.abr || f.tbr || 128,
                    contentLength: String(f.filesize || f.filesize_approx || 0),
                });
            }
        }
    }

    if (formats.length === 0) {
        throw new Error('yt-dlp: No playable audio formats found');
    }

    const thumbnailUrl = data.thumbnail ||
        (data.thumbnails && data.thumbnails[data.thumbnails.length - 1]?.url) ||
        `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    return {
        videoDetails: {
            title: data.title || 'YouTube Track',
            author: { name: data.uploader || data.channel || 'YouTube Artist' },
            thumbnails: [{ url: thumbnailUrl }],
            lengthSeconds: String(data.duration || 180),
            videoId,
            category: data.categories?.[0] || '',
            categoryId: '',
            description: (data.description || '').slice(0, 180),
        },
        formats,
    };
};

// Helper to fetch YouTube video info safely and quickly across cloud environments & local PC
// PRIMARY: yt-dlp (works on Render cloud) → FALLBACK: @distube/ytdl-core (local dev)
export const fetchYouTubeInfo = async (videoId) => {
    const cookie = process.env.YOUTUBE_COOKIE || undefined;

    // 1. PRIMARY: yt-dlp — works on ALL environments including Render cloud datacenter IPs
    try {
        console.log(`[YouTube Resolver] yt-dlp primary for ${videoId}`);
        const info = await resolveWithYtDlp(videoId);
        if (info && Array.isArray(info.formats) && info.formats.length > 0) {
            console.log(`[YouTube Resolver] yt-dlp success: ${info.formats.length} formats found`);
            return info;
        }
    } catch (ytDlpErr) {
        console.warn(`[YouTube Resolver] yt-dlp failed for ${videoId}:`, ytDlpErr.message);
    }

    // 2. FALLBACK: @distube/ytdl-core with WebEmbedded & Tv clients (works on residential IPs)
    try {
        const ytdl = getPrimaryYtdl();
        const info = await ytdl.getInfo(videoId);
        if (info && Array.isArray(info.formats) && info.formats.length > 0) {
            console.log(`[YouTube Resolver] ytdl-core fallback success for ${videoId}`);
            return info;
        }
    } catch (err) {
        console.warn(`[YouTube Resolver] ytdl-core primary note for ${videoId}:`, err.message);
    }

    // 3. LAST RESORT: Tv client
    try {
        const tvYtdl = new Ytdl({ clients: [Client.Tv], timeoutMs: 8000, cookie });
        const info = await tvYtdl.getInfo(videoId);
        if (info && Array.isArray(info.formats) && info.formats.length > 0) {
            return info;
        }
    } catch (fallbackErr) {
        console.warn(`[YouTube Resolver] Tv fallback note for ${videoId}:`, fallbackErr.message);
    }

    // 4. Final fallback: WebEmbedded
    const finalYtdl = new Ytdl({ clients: [Client.WebEmbedded], timeoutMs: 8000, cookie });
    return await finalYtdl.getInfo(videoId);
};

// Helper to extract 11-char YouTube Video ID from any URL or raw ID
export const extractVideoId = (input) => {
    if (!input || typeof input !== 'string') return null;
    const trimmed = input.trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
    const patterns = [
        /(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|shorts\/|live\/|watch\?.+&v=))([\w-]{11})/,
        /youtube\.com\/playlist\?list=([\w-]+)/,
    ];
    for (const pattern of patterns) {
        const match = trimmed.match(pattern);
        if (match && match[1]) return match[1];
    }
    return null;
};

// 1. Resolve YouTube URL into Playable Song Metadata & Direct Stream
export const resolveYouTube = async (req, res) => {
    try {
        const { url, query } = req.body;
        const target = url || query;

        if (!target) {
            return res.status(400).json({
                success: false,
                message: "Please provide a valid YouTube URL or video ID",
            });
        }

        const videoId = extractVideoId(target);
        if (!videoId) {
            return res.status(400).json({
                success: false,
                message: "Could not extract a valid YouTube video ID from the provided link",
            });
        }

        const now = Date.now();
        const cached = streamCache.get(videoId);

        // Check if stream format in cache is still fresh (< 2 hours old)
        let formatUrl = cached && (now - cached.timestamp < 2 * 60 * 60 * 1000) ? cached.url : null;
        let details = cached ? cached.details : null;

        if (!formatUrl || !details) {
            let resolvePromise = inFlightResolves.get(videoId);
            if (!resolvePromise) {
                resolvePromise = (async () => {
                    const info = await fetchYouTubeInfo(videoId);

                    const lengthSec = parseInt(info.videoDetails.lengthSeconds, 10) || 180;
                    const isLongPodcastOrMovie = lengthSec > 900; // > 15 minutes (podcast/movie/long mix)

                    // Smart Audio Format Selection:
                    // For long podcasts/videos (>15 mins), ALWAYS prioritize ISO-BMFF (audio/mp4, AAC itag 140 or 139).
                    // In AAC/M4A, headers are placed at the front, Android hardware decoders activate instantly,
                    // and seeking across 1-10 hours is instantaneous with tiny buffering footprint.
                    let format = null;
                    if (isLongPodcastOrMovie) {
                        format = chooseFormat(info.formats, {
                            filter: (f) => f.container === 'mp4' && f.hasAudio && !f.hasVideo,
                            quality: 'highestaudio',
                        }) || chooseFormat(info.formats, {
                            filter: (f) => f.hasAudio && !f.hasVideo,
                            quality: 'highestaudio',
                        });
                    } else {
                        format = chooseFormat(info.formats, {
                            filter: (f) => f.hasAudio && !f.hasVideo,
                            quality: 'highestaudio',
                        }) || chooseFormat(info.formats, {
                            filter: (f) => f.hasAudio,
                            quality: 'highestaudio',
                        });
                    }

                    if (!format || !format.url) {
                        throw new Error("No playable audio format could be extracted from this YouTube video");
                    }

                    const mins = Math.floor(lengthSec / 60);
                    const secs = lengthSec % 60;
                    const duration = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
                    const thumbs = info.videoDetails.thumbnails || [];
                    const image = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

                    // Smart Media Type Detection (Song vs Movie vs Shorts)
                    const category = String(info.videoDetails.category || '').toLowerCase();
                    const isShort = lengthSec <= 65 || target.includes('/shorts/');
                    const isLongMovieOrPodcast = lengthSec > 1800; // > 30 minutes
                    const isMusicCategory = category.includes('music') || info.videoDetails.categoryId === '10';

                    let mediaType = 'song';
                    let typeNotice = '🎵 High-Quality Music Stream';

                    if (isShort) {
                        mediaType = 'short';
                        typeNotice = '⚡ YouTube Shorts Audio';
                    } else if (isLongMovieOrPodcast && !isMusicCategory) {
                        mediaType = 'movie';
                        typeNotice = '🎬 Long Video / Movie Audio Mode';
                    } else if (isMusicCategory) {
                        mediaType = 'song';
                        typeNotice = '🎵 High-Quality Music Stream';
                    } else {
                        mediaType = 'video';
                        typeNotice = '▶ Audio Stream';
                    }

                    const resDetails = {
                        title: info.videoDetails.title || "YouTube Track",
                        artist: info.videoDetails.author?.name || "YouTube Artist",
                        duration,
                        durationMillis: lengthSec * 1000,
                        image,
                        bitrate: format.audioBitrate ? format.audioBitrate * 1000 : 128000,
                        mediaType,
                        typeNotice,
                        isMovie: isLongMovieOrPodcast && !isMusicCategory,
                        isShort,
                    };

                    // Save to memory cache
                    streamCache.set(videoId, {
                        url: format.url,
                        details: resDetails,
                        timestamp: Date.now(),
                    });

                    // Pre-buffer initial 512KB audio segment in background so phone starts playing in 0.1s
                    prefetchInitialChunk(videoId, format.url);

                    return { url: format.url, details: resDetails };
                })();

                inFlightResolves.set(videoId, resolvePromise);
            }

            try {
                const resolved = await resolvePromise;
                formatUrl = resolved.url;
                details = resolved.details;
            } finally {
                inFlightResolves.delete(videoId);
            }
        }

        // Check if track was already saved in MongoDB (non-blocking 600ms check so live stream never waits on DB)
        let songDoc = null;
        try {
            songDoc = await Promise.race([
                songModel.findOne({ youtubeVideoId: videoId }).lean(),
                new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 600)),
            ]);
        } catch (_) {
            songDoc = null;
        }

        const reqHost = req.get('host') || '';
        const isRender = reqHost.includes('onrender.com');
        const proto = isRender ? 'https' : (req.protocol || 'http');
        const hostUrl = `${proto}://${reqHost}`;
        const proxyStreamUrl = `${hostUrl}/api/youtube/stream/${videoId}`;

        // Construct high-performance streaming track object (avoids temporary garbage in MongoDB)
        // Note: 'file' points directly to proxyStreamUrl to avoid Google 403 IP-lock on mobile devices!
        const streamingSong = songDoc ? {
            ...songDoc.toObject(),
            file: proxyStreamUrl,
            proxyStreamUrl,
            directStreamUrl: formatUrl,
            isStreamingTrack: true,
        } : {
            _id: `yt-${videoId}`,
            id: `yt-${videoId}`,
            name: details.title,
            desc: `YouTube Track • ${details.artist}`,
            album: "YouTube Stream",
            artist: details.artist,
            image: details.image,
            file: proxyStreamUrl,
            proxyStreamUrl,
            directStreamUrl: formatUrl,
            originalFile: proxyStreamUrl,
            streamUrl96k: proxyStreamUrl,
            streamUrl128k: proxyStreamUrl,
            duration: details.duration,
            durationMillis: details.durationMillis,
            bitrate: details.bitrate,
            youtubeVideoId: videoId,
            isYoutubeSong: true,
            isStreamingTrack: true, // Marked so player and filters know this is an active live stream!
            mediaType: details.mediaType || 'song',
            typeNotice: details.typeNotice || '🎵 Music Track',
            isMovie: details.isMovie || false,
            isShort: details.isShort || false,
            isBackend: false,
        };

        return res.json({
            success: true,
            message: `Ready to play: ${details.title}`,
            song: streamingSong,
            directStreamUrl: formatUrl,
            proxyStreamUrl,
        });
    } catch (error) {
        console.error("YouTube Resolve Error:", error.message);
        const causeMsg = error.cause ? ` (${error.cause?.message || error.cause})` : '';
        return res.status(500).json({
            success: false,
            message: `${error.message || "Failed to resolve YouTube audio stream"}${causeMsg}`,
        });
    }
};

// Diagnostic test endpoint to pinpoint ytdl solver state on Render / Cloud
export const debugYtdl = async (req, res) => {
    try {
        const clientResults = {};
        const clientsToTest = [
            { name: 'Tv', client: [Client.Tv] },
            { name: 'WebEmbedded', client: [Client.WebEmbedded] },
            { name: 'Mweb', client: [Client.Mweb] },
            { name: 'WebMusic', client: [Client.WebMusic] },
            { name: 'WebCreator', client: [Client.WebCreator] },
        ];

        for (const item of clientsToTest) {
            try {
                const y = new Ytdl({ clients: item.client, timeoutMs: 6000 });
                const info = await y.getInfo('dQw4w9WgXcQ');
                clientResults[item.name] = {
                    ok: true,
                    formatsCount: info.formats.length,
                    title: info.videoDetails.title
                };
            } catch (err) {
                clientResults[item.name] = {
                    ok: false,
                    error: err.message,
                    cause: err.cause?.message || null
                };
            }
        }

        return res.json({
            success: Object.values(clientResults).some(r => r.ok),
            clientResults,
        });
    } catch (outerErr) {
        return res.status(500).json({ error: outerErr.message });
    }
};

// 2. Proxy Stream Endpoint for smooth Range seeking & fallback
export const proxyStream = async (req, res) => {
    try {
        const { videoId } = req.params;
        if (!videoId) {
            return res.status(400).send("videoId required");
        }

        // Set Cross-Origin & Seeking Headers so mobile player (ExoPlayer) never encounters CORS issues
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Headers', 'Range');
        res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');
        res.setHeader('Accept-Ranges', 'bytes');

        let streamUrl = null;
        const cached = streamCache.get(videoId);
        if (cached && (Date.now() - cached.timestamp < 60 * 60 * 1000)) {
            streamUrl = cached.url;
        }

        const pre = chunkCache.get(videoId);
        const rangeHeader = req.headers.range;

        // ─── ACCELERATED PLAYBACK PATH (Instant 1-2s audio starts) ───────────
        // When mobile ExoPlayer probes (bytes=0-1) or requests the first chunk (bytes=0-524287 or bytes=0-),
        // serve directly from RAM pre-buffer in < 2ms!
        if (pre && pre.buffer) {
            const buf = pre.buffer;
            const total = pre.totalLength || (buf.length * 20);

            if (rangeHeader === 'bytes=0-1') {
                res.status(206);
                res.setHeader('Content-Range', `bytes 0-1/${total}`);
                res.setHeader('Content-Type', pre.contentType || 'audio/mp4');
                res.setHeader('Content-Length', 2);
                return res.end(buf.subarray(0, 2));
            }

            if (rangeHeader === 'bytes=0-524287' || rangeHeader === `bytes=0-${buf.length - 1}`) {
                res.status(206);
                res.setHeader('Content-Range', `bytes 0-${buf.length - 1}/${total}`);
                res.setHeader('Content-Type', pre.contentType || 'audio/mp4');
                res.setHeader('Content-Length', buf.length);
                return res.end(buf);
            }

            if (!rangeHeader || rangeHeader === 'bytes=0-') {
                res.status(206);
                res.setHeader('Content-Range', `bytes 0-${total - 1}/${total}`);
                res.setHeader('Content-Type', pre.contentType || 'audio/mp4');
                res.setHeader('Content-Length', total);
                res.write(buf);

                // Pipe remaining stream from byte offset seamlessly in the background
                const nextUrl = streamUrl || pre.streamUrl;
                if (nextUrl) {
                    try {
                        const nextUpstream = await fetch(nextUrl, {
                            headers: { range: `bytes=${buf.length}-` },
                        });
                        if (nextUpstream.ok && nextUpstream.body) {
                            const bodyStream = Readable.fromWeb(nextUpstream.body);
                            req.on('close', () => {
                                try { bodyStream.destroy(); } catch (_) {}
                            });
                            return bodyStream.pipe(res);
                        }
                    } catch (_) {}
                }
                return res.end();
            }
        }

        const getFreshFormat = async () => {
            const info = await fetchYouTubeInfo(videoId);
            const lengthSec = parseInt(info?.videoDetails?.lengthSeconds, 10) || 180;
            const isLong = lengthSec > 900; // > 15 mins (podcast/movie/long mix)

            // Prioritize M4A/AAC for long podcasts/videos (instant hardware decoding on Android)
            let format = null;
            if (isLong) {
                format = chooseFormat(info.formats, {
                    filter: (f) => f.container === 'mp4' && f.hasAudio && !f.hasVideo,
                    quality: 'highestaudio',
                }) || chooseFormat(info.formats, {
                    filter: (f) => f.hasAudio && !f.hasVideo,
                    quality: 'highestaudio',
                });
            } else {
                format = chooseFormat(info.formats, {
                    filter: (f) => f.hasAudio && !f.hasVideo,
                    quality: 'highestaudio',
                }) || chooseFormat(info.formats, {
                    filter: (f) => f.hasAudio,
                    quality: 'highestaudio',
                });
            }

            if (format?.url) {
                streamCache.set(videoId, { url: format.url, details: {}, timestamp: Date.now() });
                prefetchInitialChunk(videoId, format.url);
                return format.url;
            }
            return null;
        };

        if (!streamUrl) {
            streamUrl = await getFreshFormat();
        }

        const headers = {};
        if (req.headers.range) {
            headers.range = req.headers.range;
        }

        let upstream = null;
        if (streamUrl) {
            try {
                upstream = await fetch(streamUrl, { headers });
            } catch (_) {}
        }

        // If upstream expired (403 Forbidden) or rejected, evict cache and retry once with fresh stream
        if (!upstream || upstream.status === 403 || !upstream.ok) {
            console.log(`[ProxyStream] Stream rejected (HTTP ${upstream?.status}) for ${videoId}, re-fetching fresh format...`);
            streamCache.delete(videoId);
            try {
                streamUrl = await getFreshFormat();
                if (streamUrl) {
                    upstream = await fetch(streamUrl, { headers });
                }
            } catch (_) {}
        }

        // PRIMARY SUCCESS PATH: Pipe fast HTTP 206 Partial Content / 200 CDN stream
        if (upstream && upstream.ok && upstream.body) {
            res.status(upstream.status);
            for (const [key, val] of upstream.headers.entries()) {
                if (['content-range', 'content-length', 'content-type', 'accept-ranges'].includes(key.toLowerCase())) {
                    res.setHeader(key, val);
                }
            }

            const bodyStream = Readable.fromWeb(upstream.body);
            req.on('close', () => {
                try { bodyStream.destroy(); } catch (_) {}
            });
            return bodyStream.pipe(res);
        }

        // SECONDARY ULTIMATE FALLBACK: If direct CDN link blocked, try yt-dlp again for fresh URL
        console.log(`[ProxyStream] CDN stream unavailable for ${videoId}, trying yt-dlp fresh resolve...`);
        try {
            const freshInfo = await resolveWithYtDlp(videoId);
            const freshFmt = freshInfo?.formats?.[0];
            if (freshFmt?.url) {
                streamCache.set(videoId, { url: freshFmt.url, details: {}, timestamp: Date.now() });
                const freshUpstream = await fetch(freshFmt.url, { headers });
                if (freshUpstream.ok && freshUpstream.body) {
                    res.status(freshUpstream.status || 200);
                    for (const [key, val] of freshUpstream.headers.entries()) {
                        if (['content-range', 'content-length', 'content-type', 'accept-ranges'].includes(key.toLowerCase())) {
                            res.setHeader(key, val);
                        }
                    }
                    const freshBody = Readable.fromWeb(freshUpstream.body);
                    req.on('close', () => { try { freshBody.destroy(); } catch (_) {} });
                    return freshBody.pipe(res);
                }
            }
        } catch (ytDlpErr) {
            console.error(`[ProxyStream] yt-dlp fallback failed for ${videoId}:`, ytDlpErr.message);
        }

        // LAST RESORT: Stream through ytdl.download (only works on residential IPs)
        try {
            const ytdl = new Ytdl({ timeoutMs: 15000, cookie: process.env.YOUTUBE_COOKIE || undefined });
            const dlStream = ytdl.download(videoId, {
                filter: (f) => f.hasAudio && !f.hasVideo,
            });
            res.setHeader('Content-Type', 'audio/mpeg');
            res.setHeader('Accept-Ranges', 'bytes');
            req.on('close', () => {
                try { dlStream.destroy(); } catch (_) {}
            });
            return dlStream.pipe(res);
        } catch (dlErr) {
            console.error(`[ProxyStream] All streaming options exhausted for ${videoId}:`, dlErr.message);
            return res.status(500).send("Upstream audio stream unavailable: " + dlErr.message);
        }
    } catch (error) {
        console.error("YouTube Proxy Stream Error:", error.message);
        if (!res.headersSent) {
            res.status(500).send("Stream error: " + error.message);
        }
    }
};

// 3. Direct Fast Device Download Endpoint (Streams as .mp3 attachment for one-click downloading)
export const downloadYouTube = async (req, res) => {
    try {
        const { videoId } = req.params;
        if (!videoId) {
            return res.status(400).send("videoId required");
        }

        let streamUrl = null;
        let title = "YouTube Audio Track";

        const cached = streamCache.get(videoId);
        if (cached && (Date.now() - cached.timestamp < 2 * 60 * 60 * 1000)) {
            streamUrl = cached.url;
            title = cached.details?.title || title;
        } else {
            const info = await fetchYouTubeInfo(videoId);
            const format = chooseFormat(info.formats, {
                filter: (f) => f.hasAudio && !f.hasVideo,
                quality: 'highestaudio',
            }) || chooseFormat(info.formats, {
                filter: (f) => f.hasAudio,
                quality: 'highestaudio',
            });
            if (format?.url) {
                streamUrl = format.url;
                title = info.videoDetails?.title || title;
                streamCache.set(videoId, {
                    url: format.url,
                    details: { title },
                    timestamp: Date.now(),
                });
            }
        }

        const safeFilename = title.replace(/[^\w\s.-]/gi, '').trim().replace(/\s+/g, '_') || 'YouTube_Song';
        res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}.mp3"`);
        res.setHeader('Content-Type', 'audio/mpeg');

        let upstream = null;
        if (streamUrl) {
            try {
                upstream = await fetch(streamUrl);
            } catch (_) {}
        }

        // If direct stream succeeds, stream from CDN
        if (upstream && upstream.ok && upstream.body) {
            const contentLength = upstream.headers.get('content-length');
            if (contentLength) {
                res.setHeader('Content-Length', contentLength);
            }
            const bodyStream = Readable.fromWeb(upstream.body);
            req.on('close', () => {
                try { bodyStream.destroy(); } catch (_) {}
            });
            return bodyStream.pipe(res);
        }

        // Fallback: Stream directly using ytdl.download
        console.log(`[DownloadYouTube] CDN stream failed, falling back to ytdl.download for ${videoId}...`);
        const ytdl = new Ytdl({ timeoutMs: 15000, cookie: process.env.YOUTUBE_COOKIE || undefined });
        const dlStream = ytdl.download(videoId, {
            filter: (f) => f.hasAudio && !f.hasVideo,
        });
        req.on('close', () => {
            try { dlStream.destroy(); } catch (_) {}
        });
        return dlStream.pipe(res);
    } catch (error) {
        console.error("YouTube Download Error:", error.message);
        if (!res.headersSent) {
            res.status(500).send("Download error: " + error.message);
        }
    }
};

// 3. Admin YouTube Import to Playlist or as Single Track
export const importYouTubeAdmin = async (req, res) => {
    try {
        const {
            url,
            name,
            artist,
            desc,
            destinationType,
            playlistId,
            album,
            videoStartTime,
            videoEndTime,
            videoSongDelay,
            fullscreenImage,
            imageDisplayMode,
        } = req.body;

        if (!url || typeof url !== 'string') {
            return res.status(400).json({ success: false, message: "YouTube URL is required" });
        }

        const videoId = extractVideoId(url);
        if (!videoId) {
            return res.status(400).json({ success: false, message: "Invalid YouTube URL or video ID" });
        }

        const files = req.files || [];
        const customImageFile = Array.isArray(files) ? files.find(f => f.fieldname === 'image') : req.files?.image?.[0];
        const videoFile = Array.isArray(files) ? files.find(f => f.fieldname === 'video') : req.files?.video?.[0];

        // 1. Resolve YouTube stream & metadata
        let formatUrl = null;
        let details = null;
        const cached = streamCache.get(videoId);
        if (cached && (Date.now() - cached.timestamp < 2 * 60 * 60 * 1000)) {
            formatUrl = cached.url;
            details = cached.details;
        } else {
            const info = await fetchYouTubeInfo(videoId);
            const format = chooseFormat(info.formats, {
                filter: (f) => f.hasAudio && !f.hasVideo,
                quality: 'highestaudio',
            }) || chooseFormat(info.formats, {
                filter: (f) => f.hasAudio,
                quality: 'highestaudio',
            });

            if (!format || !format.url) {
                return res.status(422).json({ success: false, message: "Could not extract playable audio from this YouTube link" });
            }

            formatUrl = format.url;
            const lengthSec = parseInt(info.videoDetails.lengthSeconds, 10) || 180;
            const mins = Math.floor(lengthSec / 60);
            const secs = lengthSec % 60;
            const duration = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
            const thumbs = info.videoDetails.thumbnails || [];
            const image = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

            details = {
                title: info.videoDetails.title || "YouTube Track",
                artist: info.videoDetails.author?.name || "YouTube Artist",
                desc: (info.videoDetails.description || "").slice(0, 180),
                duration,
                durationMillis: lengthSec * 1000,
                image,
                bitrate: format.audioBitrate ? format.audioBitrate * 1000 : 128000,
            };

            streamCache.set(videoId, { url: formatUrl, details, timestamp: Date.now() });
        }

        // 2. Custom Artwork Image handling
        let finalImageUrl = details.image;
        if (customImageFile) {
            try {
                const imgUpload = await cloudinary.uploader.upload(customImageFile.path, {
                    resource_type: "image",
                    folder: "pulsesound/covers",
                    format: "webp",
                    transformation: [{ width: 800, height: 800, crop: "limit", quality: "auto:good" }],
                });
                finalImageUrl = imgUpload.secure_url;
            } catch (err) {
                console.error("Custom artwork upload error:", err.message);
            } finally {
                try { fs.unlinkSync(customImageFile.path); } catch (_) {}
            }
        }

        // 3. Optional Video Canvas handling
        let videoUrl = "";
        let videoPublicId = "";
        if (videoFile) {
            try {
                const vUpload = await uploadVideoFast(videoFile.path);
                videoUrl = vUpload?.secure_url || "";
                videoPublicId = vUpload?.public_id || "";
            } catch (vErr) {
                console.error("Video canvas upload error:", vErr.message);
            } finally {
                try { fs.unlinkSync(videoFile.path); } catch (_) {}
            }
        }

        // 3.1 Permanent Cloudinary Audio Upload (Ensures link never expires and no bot blocks)
        let permanentAudioUrl = formatUrl;
        try {
            console.log(`[importYouTubeAdmin] Streaming audio to Cloudinary for permanent storage (${videoId})...`);
            const audioUpload = await new Promise(async (resolve, reject) => {
                const upstream = await fetch(formatUrl);
                if (!upstream.ok || !upstream.body) {
                    return reject(new Error(`Failed to fetch upstream audio: ${upstream.status}`));
                }
                const cldStream = cloudinary.uploader.upload_stream(
                    {
                        resource_type: "video",
                        folder: "pulsesound/audio",
                        format: "mp3",
                    },
                    (err, result) => {
                        if (err) return reject(err);
                        resolve(result);
                    }
                );
                Readable.fromWeb(upstream.body).pipe(cldStream);
            });
            if (audioUpload?.secure_url) {
                permanentAudioUrl = audioUpload.secure_url;
                console.log(`[importYouTubeAdmin] Permanent Cloudinary audio saved: ${permanentAudioUrl}`);
            }
        } catch (uploadErr) {
            console.warn(`[importYouTubeAdmin] Cloudinary audio upload note:`, uploadErr.message);
        }

        // 4. Resolve Album or Playlist
        const isAddToPlaylist = destinationType === 'playlist' && Boolean(playlistId);
        let targetPlaylist = null;
        let albumName = album || "Single";

        if (isAddToPlaylist) {
            targetPlaylist = await playlistModel.findById(playlistId);
            if (!targetPlaylist) {
                return res.status(404).json({ success: false, message: "Target playlist not found" });
            }
            albumName = targetPlaylist.name;
        }

        const isFullscreen = Boolean(
            fullscreenImage === true ||
            fullscreenImage === 'true' ||
            imageDisplayMode === 'fullscreen'
        );

        // 5. Create Song Document
        const newSong = new songModel({
            name: (name || details.title).trim(),
            desc: (desc || details.desc || `YouTube track by ${artist || details.artist}`).trim(),
            album: albumName,
            artist: (artist || details.artist).trim(),
            image: finalImageUrl,
            file: permanentAudioUrl,
            originalFile: permanentAudioUrl,
            streamUrl96k: permanentAudioUrl,
            streamUrl128k: permanentAudioUrl,
            duration: details.duration,
            durationMillis: details.durationMillis,
            bitrate: details.bitrate,
            youtubeVideoId: videoId,
            isYoutubeSong: true,
            isPlaylistOnly: isAddToPlaylist,
            playlistId: isAddToPlaylist ? targetPlaylist._id : undefined,
            video: videoUrl,
            videoPublicId: videoPublicId,
            videoStartTime: Number(videoStartTime) || 0,
            videoEndTime: Number(videoEndTime) || 0,
            videoSongDelay: Number(videoSongDelay) || 5,
            fullscreenImage: isFullscreen,
            imageDisplayMode: isFullscreen ? 'fullscreen' : 'regular',
        });

        await newSong.save();

        // 6. If added to playlist, push song ID and save playlist
        if (isAddToPlaylist && targetPlaylist) {
            targetPlaylist.songs = [...(targetPlaylist.songs || []), newSong._id];
            await targetPlaylist.save();
        }

        return res.json({
            success: true,
            message: isAddToPlaylist
                ? `Track "${newSong.name}" imported and added to playlist "${targetPlaylist.name}"!`
                : `Track "${newSong.name}" imported as a Single song!`,
            song: newSong,
            playlist: targetPlaylist,
        });
    } catch (error) {
        console.error("Admin YouTube Import Error:", error.message);
        return res.status(500).json({ success: false, message: error.message || "Failed to import YouTube track" });
    }
};

