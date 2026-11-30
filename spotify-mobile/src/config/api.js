import { NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Network from 'expo-network';

// Dynamically extract the Metro host IP that Expo used to serve the bundle
const getHostFromExpo = () => {
  try {
    const scriptURL = NativeModules?.SourceCode?.scriptURL;
    if (scriptURL) {
      const match = scriptURL.match(/:\/\/([^:\/]+)/);
      if (match && match[1] && match[1] !== 'localhost' && match[1] !== '127.0.0.1') {
        return match[1];
      }
    }
  } catch (_) {}
  return null;
};

let customServerHost = null;
let dynamicSubnetHosts = [];

// Dynamically derive LAN candidates from the phone's current Wi-Fi/hotspot IP subnet
export const discoverDynamicSubnetHosts = async () => {
  try {
    const phoneIp = await Network.getIpAddressAsync();
    if (phoneIp && typeof phoneIp === 'string' && phoneIp.includes('.')) {
      const lastDot = phoneIp.lastIndexOf('.');
      const subnet = phoneIp.substring(0, lastDot);
      const candidates = [
        `http://${subnet}.4:4000`,
        `http://${subnet}.2:4000`,
        `http://${subnet}.1:4000`,
        `http://${subnet}.3:4000`,
        `http://${subnet}.5:4000`,
        `http://${subnet}.100:4000`,
      ];
      dynamicSubnetHosts = candidates;
      return candidates;
    }
  } catch (_) {}
  return [];
};

// Immediate eager discovery on module load
try {
  discoverDynamicSubnetHosts().catch(() => {});
} catch (_) {}

// Immediately restore custom server IP preference if configured by user
try {
  AsyncStorage.getItem('@pulse_custom_server_ip')
    .then((saved) => {
      if (saved && typeof saved === 'string' && saved.trim().length > 0) {
        let cleaned = saved.trim();
        if (!cleaned.startsWith('http://') && !cleaned.startsWith('https://')) {
          cleaned = `http://${cleaned}`;
        }
        if (!cleaned.slice(8).includes(':') && !cleaned.includes('onrender.com')) {
          cleaned = `${cleaned}:4000`;
        }
        customServerHost = cleaned;
      }
    })
    .catch(() => {});
} catch (_) {}

export const setCustomServerHost = async (hostOrIp) => {
  if (!hostOrIp || typeof hostOrIp !== 'string' || !hostOrIp.trim()) {
    customServerHost = null;
    await AsyncStorage.removeItem('@pulse_custom_server_ip').catch(() => {});
    return null;
  }
  let cleaned = hostOrIp.trim();
  if (!cleaned.startsWith('http://') && !cleaned.startsWith('https://')) {
    cleaned = `http://${cleaned}`;
  }
  if (!cleaned.slice(8).includes(':') && !cleaned.includes('onrender.com')) {
    cleaned = `${cleaned}:4000`;
  }
  customServerHost = cleaned;
  cachedWorkingHost = cleaned;
  await AsyncStorage.setItem('@pulse_custom_server_ip', cleaned).catch(() => {});
  await AsyncStorage.setItem('@pulse_cached_working_host', cleaned).catch(() => {});
  return cleaned;
};

export const getCustomServerHost = () => customServerHost;

// Build candidate list of backend hosts
export const getCandidateHosts = () => {
  const expoHost = getHostFromExpo();
  const list = [];
  const isDev = typeof __DEV__ !== 'undefined' ? Boolean(__DEV__) : false;

  // 0. Explicit user-configured custom server IP
  if (customServerHost) {
    list.push(customServerHost);
  }

  // In production standalone APK builds, prioritize the 24/7 Cloud Render backend immediately!
  if (!isDev) {
    list.push('https://pulsesound.onrender.com');
  }

  // 1. Current Machine IP on local Wi-Fi (for phone & local dev)
  list.push('http://10.13.120.4:4000');
  list.push('http://10.63.239.4:4000');
  list.push('http://10.92.55.4:4000');

  // 2. Dynamic subnet hosts derived from phone's actual Wi-Fi/Hotspot IP
  if (Array.isArray(dynamicSubnetHosts) && dynamicSubnetHosts.length > 0) {
    dynamicSubnetHosts.forEach((h) => list.push(h));
  }

  // 3. Common LAN IP candidates
  list.push('http://192.168.1.4:4000');
  list.push('http://192.168.0.4:4000');
  list.push('http://192.168.1.2:4000');
  list.push('http://192.168.0.2:4000');

  // 4. Metro host if different and not an emulator loopback
  if (expoHost && !list.includes(`http://${expoHost}:4000`) && expoHost !== '10.0.2.2' && expoHost !== 'localhost') {
    list.push(`http://${expoHost}:4000`);
  }

  // 5. Cloud Production Server (in development mode, tried after local Wi-Fi)
  if (isDev) {
    list.push('https://pulsesound.onrender.com');
  }

  // Emulator loopback ONLY if running in an Android Studio emulator during active dev
  if (isDev && Platform.OS === 'android') {
    list.push('http://10.0.2.2:4000');
  }

  // Localhost ONLY for Web / Simulator / Desktop - NEVER for physical Android
  if (Platform.OS !== 'android') {
    list.push('http://localhost:4000');
  }

  return Array.from(new Set(list));
};

// Auto-detect live backend server on local Wi-Fi network
export const autoDetectLocalServer = async () => {
  await discoverDynamicSubnetHosts().catch(() => {});
  const isDev = typeof __DEV__ !== 'undefined' ? Boolean(__DEV__) : false;
  const candidates = isDev ? [
    'http://10.13.120.4:4000',
    'http://10.63.239.4:4000',
    'http://10.92.55.4:4000',
    ...(dynamicSubnetHosts || []),
    'http://192.168.1.4:4000',
    'http://192.168.0.4:4000',
    'https://pulsesound.onrender.com',
  ] : [
    'https://pulsesound.onrender.com',
    'http://10.13.120.4:4000',
    'http://10.63.239.4:4000',
    ...(dynamicSubnetHosts || []),
  ];
  const expoHost = getHostFromExpo();
  if (expoHost && !candidates.includes(`http://${expoHost}:4000`)) {
    candidates.unshift(`http://${expoHost}:4000`);
  }
  if (customServerHost && !candidates.includes(customServerHost)) {
    candidates.unshift(customServerHost);
  }

  const uniqueCandidates = Array.from(new Set(candidates));

  for (const host of uniqueCandidates) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 1200);
      const res = await fetch(`${host}/api/song/list`, { signal: ctrl.signal });
      clearTimeout(t);
      if (res.ok) {
        await setCustomServerHost(host);
        return { success: true, host };
      }
    } catch (_) {}
  }
  return { success: false };
};

let cachedWorkingHost = null;

// Immediately restore last working host from AsyncStorage, purging stale emulator loopbacks
try {
  AsyncStorage.getItem('@pulse_cached_working_host')
    .then((saved) => {
      if (saved && typeof saved === 'string' && saved.startsWith('http')) {
        if (!saved.includes('10.0.2.2') && !saved.includes('localhost') && !saved.includes('127.0.0.1')) {
          cachedWorkingHost = saved;
        } else {
          AsyncStorage.removeItem('@pulse_cached_working_host').catch(() => {});
        }
      }
    })
    .catch(() => {});
} catch (_) {}

export const setWorkingHost = (host) => {
  if (host && typeof host === 'string') {
    if (host.includes('10.0.2.2') || host.includes('localhost') || host.includes('127.0.0.1')) {
      return; // Never persist emulator or loopback as working host on physical device
    }
    cachedWorkingHost = host;
    try {
      AsyncStorage.setItem('@pulse_cached_working_host', host).catch(() => {});
    } catch (_) {}
  }
};

// ─── Render Cold-Start Killer ────────────────────────────────────────────────
// App launch hote hi Render backend ko ping karo — free tier 15min baad sleep
// jaata hai, yeh warmup request usse jagate rehta hai silently.
export const warmUpBackend = () => {
  try {
    const RENDER_HOST = 'https://pulsesound.onrender.com';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    fetch(`${RENDER_HOST}/api/song/list`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
      .then(() => clearTimeout(timer))
      .catch(() => clearTimeout(timer));
  } catch (_) {}
};

// Keep Render warm every 9 minutes (free tier sleeps after ~15 min inactivity)
let _keepAliveInterval = null;
export const startKeepAlive = () => {
  try {
    if (_keepAliveInterval) return;
    warmUpBackend(); // immediate ping
    _keepAliveInterval = setInterval(() => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        fetch('https://pulsesound.onrender.com/api/song/list', {
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        })
          .then(() => clearTimeout(timer))
          .catch(() => clearTimeout(timer));
      } catch (_) {}
    }, 9 * 60 * 1000); // every 9 min
  } catch (_) {}
};

// Helper to extract 11-char YouTube Video ID from any URL or raw ID
export const extractYouTubeVideoId = (input) => {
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

// Instant 150ms YouTube oEmbed Metadata Fetcher (Zero bot checks, Google Official API)
export const fetchYouTubeOEmbed = async (urlOrId) => {
  try {
    const videoId = extractYouTubeVideoId(urlOrId);
    if (!videoId) return null;
    const targetUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(targetUrl)}&format=json`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      return {
        videoId,
        title: (data.title || 'YouTube Track').trim(),
        author: (data.author_name || 'YouTube Artist').trim(),
        thumbnail: data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      };
    }
  } catch (_) {}
  return null;
};

// Resilient backend streaming proxy URL for YouTube tracks (bypasses Google's 403 IP locks)
export const getYouTubeProxyStreamUrl = (videoId) => {
  const isDev = typeof __DEV__ !== 'undefined' ? Boolean(__DEV__) : false;
  const defaultHost = isDev ? 'http://10.13.120.4:4000' : 'https://pulsesound.onrender.com';
  const host = cachedWorkingHost || defaultHost;
  return `${host}/api/youtube/stream/${videoId}`;
};

// Normalize backend album object for Pulse Sound UI
export const normalizeBackendAlbum = (album, index = 0) => {
  const imageSource = typeof album.image === 'string'
    ? { uri: album.image }
    : album.image?.uri
    ? { uri: album.image.uri }
    : album.image;

  const color = album.bgColour || album.bgColor || '#7C3AED';

  return {
    id: album._id || `backend-album-${index}`,
    _id: album._id,
    name: (album.name || 'Untitled Album').trim(),
    desc: album.desc || 'Uploaded Album',
    bgColor: color,
    accentColor: color,
    image: imageSource,
    isBackend: true,
  };
};

// Check whether a song is an obsolete predefined mock song, legacy test track, or dead/unwanted direct YouTube stream
export const isMockOrLegacySong = (s) => {
  if (!s || typeof s !== 'object') return true;
  const id = String(s._id || s.id || '').trim();
  const name = String(s.name || '').trim().toLowerCase();
  const desc = String(s.desc || '').trim().toLowerCase();
  const file = s.file;
  const originalFile = s.originalFile;
  const streamUrl96k = s.streamUrl96k;
  const streamUrl128k = s.streamUrl128k;

  const fileStr = typeof file === 'string' ? file : '';

  // Active user-initiated YouTube streaming tracks & offline downloaded tracks are ALWAYS playable — NEVER block them!
  if (
    s.isStreamingTrack === true ||
    s.isLiveStream === true ||
    s.isDownloaded === true ||
    s.isPermanent === true ||
    Boolean(s.localUri) ||
    id.startsWith('yt-') ||
    Boolean(s.proxyStreamUrl) ||
    fileStr.includes('/api/youtube/stream') ||
    fileStr.startsWith('file:')
  ) {
    return false;
  }

  // Predefined mock song numeric IDs (0, 1, 2) or mock identifiers
  if (id === '0' || id === '1' || id === '2' || s.id === 0 || s.id === 1 || s.id === 2) return true;
  if (id.startsWith('mock-') || id.startsWith('local-')) return true;

  // Mock song titles
  if (
    name === 'song one' ||
    name === 'song two' ||
    name === 'song three' ||
    name === 'song 1' ||
    name === 'song 2' ||
    name === 'song 3' ||
    name.startsWith('song one') ||
    name.startsWith('song two') ||
    name.startsWith('song three') ||
    name.startsWith('song 1') ||
    name.startsWith('song 2') ||
    name.startsWith('song 3')
  ) {
    return true;
  }

  // Predefined bundled asset number (from require('./song1.mp3'))
  if (typeof file === 'number') return true;

  // DEAD / UNWANTED DIRECT YOUTUBE STREAMS (Non-Cloudinary, expired googlevideo links)
  const origStr = typeof originalFile === 'string' ? originalFile : '';
  const s96Str = typeof streamUrl96k === 'string' ? streamUrl96k : '';
  const s128Str = typeof streamUrl128k === 'string' ? streamUrl128k : '';

  const anyUrl = `${fileStr} ${origStr} ${s96Str} ${s128Str}`;

  // If URL has googlevideo.com (the 50 dead YouTube songs with expired tokens)
  if (anyUrl.includes('googlevideo.com')) {
    return true;
  }

  // If track is marked as YouTube song but audio is NOT stored on Cloudinary and not a local file
  const isCloudinary = anyUrl.includes('res.cloudinary.com') || anyUrl.includes('cloudinary.com');
  const isLocalFile = fileStr.startsWith('file://') || fileStr.startsWith('/');
  if (Boolean(s.isYoutubeSong || s.youtubeVideoId) && !isCloudinary && !isLocalFile) {
    return true;
  }

  // Any raw YouTube link as audio file that is not hosted on Cloudinary
  if ((anyUrl.includes('youtube.com') || anyUrl.includes('youtu.be')) && !isCloudinary && !isLocalFile) {
    return true;
  }

  return false;
};

// Canonical song deduplication utility across the entire app
export const deduplicateSongs = (songsList) => {
  if (!Array.isArray(songsList)) return [];
  const seenIds = new Set();
  const seenAudioFiles = new Set();
  const result = [];

  for (const song of songsList) {
    if (!song || isMockOrLegacySong(song)) continue;
    const songId = String(song._id || song.id);
    const audioKey = typeof song.file === 'string'
      ? song.file.trim().toLowerCase()
      : null;

    if (seenIds.has(songId)) continue;
    if (audioKey && seenAudioFiles.has(audioKey)) continue;

    seenIds.add(songId);
    if (audioKey) seenAudioFiles.add(audioKey);
    result.push(song);
  }
  return result;
};

// Normalize backend song object for Pulse Sound UI
export const normalizeBackendSong = (song, index = 0) => {
  const imageSource = typeof song.image === 'string'
    ? { uri: song.image }
    : song.image?.uri
    ? { uri: song.image.uri }
    : song.image;

  const rawId = String(song._id || song.id || '');
  const ytVideoId = song.youtubeVideoId ||
    (rawId.startsWith('yt-') ? rawId.replace('yt-', '') : '') ||
    extractYouTubeVideoId(song.file) ||
    extractYouTubeVideoId(song.originalFile) ||
    '';

  const isYt = Boolean(song.isStreamingTrack || song.isYoutubeSong || ytVideoId || rawId.startsWith('yt-'));
  const isDev = typeof __DEV__ !== 'undefined' ? Boolean(__DEV__) : false;
  const defaultHost = isDev ? 'http://10.13.120.4:4000' : 'https://pulsesound.onrender.com';
  const host = cachedWorkingHost || defaultHost;

  let proxyUrl = song.proxyStreamUrl;
  if (!proxyUrl && ytVideoId) {
    proxyUrl = `${host}/api/youtube/stream/${ytVideoId}`;
  } else if (proxyUrl && proxyUrl.includes('localhost') && Platform.OS === 'android') {
    proxyUrl = proxyUrl.replace('localhost:4000', host.replace(/https?:\/\//, ''));
  }
  if (proxyUrl && proxyUrl.includes('onrender.com') && proxyUrl.startsWith('http://')) {
    proxyUrl = proxyUrl.replace('http://', 'https://');
  }

  // For YouTube tracks, if a direct stream URL was resolved from phone, use it directly (phone IP matches Google Video stream)
  const activeFile = song.directStreamUrl || ((isYt && proxyUrl) ? proxyUrl : (song.streamUrl96k || song.file));

  return {
    id: song._id || `backend-song-${index}`,
    _id: song._id,
    name: (song.name || 'Untitled Song').trim(),
    desc: song.desc || 'Uploaded Track',
    album: (song.album || 'Single').trim(),
    artist: (song.artist || 'Pulse Artist').trim(),
    duration: song.duration || '3:00',
    durationMillis: song.durationMillis || 180000,
    image: imageSource,
    file: activeFile,
    video: song.video || '',
    videoPublicId: song.videoPublicId || '',
    streamUrl96k: activeFile,
    streamUrl128k: activeFile,
    originalFile: activeFile,
    fileSize: song.fileSize || 0,
    youtubeVideoId: ytVideoId,
    directStreamUrl: song.directStreamUrl || (typeof activeFile === 'string' && activeFile.includes('googlevideo.com') ? activeFile : ''),
    isYoutubeSong: isYt,
    isStreamingTrack: isYt,
    proxyStreamUrl: proxyUrl || '',
    isBackend: Boolean(song.isBackend !== false && !isYt),
  };
};

// Normalize backend public playlist object for Pulse Sound UI
export const normalizeBackendPlaylist = (pl, index = 0) => {
  const imageSource = typeof pl.image === 'string'
    ? { uri: pl.image }
    : pl.image?.uri
    ? { uri: pl.image.uri }
    : pl.image;

  const color = pl.bgColour || pl.bgColor || '#7C3AED';

  const processedSongs = Array.isArray(pl.songs)
    ? pl.songs
        .filter(Boolean)
        .map((s, idx) => {
          if (!s || typeof s !== 'object') return s;
          return normalizeBackendSong(s, idx);
        })
        .filter((s) => !isMockOrLegacySong(s))
    : [];

  const songIds = processedSongs.map((s) => (s && typeof s === 'object' ? s._id || s.id : s));

  return {
    id: pl._id || `backend-playlist-${index}`,
    _id: pl._id,
    name: (pl.name || 'Public Playlist').trim(),
    desc: (pl.desc || 'Curated Playlist').trim(),
    theory: (pl.theory || '').trim(),
    image: imageSource,
    bgColour: color,
    bgColor: color,
    gradient: [color, '#0E111E'],
    songs: processedSongs,
    songIds,
    isPublic: true,
    isCurated: true,
    isBackend: true,
    createdAt: pl.createdAt,
  };
};

// Fetch all songs, albums, and public playlists from the live backend with parallel requests
export const fetchLiveBackendData = async () => {
  const hosts = cachedWorkingHost ? [cachedWorkingHost, ...getCandidateHosts()] : getCandidateHosts();
  const uniqueHosts = Array.from(new Set(hosts));

  for (const host of uniqueHosts) {
    try {
      const controller = new AbortController();
      // 6s timeout — Render warms up in ~3-5s once alive; cold-start handled by warmUpBackend()
      const timer = setTimeout(() => controller.abort(), 6000);

      // Fetch albums, songs, and public playlists simultaneously in parallel
      const [albumsRes, songsRes, playlistsRes] = await Promise.all([
        fetch(`${host}/api/album/list`, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        }).catch(() => null),
        fetch(`${host}/api/song/list`, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        }).catch(() => null),
        fetch(`${host}/api/playlist/list`, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        }).catch(() => null),
      ]);
      clearTimeout(timer);

      if (albumsRes && albumsRes.ok) {
        const albumsJson = await albumsRes.json().catch(() => null);
        let songsJson = null;
        let playlistsJson = null;

        if (songsRes && songsRes.ok) {
          songsJson = await songsRes.json().catch(() => null);
        }
        if (playlistsRes && playlistsRes.ok) {
          playlistsJson = await playlistsRes.json().catch(() => null);
        }

        if (albumsJson && albumsJson.success) {
          setWorkingHost(host);

          let backendSongs = [];
          if (songsJson && songsJson.success && Array.isArray(songsJson.songs)) {
            backendSongs = songsJson.songs
              .filter((s) => !isMockOrLegacySong(s))
              .map(normalizeBackendSong);
          }

          const backendAlbums = Array.isArray(albumsJson.albums)
            ? albumsJson.albums.map(normalizeBackendAlbum)
            : [];

          let backendPlaylists = [];
          if (playlistsJson && playlistsJson.success && Array.isArray(playlistsJson.playlists)) {
            backendPlaylists = playlistsJson.playlists.map(normalizeBackendPlaylist);
          }

          // Persist catalogue to offline cache so it is immediately available in Airplane Mode
          try {
            AsyncStorage.setItem(
              '@pulse_sound_cached_catalogue',
              JSON.stringify({
                songs: backendSongs,
                albums: backendAlbums,
                playlists: backendPlaylists,
                cachedAt: Date.now(),
              })
            ).catch(() => {});
          } catch (_) {}

          return {
            success: true,
            host,
            songs: backendSongs,
            albums: backendAlbums,
            playlists: backendPlaylists,
          };
        }
      }
    } catch (_) {}
  }

  // Fallback to local offline cached catalogue if internet is unavailable
  try {
    const cachedRaw = await AsyncStorage.getItem('@pulse_sound_cached_catalogue');
    if (cachedRaw) {
      const parsed = JSON.parse(cachedRaw);
      if (parsed && (Array.isArray(parsed.songs) || Array.isArray(parsed.albums) || Array.isArray(parsed.playlists))) {
        const cleanOfflineSongs = (parsed.songs || []).filter((s) => !isMockOrLegacySong(s));

        return {
          success: true,
          isOfflineCache: true,
          songs: cleanOfflineSongs,
          albums: parsed.albums || [],
          playlists: parsed.playlists || [],
        };
      }
    }
  } catch (_) {}

  return {
    success: false,
    songs: [],
    albums: [],
    playlists: [],
  };
};

// Generic resilient POST request for authentication and onboarding survey
export const postAuthRequest = async (endpoint, body) => {
  const hosts = cachedWorkingHost ? [cachedWorkingHost, ...getCandidateHosts()] : getCandidateHosts();
  const uniqueHosts = Array.from(new Set(hosts));

  let lastError = 'Unable to connect to server. Please check your internet connection.';

  for (const host of uniqueHosts) {
    try {
      const isLocal = host.includes('10.') || host.includes('192.168.') || host.includes('10.0.2.2') || host.includes('localhost');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), isLocal ? 3500 : 7000);

      const res = await fetch(`${host}${endpoint}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timer);

      const json = await res.json().catch(() => null);
      if (json) {
        setWorkingHost(host);
        return json;
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        const msg = String(err?.message || '');
        if (msg.includes('ConnectException') || msg.includes('failed to connect') || msg.includes('Network request failed') || msg.includes('localhost')) {
          lastError = 'Unable to reach backend server. Please verify your internet connection.';
        } else {
          lastError = msg;
        }
      }
    }
  }

  return { success: false, message: lastError };
};

// ─── Direct Mobile YouTube Resolver (Zero Server Dependency) ────────────────
// Direct InnerTube fetch right from the user's phone (residential IP / mobile carrier)
// Bypasses datacenter blocks, works without laptop running, works on any Wi-Fi or mobile data
const MOBILE_YT_CLIENTS = [
  {
    name: 'ANDROID_VR',
    userAgent: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
    context: {
      client: {
        clientName: 'ANDROID_VR',
        clientVersion: '1.60.19',
        deviceMake: 'Oculus',
        deviceModel: 'Quest 3',
        osName: 'Android',
        osVersion: '12L',
        androidSdkVersion: 32,
        hl: 'en',
        gl: 'IN',
      },
    },
  },
  {
    name: 'IOS',
    userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
    context: {
      client: {
        clientName: 'IOS',
        clientVersion: '20.10.4',
        deviceMake: 'Apple',
        deviceModel: 'iPhone16,2',
        osName: 'iPhone',
        osVersion: '18.3.2.22D82',
        hl: 'en',
        gl: 'IN',
      },
    },
  },
];

export const resolveYouTubeDirectFromPhone = async (urlOrVideoId) => {
  const videoId = extractYouTubeVideoId(urlOrVideoId);
  if (!videoId) return null;

  for (const client of MOBILE_YT_CLIENTS) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': client.userAgent,
        },
        body: JSON.stringify({
          context: client.context,
          videoId,
          contentCheckOk: true,
          racyCheckOk: true,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) continue;

      const data = await res.json();
      if (data.playabilityStatus?.status !== 'OK') continue;

      const allFormats = [
        ...(data.streamingData?.adaptiveFormats || []),
        ...(data.streamingData?.formats || []),
      ];

      // Prioritize m4a / mp4 audio formats (instant ExoPlayer hardware decode on Android)
      const audioFormats = allFormats
        .filter((f) => f.url && String(f.mimeType).includes('audio/'))
        .sort((a, b) => {
          const aIsMp4 = String(a.mimeType).includes('mp4') ? 1 : 0;
          const bIsMp4 = String(b.mimeType).includes('mp4') ? 1 : 0;
          if (bIsMp4 !== aIsMp4) return bIsMp4 - aIsMp4;
          return (b.bitrate || 0) - (a.bitrate || 0);
        });

      if (audioFormats.length === 0) continue;

      const bestFormat = audioFormats[0];
      const details = data.videoDetails || {};
      const lengthSec = parseInt(details.lengthSeconds, 10) || 180;
      const mins = Math.floor(lengthSec / 60);
      const secs = lengthSec % 60;
      const duration = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
      const image = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

      return {
        _id: `yt-${videoId}`,
        id: `yt-${videoId}`,
        name: details.title || 'YouTube Track',
        desc: `YouTube Track • ${details.author || 'YouTube Artist'}`,
        album: 'YouTube Stream',
        artist: details.author || 'YouTube Artist',
        image: { uri: image },
        file: bestFormat.url,
        directStreamUrl: bestFormat.url,
        proxyStreamUrl: bestFormat.url,
        streamUrl96k: bestFormat.url,
        streamUrl128k: bestFormat.url,
        originalFile: bestFormat.url,
        duration,
        durationMillis: lengthSec * 1000,
        bitrate: bestFormat.bitrate || 128000,
        youtubeVideoId: videoId,
        isYoutubeSong: true,
        isStreamingTrack: true,
        mediaType: 'song',
        typeNotice: '🎵 High-Quality Music Stream',
        isBackend: false,
      };
    } catch (_) {}
  }
  return null;
};

// Resilient API request to resolve a YouTube link into a Playable Song in 1-2s
export const resolveYouTubeTrack = async (url) => {
  // 1. FAST PRIMARY: Direct resolution right from phone's residential network (Jio/Airtel/Wi-Fi)
  // Takes ~300-500ms, completely independent of laptop, same Wi-Fi, or Render cloud!
  try {
    const directSong = await resolveYouTubeDirectFromPhone(url);
    if (directSong && directSong.file) {
      return {
        success: true,
        song: directSong,
        message: `Ready to play: ${directSong.name}`,
      };
    }
  } catch (_) {}

  // 2. FALLBACK: Backend server resolution (if local backend is running or user customized server IP)
  if (!dynamicSubnetHosts || dynamicSubnetHosts.length === 0) {
    try {
      await Promise.race([
        discoverDynamicSubnetHosts(),
        new Promise((r) => setTimeout(r, 400)),
      ]);
    } catch (_) {}
  }

  const hosts = cachedWorkingHost ? [cachedWorkingHost, ...getCandidateHosts()] : getCandidateHosts();
  const uniqueHosts = Array.from(new Set(hosts));

  if (uniqueHosts.length === 0) {
    return { success: false, message: 'No streaming server configured.' };
  }

  const isLocalHost = (h) =>
    h.includes('10.') ||
    h.includes('192.168.') ||
    h.includes('172.') ||
    h.includes('10.0.2.2') ||
    h.includes('localhost');

  let lastError = 'Could not connect to stream resolver. Please check your internet connection.';

  for (const host of uniqueHosts) {
    try {
      const isRender = host.includes('onrender.com');
      // Render cloud instances may be waking up from free-tier sleep; give up to 18s so first cold start completes.
      const timeoutMs = isLocalHost(host) ? 5000 : (isRender ? 18000 : 8000);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      let res = await fetch(`${host}/api/youtube/resolve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ url }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      // If Render was cold-sleeping and returned gateway waking status (502/503), retry once after a short breath
      if (isRender && (res.status === 502 || res.status === 503 || res.status === 504)) {
        await new Promise((r) => setTimeout(r, 1500));
        const retryCtrl = new AbortController();
        const retryTimer = setTimeout(() => retryCtrl.abort(), 12000);
        res = await fetch(`${host}/api/youtube/resolve`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ url }),
          signal: retryCtrl.signal,
        });
        clearTimeout(retryTimer);
      }

      const json = await res.json().catch(() => null);
      if (json) {
        if (json.success && json.song) {
          setWorkingHost(host);
          return {
            success: true,
            song: normalizeBackendSong(json.song),
            message: json.message,
          };
        }
        return {
          success: false,
          message: json.message || 'Unable to extract audio from this YouTube link.',
        };
      }
    } catch (err) {
      const msg = String(err?.message || '');
      const isAbort = err.name === 'AbortError' || msg.includes('cancel') || msg.includes('abort');
      if (isAbort) {
        lastError = `Connection timed out (${host.replace('http://', '')}).`;
      } else if (
        msg.includes('ConnectException') ||
        msg.includes('failed to connect') ||
        msg.includes('Network request failed') ||
        msg.includes('ECONNREFUSED') ||
        msg.includes('CLEARTEXT') ||
        msg.includes('UnknownServiceException') ||
        msg.includes('localhost')
      ) {
        lastError = `Could not reach ${host.replace('http://', '')}. Please verify your device and PC are on the same Wi-Fi.`;
      } else {
        lastError = msg;
      }
    }
  }

  const isDev = typeof __DEV__ !== 'undefined' ? Boolean(__DEV__) : false;
  if (lastError.includes('timed out') || lastError.includes('failed to connect') || lastError.includes('ConnectException') || lastError.includes('Could not reach')) {
    lastError = isDev
      ? 'Unable to reach backend stream server. Please ensure backend is running (Laptop IP: 10.13.120.4:4000) and both devices are connected to the same Wi-Fi or mobile hotspot.'
      : 'Unable to connect to stream server. Please verify your internet connection or try again in a few moments.';
  }

  return { success: false, message: lastError };
};

