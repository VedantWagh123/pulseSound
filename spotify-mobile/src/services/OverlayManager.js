import { NativeModules, NativeEventEmitter, DeviceEventEmitter, Platform, Linking, Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const { PulseOverlayModule } = NativeModules;
const OVERLAY_STORAGE_KEY = '@pulse_stream_floating_enabled';

let overlayEventEmitter = null;
if (PulseOverlayModule) {
  try {
    overlayEventEmitter = new NativeEventEmitter(PulseOverlayModule);
  } catch (_) {}
}

/**
 * Check if the application is currently running in Expo Go (missing native module)
 */
export const isRunningInExpoGo = () => {
  return !PulseOverlayModule && Platform.OS === 'android';
};

/**
 * Check if SYSTEM_ALERT_WINDOW permission is granted
 */
export const canDrawOverlays = async () => {
  if (Platform.OS !== 'android') return false;

  if (PulseOverlayModule?.canDrawOverlays) {
    try {
      return await PulseOverlayModule.canDrawOverlays();
    } catch (_) {
      return false;
    }
  }

  return false;
};

/**
 * Open Android system settings to grant "Display over other apps"
 */
export const requestOverlayPermission = async () => {
  if (Platform.OS !== 'android') return false;

  if (PulseOverlayModule?.openOverlaySettings) {
    try {
      return await PulseOverlayModule.openOverlaySettings();
    } catch (_) {}
  }

  // Standard Android intent fallback via Linking
  try {
    await Linking.openSettings();
    return true;
  } catch (err) {
    console.warn('[OverlayManager] Could not open settings:', err.message);
    return false;
  }
};

/**
 * Display a user-friendly and security-assuring explanation before requesting Android overlay permission
 */
export const promptOverlayPermission = () => {
  return new Promise((resolve) => {
    Alert.alert(
      '🛡️ 100% Safe & Secure Floating Window',
      'Pulse Sound uses this permission strictly to display a floating music bubble outside the app.\n\n🔒 Safety Guarantee:\n• Pulse Sound NEVER accesses your screen content, passwords, personal, or financial info.\n• Android displays a standard automated caution for all floating apps (like Spotify & Messenger).\n\nTap "Continue" and enable "Display over other apps" with 100% peace of mind.',
      [
        {
          text: 'Cancel',
          style: 'cancel',
          onPress: () => resolve(false),
        },
        {
          text: 'Continue to Settings',
          onPress: async () => {
            await requestOverlayPermission();
            resolve(true);
          },
        },
      ],
      { cancelable: true }
    );
  });
};

/**
 * Start the system-wide floating overlay service (visible over YouTube, WhatsApp, Home screen)
 */
export const startSystemOverlay = async () => {
  if (Platform.OS !== 'android') return { success: false, reason: 'unsupported_platform' };

  if (PulseOverlayModule?.startOverlayService) {
    try {
      const hasPermission = await PulseOverlayModule.canDrawOverlays();
      if (!hasPermission) {
        return { success: false, reason: 'permission_required' };
      }
      await PulseOverlayModule.startOverlayService();
      await AsyncStorage.setItem(OVERLAY_STORAGE_KEY, 'true');
      return { success: true };
    } catch (err) {
      return { success: false, reason: err.message || 'service_start_failed' };
    }
  }

  // If in Expo Go, save preference and inform user
  await AsyncStorage.setItem(OVERLAY_STORAGE_KEY, 'true');
  return {
    success: false,
    reason: 'expo_go_mode',
    message: 'System-wide overlay requires the compiled APK build. Floating window is fully active in APK build!',
  };
};

/**
 * Stop the system-wide floating overlay service
 */
export const stopSystemOverlay = async () => {
  if (Platform.OS !== 'android') return { success: true };

  try {
    if (PulseOverlayModule?.stopOverlayService) {
      await PulseOverlayModule.stopOverlayService();
    }
    await AsyncStorage.setItem(OVERLAY_STORAGE_KEY, 'false');
    return { success: true };
  } catch (err) {
    return { success: false, reason: err.message };
  }
};

/**
 * Check if system-wide floating overlay service is currently running
 */
export const isSystemOverlayRunning = async () => {
  if (Platform.OS !== 'android') return false;

  if (PulseOverlayModule?.isOverlayRunning) {
    try {
      return await PulseOverlayModule.isOverlayRunning();
    } catch (_) {
      return false;
    }
  }

  const stored = await AsyncStorage.getItem(OVERLAY_STORAGE_KEY);
  return stored === 'true';
};

/**
 * Update the floating window's track title, artist, playback animation, time, and queue count
 */
export const updateOverlayTrack = (
  track,
  isPlaying = false,
  positionMillis = 0,
  durationMillis = 0,
  queueCount = 0
) => {
  if (Platform.OS !== 'android') return;

  try {
    const rawTitle = track?.name || track?.title || '';
    const rawArtist = track?.artist || track?.author || track?.desc || '';
    const title = rawTitle.trim() || (isPlaying ? 'Pulse Streamer' : 'No track playing');
    const artist = rawArtist.trim() || (isPlaying ? 'Playing outside app' : 'Paste link to stream outside app');
    const artworkUrl = track?.image || track?.cover || '';

    const posSec = Number.isFinite(positionMillis) && positionMillis > 0 ? Math.floor(positionMillis / 1000) : 0;
    const durSec = Number.isFinite(durationMillis) && durationMillis > 0 ? Math.floor(durationMillis / 1000) : 0;
    const qCount = Number.isFinite(queueCount) && queueCount > 0 ? Math.floor(queueCount) : 0;

    if (PulseOverlayModule?.updateTrackPlayback) {
      PulseOverlayModule.updateTrackPlayback(
        title,
        artist,
        artworkUrl,
        Boolean(isPlaying),
        posSec,
        durSec,
        qCount
      );
    } else if (PulseOverlayModule?.updateTrackInfo) {
      PulseOverlayModule.updateTrackInfo(title, artist, artworkUrl, Boolean(isPlaying));
    }
  } catch (_) {}
};

/**
 * Initialize event bridge listeners for floating window actions
 * @param {Object} handlers - { onStreamUrl: (url) => void, onAddToQueue: (url) => void, onPlayPauseToggle: () => void, onNextTrack: () => void, onSeekTo: (sec) => void, onOverlayClosed: () => void }
 */
export const initOverlayBridge = ({ onStreamUrl, onAddToQueue, onPlayPauseToggle, onNextTrack, onSeekTo, onOverlayClosed }) => {
  if (Platform.OS !== 'android') return () => {};

  const subs = [];

  const handleUrl = (event) => {
    const url = event?.url || (typeof event === 'string' ? event : null);
    if (url && onStreamUrl) {
      onStreamUrl(url);
    }
  };

  const handleQueue = (event) => {
    const url = event?.url || (typeof event === 'string' ? event : null);
    if (url && onAddToQueue) {
      onAddToQueue(url);
    }
  };

  const handleToggle = () => {
    if (onPlayPauseToggle) {
      onPlayPauseToggle();
    }
  };

  const handleNext = () => {
    if (onNextTrack) {
      onNextTrack();
    }
  };

  const handleSeek = (event) => {
    const posSec = Number(event?.positionSec) || 0;
    if (onSeekTo) {
      onSeekTo(posSec);
    }
  };

  const handleClosed = () => {
    AsyncStorage.setItem(OVERLAY_STORAGE_KEY, 'false').catch(() => {});
    if (onOverlayClosed) {
      onOverlayClosed();
    }
  };

  try {
    // 1. Direct DeviceEventEmitter (guaranteed receipt from RCTDeviceEventEmitter)
    subs.push(DeviceEventEmitter.addListener('onFloatingStreamUrl', handleUrl));
    subs.push(DeviceEventEmitter.addListener('onFloatingAddToQueue', handleQueue));
    subs.push(DeviceEventEmitter.addListener('onFloatingPlayPauseToggle', handleToggle));
    subs.push(DeviceEventEmitter.addListener('onFloatingNextTrack', handleNext));
    subs.push(DeviceEventEmitter.addListener('onFloatingSeekTo', handleSeek));
    subs.push(DeviceEventEmitter.addListener('onFloatingOverlayClosed', handleClosed));

    // 2. Fallback listener via NativeEventEmitter if initialized
    if (overlayEventEmitter) {
      subs.push(overlayEventEmitter.addListener('onFloatingStreamUrl', handleUrl));
      subs.push(overlayEventEmitter.addListener('onFloatingAddToQueue', handleQueue));
      subs.push(overlayEventEmitter.addListener('onFloatingPlayPauseToggle', handleToggle));
      subs.push(overlayEventEmitter.addListener('onFloatingNextTrack', handleNext));
      subs.push(overlayEventEmitter.addListener('onFloatingSeekTo', handleSeek));
      subs.push(overlayEventEmitter.addListener('onFloatingOverlayClosed', handleClosed));
    }
  } catch (err) {
    console.warn('[OverlayManager] Error setting up listeners:', err);
  }

  return () => {
    subs.forEach((s) => {
      try {
        s?.remove?.();
      } catch (_) {}
    });
  };
};
