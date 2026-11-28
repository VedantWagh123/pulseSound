import { NativeModules, NativeEventEmitter, Platform, Linking, Alert } from 'react-native';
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
    const title = track?.name || track?.title || '';
    const artist = track?.artist || track?.author || '';
    const artworkUrl = track?.image || track?.cover || '';

    const posSec = positionMillis > 0 ? Math.floor(positionMillis / 1000) : 0;
    const durSec = durationMillis > 0 ? Math.floor(durationMillis / 1000) : 0;

    if (PulseOverlayModule?.updateTrackPlayback) {
      PulseOverlayModule.updateTrackPlayback(
        title,
        artist,
        artworkUrl,
        !!isPlaying,
        posSec,
        durSec,
        Number(queueCount) || 0
      );
    } else if (PulseOverlayModule?.updateTrackInfo) {
      PulseOverlayModule.updateTrackInfo(title, artist, artworkUrl, !!isPlaying);
    }
  } catch (_) {}
};

/**
 * Initialize event bridge listeners for floating window actions
 * @param {Object} handlers - { onStreamUrl: (url) => void, onAddToQueue: (url) => void, onPlayPauseToggle: () => void }
 */
export const initOverlayBridge = ({ onStreamUrl, onAddToQueue, onPlayPauseToggle }) => {
  if (!overlayEventEmitter) return () => {};

  const subs = [];

  if (onStreamUrl) {
    const subUrl = overlayEventEmitter.addListener('onFloatingStreamUrl', (event) => {
      const url = event?.url;
      if (url) {
        onStreamUrl(url);
      }
    });
    subs.push(subUrl);
  }

  if (onAddToQueue) {
    const subQueue = overlayEventEmitter.addListener('onFloatingAddToQueue', (event) => {
      const url = event?.url;
      if (url) {
        onAddToQueue(url);
      }
    });
    subs.push(subQueue);
  }

  if (onPlayPauseToggle) {
    const subToggle = overlayEventEmitter.addListener('onFloatingPlayPauseToggle', () => {
      onPlayPauseToggle();
    });
    subs.push(subToggle);
  }

  return () => {
    subs.forEach((s) => s?.remove?.());
  };
};
