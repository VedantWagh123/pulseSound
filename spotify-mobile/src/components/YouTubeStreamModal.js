import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  TextInput,
  Image,
  ScrollView,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Alert,
  Animated,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePlayer } from '../context/PlayerContext';
import { InAppNotificationBanner } from './InAppNotificationBanner';
import { MiniPlayer } from './MiniPlayer';
import {
  resolveYouTubeTrack,
  fetchYouTubeOEmbed,
  setCustomServerHost,
  getCustomServerHost,
  autoDetectLocalServer,
} from '../config/api';
import {
  canDrawOverlays,
  requestOverlayPermission,
  promptOverlayPermission,
  startSystemOverlay,
  stopSystemOverlay,
  isSystemOverlayRunning,
} from '../services/OverlayManager';

const YOUTUBE_HISTORY_STORAGE_KEY = '@pulse_youtube_history';
const YOUTUBE_QUEUE_STORAGE_KEY = '@pulse_youtube_stream_queue';
const YOUTUBE_QUEUE_INFO_SEEN_KEY = '@pulse_youtube_queue_info_seen';

const parseDurationMs = (dur) => {
  if (typeof dur === 'number' && dur > 0) return dur > 10000 ? dur : dur * 1000;
  if (typeof dur === 'string') {
    const parts = dur.split(':').map(Number);
    if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
      return (parts[0] * 60 + parts[1]) * 1000;
    }
    if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
      return (parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000;
    }
  }
  return 0;
};

// Animated Row for individual YouTube history items with smooth exit animation
const AnimatedHistoryRow = ({
  song,
  isHistoryPlaying,
  isHistoryActive,
  offlinePercent,
  isDownloaded,
  isSongLiked,
  togglePlayPause,
  handlePlayNow,
  toggleLikeSong,
  handleAddToPlaylist,
  handleDownload,
  onRemove,
}) => {
  const sId = String(song._id || song.id);
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const slideAnim = useRef(new Animated.Value(0)).current;

  const handlePressRemove = () => {
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 0,
        duration: 220,
        useNativeDriver: true,
      }),
      Animated.timing(slideAnim, {
        toValue: -30,
        duration: 220,
        useNativeDriver: true,
      }),
    ]).start(() => {
      onRemove(sId);
    });
  };

  return (
    <Animated.View
      style={{
        opacity: fadeAnim,
        transform: [{ translateX: slideAnim }],
      }}
    >
      <TouchableOpacity
        onPress={() => {
          if (isHistoryActive) {
            togglePlayPause();
          } else {
            handlePlayNow(song);
          }
        }}
        style={[styles.historyRow, isHistoryPlaying && styles.historyRowPlaying]}
        activeOpacity={0.78}
      >
        <Image
          source={typeof song.image === 'string' ? { uri: song.image } : song.image}
          style={styles.historyThumb}
        />
        <View style={styles.historyMeta}>
          <Text numberOfLines={1} style={[styles.historySongName, isHistoryPlaying && { color: '#C084FC' }]}>
            {song.name}
          </Text>
          <Text numberOfLines={1} style={styles.historySongSub}>
            {song.artist} • {song.duration || '3:30'}
          </Text>
        </View>

        {/* Row Actions */}
        <View style={styles.historyRowActions}>
          <TouchableOpacity
            onPress={() => toggleLikeSong && toggleLikeSong(sId, song)}
            style={styles.historyIconBtn}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Like Song"
          >
            <Ionicons
              name={isSongLiked && isSongLiked(sId) ? 'heart' : 'heart-outline'}
              size={16}
              color={isSongLiked && isSongLiked(sId) ? '#F43F5E' : '#94A3B8'}
            />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => handleAddToPlaylist(song)}
            style={styles.historyIconBtn}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="add" size={18} color="#94A3B8" />
          </TouchableOpacity>

          {/* Single Unified Download with numerical percentage */}
          <TouchableOpacity
            onPress={() => handleDownload(song)}
            style={styles.historyIconBtn}
            title="Download"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            {Boolean(offlinePercent) ? (
              <View style={styles.historyPercentWrap}>
                <Text style={styles.historyPercentText}>{offlinePercent}%</Text>
              </View>
            ) : (
              <Ionicons
                name={isDownloaded ? 'checkmark-circle' : 'cloud-download-outline'}
                size={16}
                color={isDownloaded ? '#38BDF8' : '#94A3B8'}
              />
            )}
          </TouchableOpacity>

          {/* Play / Pause Toggle Button */}
          <TouchableOpacity
            onPress={() => {
              if (isHistoryActive) {
                togglePlayPause();
              } else {
                handlePlayNow(song);
              }
            }}
            style={[styles.historyPlayBtn, isHistoryPlaying && styles.historyPlayBtnActive]}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons
              name={isHistoryPlaying ? 'pause' : 'play'}
              size={14}
              color={isHistoryPlaying ? '#FFFFFF' : '#090A0F'}
              style={{ marginLeft: isHistoryPlaying ? 0 : 2 }}
            />
          </TouchableOpacity>

          {/* Small Cross Icon for single history item deletion */}
          <TouchableOpacity
            onPress={handlePressRemove}
            style={styles.historyDeleteBtn}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Delete item from history"
          >
            <Ionicons name="close" size={13} color="#94A3B8" />
          </TouchableOpacity>
        </View>
      </TouchableOpacity>
    </Animated.View>
  );
};

export const YouTubeStreamModal = () => {
  const insets = useSafeAreaInsets();
  const {
    isYouTubeModalOpen,
    setIsYouTubeModalOpen,
    initialYouTubeUrl,
    setInitialYouTubeUrl,
    currentTrack,
    isPlaying,
    togglePlayPause,
    setIsFullPlayerOpen,
    playTrack,
    setAddToPlaylistSong,
    downloadSong,
    exportSongToDevice,
    isTrackDownloaded,
    toggleLikeSong,
    isSongLiked,
    showInAppToast,
    setActiveQueue,
    appendToActiveQueue,
    addYouTubeToQueue,
    removeFromActiveQueue,
    clearActiveQueue,
    dismissCurrentTrack,
    playbackPosition,
    playbackDuration,
    seekTo,
    formatTime,
  } = usePlayer();

  const [inputUrl, setInputUrl] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [instantPreview, setInstantPreview] = useState(null);
  const [resolvedSong, setResolvedSong] = useState(null);
  const [recentTracks, setRecentTracks] = useState([]);
  const [streamMode, setStreamMode] = useState('single'); // 'single' | 'queue'
  const [streamQueue, setStreamQueue] = useState([]);
  const [isQueueInfoVisible, setIsQueueInfoVisible] = useState(false);
  const [isResolvingQueue, setIsResolvingQueue] = useState(false);
  const [offlineProgressMap, setOfflineProgressMap] = useState({});
  const [cardBarWidth, setCardBarWidth] = useState(0);
  const [isOverlayActive, setIsOverlayActive] = useState(false);
  const [showIpInput, setShowIpInput] = useState(false);
  const [manualIp, setManualIp] = useState('10.13.120.4');

  const handleAutoDetectServer = async () => {
    if (showInAppToast) {
      showInAppToast('Scanning Wi-Fi network for backend server...', 'info');
    }
    const res = await autoDetectLocalServer();
    if (res && res.success) {
      if (showInAppToast) {
        showInAppToast(`Connected to server: ${res.host.replace('http://', '')} ✨`, 'success');
      }
      setErrorMessage('');
      setShowIpInput(false);
    } else {
      if (showInAppToast) {
        showInAppToast('Could not auto-detect server. Please enter IP below.', 'info');
      }
      setShowIpInput(true);
    }
  };

  const handleSaveManualIp = async () => {
    if (!manualIp || !manualIp.trim()) return;
    const saved = await setCustomServerHost(manualIp.trim());
    if (saved) {
      if (showInAppToast) {
        showInAppToast(`Server IP saved: ${saved.replace('http://', '')} ✨`, 'success');
      }
      setErrorMessage('');
      setShowIpInput(false);
    }
  };

  useEffect(() => {
    let mounted = true;
    if (isYouTubeModalOpen) {
      isSystemOverlayRunning().then((active) => {
        if (mounted) setIsOverlayActive(active);
      });
    }
    return () => {
      mounted = false;
    };
  }, [isYouTubeModalOpen]);

  const handleToggleFloatingOverlay = async () => {
    if (isOverlayActive) {
      await stopSystemOverlay();
      setIsOverlayActive(false);
      if (showInAppToast) {
        showInAppToast('Floating window disabled', 'info');
      }
    } else {
      const hasPerm = await canDrawOverlays();
      if (!hasPerm) {
        const grantedOrOpened = await promptOverlayPermission();
        if (!grantedOrOpened) return;
        return;
      }
      const res = await startSystemOverlay();
      if (res && res.success) {
        setIsOverlayActive(true);
        if (showInAppToast) {
          showInAppToast('Floating window active! Look at your screen corner ✨', 'success');
        }
      } else if (res && res.reason === 'permission_required') {
        await promptOverlayPermission();
      } else if (res && res.message && showInAppToast) {
        showInAppToast(res.message, 'info');
      }
    }
  };

  const isSongMatch = (s1, s2) => {
    if (!s1 || !s2) return false;
    const id1 = String(s1._id || s1.id || '').replace('yt-', '');
    const id2 = String(s2._id || s2.id || '').replace('yt-', '');
    const yt1 = s1.youtubeVideoId || s1.videoId || '';
    const yt2 = s2.youtubeVideoId || s2.videoId || '';
    const name1 = (s1.name || '').trim().toLowerCase();
    const name2 = (s2.name || '').trim().toLowerCase();
    const file1 = String(s1.file || '');
    const file2 = String(s2.file || '');

    return Boolean(
      (id1 && id2 && id1 === id2) ||
      (yt1 && yt2 && yt1 === yt2) ||
      (file1 && file2 && file1 === file2) ||
      (name1 && name2 && name1 === name2)
    );
  };

  // Load history & stream queue on mount and on modal open
  useEffect(() => {
    loadRecentHistory();
    loadStreamQueue();
  }, []);

  useEffect(() => {
    if (isYouTubeModalOpen) {
      loadRecentHistory();
      loadStreamQueue();
      if (initialYouTubeUrl) {
        setInputUrl(initialYouTubeUrl);
        handleResolve(initialYouTubeUrl, { autoPlay: true });
        setInitialYouTubeUrl('');
      }
    } else {
      setErrorMessage('');
      setInstantPreview(null);
      setIsLoading(false);
      setIsResolvingQueue(false);
    }
  }, [isYouTubeModalOpen, initialYouTubeUrl]);

  const loadRecentHistory = async () => {
    try {
      const raw = await AsyncStorage.getItem(YOUTUBE_HISTORY_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setRecentTracks(parsed);
        }
      }
    } catch (_) {}
  };

  const loadStreamQueue = async () => {
    try {
      const raw = await AsyncStorage.getItem(YOUTUBE_QUEUE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setStreamQueue(parsed);
        }
      }
    } catch (_) {}
  };

  const saveToHistory = async (song) => {
    try {
      setRecentTracks((prev) => {
        const filtered = prev.filter((s) => String(s._id || s.id) !== String(song._id || song.id));
        const updated = [song, ...filtered].slice(0, 15);
        AsyncStorage.setItem(YOUTUBE_HISTORY_STORAGE_KEY, JSON.stringify(updated)).catch(() => {});
        return updated;
      });
    } catch (_) {}
  };

  const saveStreamQueue = async (queue) => {
    try {
      await AsyncStorage.setItem(YOUTUBE_QUEUE_STORAGE_KEY, JSON.stringify(queue));
    } catch (_) {}
  };

  const handleSelectMode = async (mode) => {
    setStreamMode(mode);
    if (mode === 'queue') {
      try {
        const seen = await AsyncStorage.getItem(YOUTUBE_QUEUE_INFO_SEEN_KEY);
        if (!seen) {
          setIsQueueInfoVisible(true);
          await AsyncStorage.setItem(YOUTUBE_QUEUE_INFO_SEEN_KEY, 'true');
        }
      } catch (_) {}
    }
  };

  const handlePasteFromClipboard = async () => {
    try {
      const text = await Clipboard.getStringAsync();
      if (text && text.trim()) {
        const clean = text.trim();
        setInputUrl(clean);
        setErrorMessage('');
        if (streamMode === 'queue') {
          handleAddToQueue(clean);
        } else {
          handleResolve(clean, { autoPlay: true });
        }
      } else {
        if (showInAppToast) {
          showInAppToast('Clipboard is empty or contains no link', 'info');
        }
      }
    } catch (e) {
      Alert.alert('Paste Error', 'Unable to read from clipboard. Please type or paste manually.');
    }
  };

  // Single Stream Instant Resolution & Quick Auto-Play
  const handleResolve = async (urlToResolve, { autoPlay = true } = {}) => {
    const target = (urlToResolve || inputUrl || '').trim();
    if (!target) {
      setErrorMessage('Please enter or paste a YouTube link');
      return;
    }

    setIsLoading(true);
    setErrorMessage('');
    setResolvedSong(null);

    // 1. Instant 150ms oEmbed Visual Feedback
    fetchYouTubeOEmbed(target).then((oembedData) => {
      if (oembedData) {
        setInstantPreview({
          name: oembedData.title,
          artist: oembedData.author,
          image: oembedData.thumbnail,
          videoId: oembedData.videoId,
          duration: 'Resolving audio...',
        });
      }
    }).catch(() => {});

    // 2. High-speed stream resolution in parallel (1-2s)
    const result = await resolveYouTubeTrack(target);
    setIsLoading(false);

    if (result && result.success && result.song) {
      setInstantPreview(null);
      setResolvedSong(result.song);
      saveToHistory(result.song);

      // Instant Auto-Play without lag or pausing
      if (autoPlay) {
        playTrack(result.song, {
          queue: [result.song],
          queueSource: streamMode === 'queue' ? 'youtube-sequence' : 'youtube-standalone',
        });
        if (showInAppToast) {
          showInAppToast(`Now Playing: ${result.song.name} 🎶`, 'success');
        }
      } else if (showInAppToast) {
        showInAppToast(`Ready: ${result.song.name}`, 'success');
      }
    } else {
      setInstantPreview(null);
      setErrorMessage(result?.message || 'Could not extract audio stream from this link. Please check the URL.');
    }
  };

  // Queue Sequence: Add multiple links and play in sequence
  const handleAddToQueue = async (rawUrl) => {
    const text = (rawUrl || inputUrl || '').trim();
    if (!text) {
      setErrorMessage('Please paste a YouTube link to add to sequence queue');
      return;
    }

    // Extract all URLs if multiple pasted
    const urlMatches = text.match(/https?:\/\/[^\s]+/g);
    const urlsToProcess = urlMatches && urlMatches.length > 0 ? urlMatches : [text];

    setIsResolvingQueue(true);
    setErrorMessage('');

    const newlyResolved = [];
    for (const link of urlsToProcess) {
      try {
        const result = await resolveYouTubeTrack(link);
        if (result && result.success && result.song) {
          newlyResolved.push(result.song);
          saveToHistory(result.song);
        }
      } catch (_) {}
    }

    setIsResolvingQueue(false);

    if (newlyResolved.length > 0) {
      setInputUrl('');
      const updatedQueue = [...streamQueue, ...newlyResolved];
      setStreamQueue(updatedQueue);
      saveStreamQueue(updatedQueue);

      // Strictly append to player queue sequence: ensures song plays in exact sequence order
      if (addYouTubeToQueue) {
        addYouTubeToQueue(newlyResolved);
      } else if (appendToActiveQueue) {
        appendToActiveQueue(newlyResolved);
      }

      if (showInAppToast) {
        const msg = newlyResolved.length === 1
          ? `Added "${newlyResolved[0].name}" to Stream Queue (#${updatedQueue.length})`
          : `Added ${newlyResolved.length} songs to Stream Queue (#${updatedQueue.length})`;
        showInAppToast(msg, 'success');
      }
    } else {
      setErrorMessage('Could not extract audio from link(s). Please verify the YouTube URL.');
    }
  };

  const handlePlayQueueItem = (index) => {
    if (index < 0 || index >= streamQueue.length) return;
    const targetSong = streamQueue[index];
    playTrack(targetSong, {
      queue: streamQueue,
      queueSource: 'youtube-sequence',
    });
    if (showInAppToast) {
      showInAppToast(`Now Playing: ${targetSong.name} 🎶`, 'success');
    }
  };

  const handleRemoveFromQueue = (index) => {
    setStreamQueue((prev) => {
      const copy = [...prev];
      const removed = copy.splice(index, 1)[0];
      saveStreamQueue(copy);
      if (removed && removeFromActiveQueue) {
        removeFromActiveQueue(removed._id || removed.id);
      } else if (setActiveQueue) {
        setActiveQueue(copy);
      }
      return copy;
    });
    if (showInAppToast) {
      showInAppToast('Removed from stream queue', 'info');
    }
  };

  const handleClearQueue = () => {
    setStreamQueue([]);
    saveStreamQueue([]);
    if (clearActiveQueue) {
      clearActiveQueue();
    } else if (setActiveQueue) {
      setActiveQueue([]);
    }
    if (showInAppToast) {
      showInAppToast('Stream queue cleared', 'info');
    }
  };

  const handleRemoveHistoryItem = (songId) => {
    if (!songId && songId !== 0) return;
    const sId = String(songId);
    setRecentTracks((prev) => {
      const updated = prev.filter((s) => String(s._id || s.id) !== sId);
      AsyncStorage.setItem(YOUTUBE_HISTORY_STORAGE_KEY, JSON.stringify(updated)).catch(() => {});
      return updated;
    });
    if (showInAppToast) {
      showInAppToast('Removed track from history', 'info');
    }
  };

  const handlePlayNow = (song) => {
    if (!song) return;
    playTrack(song, {
      queue: [song],
      queueSource: 'youtube-standalone',
    });
    if (showInAppToast) {
      showInAppToast(`Now Playing: ${song.name} 🎶`, 'success');
    }
  };

  const handleAddToPlaylist = (song) => {
    if (!song) return;
    setAddToPlaylistSong(song);
  };

  // Single Unified Fast Download (Offline & Local Storage with Live Percentage)
  const handleDownload = async (song) => {
    if (!song) return;
    const songId = String(song._id || song.id);
    if (isTrackDownloaded && isTrackDownloaded(songId)) {
      if (showInAppToast) showInAppToast(`"${song.name}" is already saved!`, 'info');
      return;
    }

    setOfflineProgressMap((prev) => ({ ...prev, [songId]: 15 }));
    let cur = 15;
    const pInterval = setInterval(() => {
      if (cur < 92) {
        cur += Math.floor(Math.random() * 12) + 9;
        setOfflineProgressMap((prev) => ({ ...prev, [songId]: Math.min(92, cur) }));
      }
    }, 150);

    if (showInAppToast) {
      showInAppToast(`Fast downloading "${song.name}"... 📥`, 'info');
    }

    try {
      const res = await downloadSong(song);
      clearInterval(pInterval);
      if (res && res.success) {
        setOfflineProgressMap((prev) => ({ ...prev, [songId]: 100 }));
        if (showInAppToast) {
          showInAppToast(`Saved "${song.name}" for 100% offline playback!`, 'success');
        }
      } else {
        setOfflineProgressMap((prev) => {
          const copy = { ...prev };
          delete copy[songId];
          return copy;
        });
      }
    } catch (_) {
      clearInterval(pInterval);
      setOfflineProgressMap((prev) => {
        const copy = { ...prev };
        delete copy[songId];
        return copy;
      });
    }

    setTimeout(() => {
      setOfflineProgressMap((prev) => {
        const copy = { ...prev };
        delete copy[songId];
        return copy;
      });
    }, 1200);
  };

  const handleClearHistory = async () => {
    try {
      await AsyncStorage.removeItem(YOUTUBE_HISTORY_STORAGE_KEY);
      setRecentTracks([]);
      if (showInAppToast) {
        showInAppToast('YouTube stream history cleared', 'info');
      }
    } catch (_) {}
  };

  if (!isYouTubeModalOpen) return null;

  return (
    <Modal
      visible={isYouTubeModalOpen}
      animationType="slide"
      transparent
      onRequestClose={() => setIsYouTubeModalOpen(false)}
    >
      <View style={{ flex: 1 }}>
        <InAppNotificationBanner />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalOverlay}
        >
        <View style={[styles.modalCard, { paddingBottom: Math.max(insets.bottom, 14) }]}>
          {/* Ambient Background Gradient */}
          <LinearGradient
            colors={['#16132A', '#0F1220', '#080912']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />

          {/* Header Row */}
          <View style={styles.headerRow}>
            <View style={styles.headerBadgeWrap}>
              <View style={styles.ytIconBadge}>
                <Ionicons name="logo-youtube" size={18} color="#EF4444" />
              </View>
              <View>
                <Text style={styles.headerTitle}>YouTube Streamer</Text>
                <Text style={styles.headerSub}>Instant Stream • Sequence Queue • Offline</Text>
              </View>
            </View>

            <TouchableOpacity
              onPress={() => setIsYouTubeModalOpen(false)}
              style={styles.closeBtn}
              activeOpacity={0.7}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <Ionicons name="close" size={20} color="#94A3B8" />
            </TouchableOpacity>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.scrollContent}
          >
            {/* System-Wide Floating Window Banner */}
            <TouchableOpacity
              onPress={handleToggleFloatingOverlay}
              activeOpacity={0.82}
              style={styles.floatingBannerCard}
            >
              <LinearGradient
                colors={
                  isOverlayActive
                    ? ['rgba(147, 51, 234, 0.25)', 'rgba(59, 130, 246, 0.25)']
                    : ['#18192A', '#131422']
                }
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={[styles.floatingBannerGrad, isOverlayActive && styles.floatingBannerGradActive]}
              >
                <View style={styles.floatingBannerLeft}>
                  <View style={[styles.floatingIconBadge, isOverlayActive && styles.floatingIconBadgeActive]}>
                    <Ionicons name="copy-outline" size={16} color={isOverlayActive ? '#C084FC' : '#94A3B8'} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={styles.floatingTitleRow}>
                      <Text style={styles.floatingBannerTitle}>Want Floating Window?</Text>
                      {isOverlayActive && <View style={styles.floatingLiveGlow} />}
                    </View>
                    <Text style={styles.floatingBannerSub}>
                      {isOverlayActive
                        ? 'Bubble is active on phone screen • Tap to turn off'
                        : 'Stream in small corner circle outside app over other apps'}
                    </Text>
                  </View>
                </View>

                <View style={[styles.floatingPill, isOverlayActive && styles.floatingPillActive]}>
                  <Text style={[styles.floatingPillText, isOverlayActive && styles.floatingPillTextActive]}>
                    {isOverlayActive ? 'ACTIVE' : 'ENABLE'}
                  </Text>
                </View>
              </LinearGradient>
            </TouchableOpacity>

            {/* Mode Switcher Tabs */}
            <View style={styles.modeTabsRow}>
              <TouchableOpacity
                onPress={() => handleSelectMode('single')}
                style={[styles.modeTab, streamMode === 'single' && styles.modeTabActive]}
                activeOpacity={0.8}
              >
                <Ionicons
                  name="play-circle"
                  size={15}
                  color={streamMode === 'single' ? '#FFFFFF' : '#94A3B8'}
                />
                <Text style={[styles.modeTabText, streamMode === 'single' && styles.modeTabTextActive]}>
                  Single Stream
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => handleSelectMode('queue')}
                style={[styles.modeTab, streamMode === 'queue' && styles.modeTabActive]}
                activeOpacity={0.8}
              >
                <Ionicons
                  name="list"
                  size={15}
                  color={streamMode === 'queue' ? '#38BDF8' : '#94A3B8'}
                />
                <Text style={[styles.modeTabText, streamMode === 'queue' && styles.modeTabTextActive]}>
                  Queue Sequence
                </Text>
                {streamQueue.length > 0 && (
                  <View style={styles.queueCountBadge}>
                    <Text style={styles.queueCountText}>{streamQueue.length}</Text>
                  </View>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setIsQueueInfoVisible(true)}
                style={styles.infoPillBtn}
                activeOpacity={0.7}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                title="Queue Sequence Info"
              >
                <Ionicons name="information-circle-outline" size={19} color="#C084FC" />
              </TouchableOpacity>
            </View>

            {/* First-time Queue Sequence Information Sheet */}
            {isQueueInfoVisible && (
              <View style={styles.infoSheetCard}>
                <View style={styles.infoSheetHeader}>
                  <View style={styles.infoIconBox}>
                    <Ionicons name="musical-notes" size={17} color="#38BDF8" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.infoSheetTitle}>Queue Sequence Mode</Text>
                    <Text style={styles.infoSheetSub}>Continuous Multi-Song YouTube Playback</Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setIsQueueInfoVisible(false)}
                    style={styles.infoCloseBtn}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="close" size={16} color="#94A3B8" />
                  </TouchableOpacity>
                </View>

                <Text style={styles.infoSheetBody}>
                  Paste multiple YouTube song links one by one. Each song is queued in order and plays automatically after the previous one finishes without pausing!
                </Text>

                <View style={styles.infoBulletRow}>
                  <Ionicons name="checkmark-circle-outline" size={14} color="#38BDF8" />
                  <Text style={styles.infoBulletText}>Auto-plays next queued track automatically</Text>
                </View>
                <View style={styles.infoBulletRow}>
                  <Ionicons name="checkmark-circle-outline" size={14} color="#38BDF8" />
                  <Text style={styles.infoBulletText}>Supports background audio & mini player</Text>
                </View>

                <TouchableOpacity
                  onPress={() => setIsQueueInfoVisible(false)}
                  style={styles.infoGotItBtn}
                  activeOpacity={0.82}
                >
                  <Text style={styles.infoGotItText}>Got it, Let's Stream!</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Input Card */}
            <View style={styles.inputCard}>
              <Text style={styles.inputLabel}>
                {streamMode === 'queue'
                  ? 'PASTE LINK TO ADD TO SEQUENCE QUEUE'
                  : 'PASTE YOUTUBE VIDEO / SONG LINK'}
              </Text>
              <View style={styles.inputRow}>
                <Ionicons name="link-outline" size={20} color="#94A3B8" style={{ marginLeft: 10 }} />
                <TextInput
                  placeholder="https://youtu.be/... or youtube.com/watch?v=..."
                  placeholderTextColor="#64748B"
                  value={inputUrl}
                  onChangeText={(val) => {
                    setInputUrl(val);
                    if (errorMessage) setErrorMessage('');
                  }}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="go"
                  onSubmitEditing={() => {
                    if (streamMode === 'queue') {
                      handleAddToQueue(inputUrl);
                    } else {
                      handleResolve(inputUrl, { autoPlay: true });
                    }
                  }}
                  style={styles.urlInput}
                />
                {inputUrl.length > 0 ? (
                  <TouchableOpacity
                    onPress={() => setInputUrl('')}
                    style={styles.actionIconBtn}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Ionicons name="close-circle" size={18} color="#94A3B8" />
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity
                    onPress={handlePasteFromClipboard}
                    style={styles.pasteBadgeBtn}
                    activeOpacity={0.75}
                  >
                    <Ionicons name="clipboard-outline" size={13} color="#C084FC" />
                    <Text style={styles.pasteBadgeText}>
                      {streamMode === 'queue' ? 'Paste & Queue' : 'Paste & Play'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Action Button: Single Stream Play vs Add to Queue Sequence */}
              {streamMode === 'queue' ? (
                <TouchableOpacity
                  onPress={() => handleAddToQueue(inputUrl)}
                  disabled={isResolvingQueue}
                  activeOpacity={0.82}
                  style={styles.submitBtn}
                >
                  <LinearGradient
                    colors={['#2563EB', '#7C3AED', '#9333EA']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.submitBtnGradient}
                  >
                    {isResolvingQueue ? (
                      <View style={styles.btnLoadingRow}>
                        <ActivityIndicator size="small" color="#FFFFFF" />
                        <Text style={styles.submitBtnText}>Adding to Sequence Queue...</Text>
                      </View>
                    ) : (
                      <View style={styles.btnLoadingRow}>
                        <Ionicons name="add-circle-outline" size={18} color="#FFFFFF" />
                        <Text style={styles.submitBtnText}>Add to Queue Sequence (+)</Text>
                      </View>
                    )}
                  </LinearGradient>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  onPress={() => handleResolve(inputUrl, { autoPlay: true })}
                  disabled={isLoading}
                  activeOpacity={0.82}
                  style={styles.submitBtn}
                >
                  <LinearGradient
                    colors={['#8B5CF6', '#6366F1', '#38BDF8']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.submitBtnGradient}
                  >
                    {isLoading ? (
                      <View style={styles.btnLoadingRow}>
                        <ActivityIndicator size="small" color="#FFFFFF" />
                        <Text style={styles.submitBtnText}>Streaming in 1-2s...</Text>
                      </View>
                    ) : (
                      <View style={styles.btnLoadingRow}>
                        <Ionicons name="radio-outline" size={17} color="#FFFFFF" />
                        <Text style={styles.submitBtnText}>Fast Stream & Play</Text>
                      </View>
                    )}
                  </LinearGradient>
                </TouchableOpacity>
              )}
            </View>

            {/* Responsive, Sleek Error / Notice Message with Instant Auto-Fix Actions */}
            {errorMessage ? (
              <View style={styles.errorBanner}>
                <View style={styles.errorIconCircle}>
                  <Ionicons name="information-circle" size={17} color="#F87171" />
                </View>
                <View style={styles.errorTextContainer}>
                  <Text style={styles.errorTitle}>Stream Connection Notice</Text>
                  <Text style={styles.errorText}>{errorMessage}</Text>

                  {/* Quick Auto-Detect & Server IP Config Buttons */}
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                    <TouchableOpacity
                      onPress={handleAutoDetectServer}
                      style={styles.retryDetectBtn}
                      activeOpacity={0.8}
                    >
                      <Ionicons name="refresh" size={12} color="#38BDF8" />
                      <Text style={styles.retryDetectBtnText}>Auto-Detect Server</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => setShowIpInput(!showIpInput)}
                      style={styles.retryDetectBtn}
                      activeOpacity={0.8}
                    >
                      <Ionicons name="settings-outline" size={12} color="#C084FC" />
                      <Text style={styles.retryDetectBtnText}>Configure IP</Text>
                    </TouchableOpacity>
                  </View>

                  {showIpInput && (
                    <View style={styles.ipInputRow}>
                      <TextInput
                        value={manualIp}
                        onChangeText={setManualIp}
                        placeholder="e.g. 10.13.120.4"
                        placeholderTextColor="#64748B"
                        style={styles.ipTextInput}
                        autoCapitalize="none"
                      />
                      <TouchableOpacity onPress={handleSaveManualIp} style={styles.ipSaveBtn}>
                        <Text style={styles.ipSaveBtnText}>Save</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
                <TouchableOpacity
                  onPress={() => setErrorMessage('')}
                  style={styles.errorDismissBtn}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close" size={16} color="#F87171" />
                </TouchableOpacity>
              </View>
            ) : null}

            {/* Instant oEmbed 150ms Preview Card while audio stream is resolving */}
            {instantPreview && !resolvedSong && (
              <View style={[styles.resolvedCard, { borderWidth: 0, borderColor: 'transparent' }]}>
                <View style={styles.previewTop}>
                  <Image
                    source={typeof instantPreview.image === 'string' ? { uri: instantPreview.image } : instantPreview.image}
                    style={styles.previewArtwork}
                    resizeMode="cover"
                  />
                  <View style={styles.previewMeta}>
                    <Text numberOfLines={2} style={styles.previewTitle}>
                      {instantPreview.name}
                    </Text>
                    <Text numberOfLines={1} style={styles.previewArtist}>
                      {instantPreview.artist}
                    </Text>
                    <View style={styles.metaBadgeRow}>
                      <View style={[styles.liveStreamBadge, { flexDirection: 'row', alignItems: 'center', gap: 5 }]}>
                        <ActivityIndicator size="small" color="#38BDF8" style={{ transform: [{ scale: 0.7 }] }} />
                        <Text style={[styles.liveStreamBadgeText, { color: '#38BDF8' }]}>Preparing Audio Stream...</Text>
                      </View>
                    </View>
                  </View>
                </View>
              </View>
            )}

            {/* Stream Queue Section (Shown in Queue Mode or when tracks exist in sequence) */}
            {streamQueue.length > 0 && (
              <View style={styles.queueCardSection}>
                <View style={styles.queueHeaderRow}>
                  <View style={styles.queueHeaderLeft}>
                    <Ionicons name="reorder-four" size={18} color="#38BDF8" />
                    <Text style={styles.queueHeaderTitle}>
                      Stream Queue ({streamQueue.length} {streamQueue.length === 1 ? 'Song' : 'Songs'})
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={handleClearQueue}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Text style={styles.queueClearText}>Clear All</Text>
                  </TouchableOpacity>
                </View>

                {streamQueue.map((song, idx) => {
                  const isSongActive = isSongMatch(currentTrack, song);
                  const isSongPlayingNow = isSongActive && isPlaying;
                  const sId = String(song._id || song.id);

                  return (
                    <TouchableOpacity
                      key={`sq-item-${sId}-${idx}`}
                      onPress={() => handlePlayQueueItem(idx)}
                      style={[styles.queueItemRow, isSongActive && styles.queueItemRowActive]}
                      activeOpacity={0.8}
                    >
                      <View style={styles.queueIndexBox}>
                        <Text style={[styles.queueIndexText, isSongActive && { color: '#38BDF8' }]}>
                          {idx + 1}
                        </Text>
                      </View>

                      <Image
                        source={typeof song.image === 'string' ? { uri: song.image } : song.image}
                        style={styles.queueItemThumb}
                        resizeMode="cover"
                      />

                      <View style={styles.queueItemMeta}>
                        <Text numberOfLines={1} style={[styles.queueItemTitle, isSongActive && { color: '#C084FC' }]}>
                          {song.name}
                        </Text>
                        <Text numberOfLines={1} style={styles.queueItemArtist}>
                          {song.artist} • {song.duration || '3:30'}
                        </Text>
                      </View>

                      <View style={styles.queueItemActions}>
                        <TouchableOpacity
                          onPress={() => {
                            if (isSongActive) {
                              togglePlayPause();
                            } else {
                              handlePlayQueueItem(idx);
                            }
                          }}
                          style={[styles.queueMiniPlayBtn, isSongPlayingNow && styles.queueMiniPlayBtnPlaying]}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                          <Ionicons
                            name={isSongPlayingNow ? 'pause' : 'play'}
                            size={13}
                            color={isSongPlayingNow ? '#FFFFFF' : '#090A0F'}
                            style={{ marginLeft: isSongPlayingNow ? 0 : 2 }}
                          />
                        </TouchableOpacity>

                        <TouchableOpacity
                          onPress={() => handleRemoveFromQueue(idx)}
                          style={styles.queueRemoveBtn}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                          <Ionicons name="trash-outline" size={15} color="#94A3B8" />
                        </TouchableOpacity>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {/* Active Resolved Song Preview Card */}
            {resolvedSong && (() => {
              const isThisSongActive = isSongMatch(currentTrack, resolvedSong);
              const isThisSongPlaying = isThisSongActive && isPlaying;
              const resSongId = String(resolvedSong._id || resolvedSong.id);
              const isLiked = isSongLiked ? isSongLiked(resSongId) : false;
              const isDownloaded = isTrackDownloaded && isTrackDownloaded(resSongId);
              const offlinePercent = offlineProgressMap[resSongId];

              return (
                <View style={[styles.resolvedCard, isThisSongPlaying ? styles.resolvedCardPlaying : styles.resolvedCardNormal]}>
                  <LinearGradient
                    colors={
                      isThisSongPlaying
                        ? ['#1C1438', '#12142B', '#0D0F1E']
                        : ['#131728', '#0F1220', '#0A0C16']
                    }
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={StyleSheet.absoluteFill}
                  />

                  <View style={styles.previewTop}>
                    <View style={styles.artworkWrapper}>
                      <Image
                        source={typeof resolvedSong.image === 'string' ? { uri: resolvedSong.image } : resolvedSong.image}
                        style={styles.previewArtwork}
                        resizeMode="cover"
                      />
                      {isThisSongPlaying && (
                        <View style={styles.artworkPlayingBadge}>
                          <Ionicons name="musical-notes" size={10} color="#FFFFFF" />
                        </View>
                      )}
                    </View>

                    <View style={styles.previewMeta}>
                      <Text numberOfLines={2} style={styles.previewTitle}>
                        {resolvedSong.name}
                      </Text>
                      <Text numberOfLines={1} style={styles.previewArtist}>
                        {resolvedSong.artist}
                      </Text>
                      <View style={styles.metaBadgeRow}>
                        <View style={styles.durationBadge}>
                          <Ionicons name="time-outline" size={11} color="#C084FC" />
                          <Text style={styles.durationBadgeText}>{resolvedSong.duration || '3:30'}</Text>
                        </View>
                        {isThisSongPlaying && (
                          <LinearGradient
                            colors={['rgba(139, 92, 246, 0.28)', 'rgba(56, 189, 248, 0.22)']}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 0 }}
                            style={styles.liveStreamBadgeGradient}
                          >
                            <Ionicons name="radio" size={11} color="#38BDF8" />
                            <Text style={styles.liveStreamPlayingText}>STREAMING LIVE</Text>
                          </LinearGradient>
                        )}
                      </View>
                    </View>

                    {/* Dismiss / Remove Playing Song Card Cross Button */}
                    <TouchableOpacity
                      onPress={() => {
                        if (isThisSongActive) {
                          if (dismissCurrentTrack) dismissCurrentTrack();
                          else if (togglePlayPause && isPlaying) togglePlayPause();
                        }
                        if (resSongId && removeFromActiveQueue) {
                          removeFromActiveQueue(resSongId);
                        }
                        setResolvedSong(null);
                      }}
                      style={styles.cardCloseBtn}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      accessibilityLabel="Dismiss song"
                    >
                      <Ionicons name="close" size={16} color="#94A3B8" />
                    </TouchableOpacity>
                  </View>

                  {/* Live Progress Bar with Time Elapsed & Remaining & Touch Seeking */}
                  {isThisSongActive && (() => {
                    const effectiveDuration = playbackDuration > 0 ? playbackDuration : parseDurationMs(resolvedSong.duration);
                    return (
                      <View style={styles.cardProgressWrap}>
                        <TouchableOpacity
                          activeOpacity={0.9}
                          onLayout={(e) => {
                            const w = e.nativeEvent.layout.width;
                            if (w > 0) setCardBarWidth(w);
                          }}
                          onPress={(e) => {
                            const { locationX } = e.nativeEvent;
                            const dur = effectiveDuration;
                            if (cardBarWidth > 0 && dur > 0) {
                              const ratio = Math.max(0, Math.min(1, locationX / cardBarWidth));
                              seekTo(ratio * dur);
                            }
                          }}
                          style={styles.cardProgressTouchArea}
                        >
                          <View style={styles.cardProgressBarBg}>
                            <LinearGradient
                              colors={['#8B5CF6', '#38BDF8']}
                              start={{ x: 0, y: 0 }}
                              end={{ x: 1, y: 0 }}
                              style={[
                                styles.cardProgressBarFill,
                                {
                                  width: `${
                                    effectiveDuration > 0
                                      ? Math.min(100, Math.max(0, (playbackPosition / effectiveDuration) * 100))
                                      : 0
                                  }%`,
                                },
                              ]}
                            />
                          </View>
                        </TouchableOpacity>
                        <View style={styles.cardTimeRow}>
                          <TouchableOpacity
                            onPress={() => seekTo(Math.max(0, playbackPosition - 10000))}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            style={styles.quickSeekBtn}
                          >
                            <Ionicons name="play-back" size={13} color="#C084FC" />
                            <Text style={styles.quickSeekText}>-10s</Text>
                          </TouchableOpacity>

                          <Text style={styles.cardTimeElapsed}>
                            {formatTime ? formatTime(playbackPosition) : '0:00'} / {formatTime ? formatTime(effectiveDuration) : (resolvedSong.duration || '0:00')}
                          </Text>

                          <TouchableOpacity
                            onPress={() => {
                              const maxDur = effectiveDuration > 0 ? effectiveDuration : 300000;
                              seekTo(Math.min(maxDur, playbackPosition + 10000));
                            }}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                            style={styles.quickSeekBtn}
                          >
                            <Text style={styles.quickSeekText}>+10s</Text>
                            <Ionicons name="play-forward" size={13} color="#38BDF8" />
                          </TouchableOpacity>
                        </View>
                      </View>
                    );
                  })()}

                  {/* Primary Action Buttons: Play/Pause keeps text; Like, Save, Download are ICON ONLY */}
                  <View style={styles.actionsGrid}>
                    {/* Play / Pause / Resume Toggle Button - WITH TEXT */}
                    <TouchableOpacity
                      onPress={() => {
                        if (isThisSongActive) {
                          togglePlayPause();
                        } else {
                          handlePlayNow(resolvedSong);
                        }
                      }}
                      style={[
                        styles.actionBtnPlay,
                        isThisSongPlaying && styles.actionBtnPlayPlaying,
                        isThisSongActive && !isThisSongPlaying && styles.actionBtnPlayPaused,
                      ]}
                      activeOpacity={0.85}
                    >
                      <Ionicons
                        name={isThisSongPlaying ? 'pause' : 'play'}
                        size={16}
                        color={isThisSongActive ? '#FFFFFF' : '#090A0F'}
                      />
                      <Text
                        style={[
                          styles.actionBtnPlayText,
                          isThisSongActive && { color: '#FFFFFF' },
                        ]}
                      >
                        {isThisSongPlaying ? 'Pause' : isThisSongActive ? 'Resume' : 'Play'}
                      </Text>
                    </TouchableOpacity>

                    {/* Like / Wishlist Heart Toggle - ICON ONLY */}
                    <TouchableOpacity
                      onPress={() => toggleLikeSong && toggleLikeSong(resSongId, resolvedSong)}
                      style={[
                        styles.actionBtnIconOnly,
                        isLiked && styles.actionBtnLiked,
                      ]}
                      activeOpacity={0.82}
                    >
                      <Ionicons
                        name={isLiked ? 'heart' : 'heart-outline'}
                        size={20}
                        color={isLiked ? '#F43F5E' : '#C084FC'}
                      />
                    </TouchableOpacity>

                    {/* Save to Playlist - ICON ONLY */}
                    <TouchableOpacity
                      onPress={() => handleAddToPlaylist(resolvedSong)}
                      style={styles.actionBtnIconOnly}
                      activeOpacity={0.82}
                    >
                      <Ionicons name="bookmark-outline" size={20} color="#C084FC" />
                    </TouchableOpacity>

                    {/* Single Unified Offline & Storage Download - ICON ONLY */}
                    <TouchableOpacity
                      onPress={() => handleDownload(resolvedSong)}
                      style={[
                        styles.actionBtnIconOnly,
                        isDownloaded && styles.actionBtnDownloaded,
                        Boolean(offlinePercent) && styles.actionBtnDownloading,
                      ]}
                      activeOpacity={0.82}
                    >
                      {Boolean(offlinePercent) && offlinePercent < 100 ? (
                        <Text style={styles.downloadPercentText}>{offlinePercent}%</Text>
                      ) : (
                        <Ionicons
                          name={
                            isDownloaded
                              ? 'checkmark-circle'
                              : 'cloud-download-outline'
                          }
                          size={20}
                          color={isDownloaded ? '#38BDF8' : '#94A3B8'}
                        />
                      )}
                    </TouchableOpacity>
                  </View>

                  {/* Open in Full Screen Player Shortcut */}
                  {isThisSongActive && (
                    <TouchableOpacity
                      onPress={() => {
                        setIsYouTubeModalOpen(false);
                        if (setIsFullPlayerOpen) setIsFullPlayerOpen(true);
                      }}
                      style={styles.openFullPlayerBar}
                      activeOpacity={0.82}
                    >
                      <Ionicons name="disc-outline" size={16} color="#C084FC" />
                      <Text style={styles.openFullPlayerText}>Open in Full Screen Player</Text>
                      <Ionicons name="chevron-forward" size={14} color="#C084FC" />
                    </TouchableOpacity>
                  )}
                </View>
              );
            })()}

            {/* Recent YouTube Imports History */}
            {recentTracks.length > 0 && (
              <View style={styles.historySection}>
                <View style={styles.historyHeader}>
                  <Text style={styles.historyTitle}>Recent YouTube Imports</Text>
                  <TouchableOpacity onPress={handleClearHistory} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                    <Text style={styles.historyClearText}>Clear</Text>
                  </TouchableOpacity>
                </View>

                {recentTracks.map((song) => {
                  const sId = String(song._id || song.id);
                  const isDownloaded = isTrackDownloaded ? isTrackDownloaded(sId) : false;
                  const isHistoryActive = isSongMatch(currentTrack, song);
                  const isHistoryPlaying = isHistoryActive && isPlaying;
                  const offlinePercent = offlineProgressMap[sId];

                  return (
                    <AnimatedHistoryRow
                      key={`yt-hist-${sId}`}
                      song={song}
                      isHistoryPlaying={isHistoryPlaying}
                      isHistoryActive={isHistoryActive}
                      offlinePercent={offlinePercent}
                      isDownloaded={isDownloaded}
                      isSongLiked={isSongLiked}
                      togglePlayPause={togglePlayPause}
                      handlePlayNow={handlePlayNow}
                      toggleLikeSong={toggleLikeSong}
                      handleAddToPlaylist={handleAddToPlaylist}
                      handleDownload={handleDownload}
                      onRemove={handleRemoveHistoryItem}
                    />
                  );
                })}
              </View>
            )}
          </ScrollView>

          {/* Persistent MiniPlayer preview across all app sections including YouTube streamer */}
          <MiniPlayer insideModal={true} />
        </View>
      </KeyboardAvoidingView>
    </View>
  </Modal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.82)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    height: '86%',
    backgroundColor: '#0A0C16',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    overflow: 'hidden',
    borderTopWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.06)',
  },
  headerBadgeWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  ytIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.28)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  headerSub: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '500',
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  scrollContent: {
    padding: 18,
    paddingBottom: 40,
  },
  floatingBannerCard: {
    marginBottom: 14,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  floatingBannerGrad: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  floatingBannerGradActive: {
    borderColor: 'rgba(168, 85, 247, 0.4)',
  },
  floatingBannerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  floatingIconBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  floatingIconBadgeActive: {
    backgroundColor: 'rgba(168, 85, 247, 0.2)',
  },
  floatingTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  floatingBannerTitle: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '700',
  },
  floatingLiveGlow: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#38BDF8',
  },
  floatingBannerSub: {
    color: '#94A3B8',
    fontSize: 10.5,
    marginTop: 2,
  },
  floatingPill: {
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  floatingPillActive: {
    backgroundColor: '#9333EA',
  },
  floatingPillText: {
    color: '#94A3B8',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  floatingPillTextActive: {
    color: '#FFFFFF',
  },
  modeTabsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
  },
  modeTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderRadius: 12,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.06)',
  },
  modeTabActive: {
    backgroundColor: 'rgba(139, 92, 246, 0.22)',
    borderColor: 'rgba(139, 92, 246, 0.45)',
  },
  modeTabText: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '700',
  },
  modeTabTextActive: {
    color: '#FFFFFF',
  },
  queueCountBadge: {
    backgroundColor: '#38BDF8',
    borderRadius: 10,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  queueCountText: {
    color: '#090A0F',
    fontSize: 10,
    fontWeight: '800',
  },
  infoPillBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: 'rgba(192, 132, 252, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.25)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  infoSheetCard: {
    backgroundColor: 'rgba(30, 27, 58, 0.65)',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.35)',
    padding: 14,
    marginBottom: 14,
  },
  infoSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 8,
  },
  infoIconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: 'rgba(56, 189, 248, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
  },
  infoSheetTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  infoSheetSub: {
    color: '#38BDF8',
    fontSize: 10,
    fontWeight: '600',
  },
  infoCloseBtn: {
    padding: 4,
  },
  infoSheetBody: {
    color: '#C4B5FD',
    fontSize: 11,
    lineHeight: 16,
    marginBottom: 8,
  },
  infoBulletRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  infoBulletText: {
    color: '#E2E8F0',
    fontSize: 11,
    fontWeight: '500',
  },
  infoGotItBtn: {
    backgroundColor: 'rgba(139, 92, 246, 0.3)',
    borderRadius: 10,
    paddingVertical: 7,
    alignItems: 'center',
    marginTop: 8,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.5)',
  },
  infoGotItText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  inputCard: {
    backgroundColor: '#121626',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  inputLabel: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
    marginBottom: 10,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#090B14',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    paddingRight: 6,
    minHeight: 46,
  },
  urlInput: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 13,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  actionIconBtn: {
    padding: 6,
  },
  pasteBadgeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(192, 132, 252, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.3)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  pasteBadgeText: {
    color: '#C084FC',
    fontSize: 11,
    fontWeight: '700',
  },
  submitBtn: {
    marginTop: 12,
    borderRadius: 12,
    overflow: 'hidden',
  },
  submitBtnGradient: {
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: 'rgba(239, 68, 68, 0.09)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.28)',
    borderRadius: 14,
    padding: 12,
    marginTop: 14,
  },
  errorIconCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(239, 68, 68, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  errorTextContainer: {
    flex: 1,
  },
  errorTitle: {
    color: '#FCA5A5',
    fontSize: 11,
    fontWeight: '800',
    marginBottom: 2,
  },
  errorText: {
    color: '#F87171',
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '500',
  },
  errorDismissBtn: {
    padding: 2,
  },
  retryDetectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  retryDetectBtnText: {
    color: '#F1F5F9',
    fontSize: 11,
    fontWeight: '600',
  },
  ipInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  ipTextInput: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.4)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
    color: '#F8FAFC',
    fontSize: 12,
  },
  ipSaveBtn: {
    backgroundColor: '#8B5CF6',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  ipSaveBtnText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '700',
  },
  resolvedCard: {
    borderRadius: 20,
    padding: 16,
    marginTop: 16,
    overflow: 'hidden',
    borderWidth: 0,
    borderColor: 'transparent',
    position: 'relative',
  },
  resolvedCardNormal: {
    backgroundColor: '#0F1326',
    borderWidth: 0,
    borderColor: 'transparent',
  },
  resolvedCardPlaying: {
    backgroundColor: '#121028',
    borderWidth: 0,
    borderColor: 'transparent',
    shadowColor: '#8B5CF6',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 4,
  },
  artworkWrapper: {
    position: 'relative',
  },
  previewArtwork: {
    width: 84,
    height: 84,
    borderRadius: 14,
    backgroundColor: '#090B14',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  artworkPlayingBadge: {
    position: 'absolute',
    bottom: -3,
    right: -3,
    backgroundColor: '#8B5CF6',
    borderRadius: 10,
    width: 22,
    height: 22,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: '#0A0C16',
  },
  previewMeta: {
    flex: 1,
    justifyContent: 'center',
  },
  previewTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    lineHeight: 18,
    marginBottom: 4,
  },
  previewArtist: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
  },
  metaBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  durationBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(192, 132, 252, 0.12)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  durationBadgeText: {
    color: '#C084FC',
    fontSize: 11,
    fontWeight: '700',
  },
  liveStreamBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.25)',
  },
  liveStreamBadgeText: {
    color: '#38BDF8',
    fontSize: 10,
    fontWeight: '800',
  },
  liveStreamBadgeGradient: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.35)',
  },
  liveStreamPlayingText: {
    color: '#38BDF8',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  actionsGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
  },
  actionBtnPlay: {
    flex: 1.4,
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    paddingHorizontal: 12,
  },
  actionBtnPlayPlaying: {
    backgroundColor: '#8B5CF6',
  },
  actionBtnPlayPaused: {
    backgroundColor: '#3B82F6',
  },
  actionBtnPlayText: {
    color: '#090A0F',
    fontSize: 12.5,
    fontWeight: '800',
  },
  actionBtnIconOnly: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 0,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtnLiked: {
    backgroundColor: 'rgba(244, 63, 94, 0.16)',
    borderWidth: 0,
    borderColor: 'transparent',
  },
  actionBtnDownloaded: {
    backgroundColor: 'rgba(56, 189, 248, 0.16)',
    borderWidth: 0,
    borderColor: 'transparent',
  },
  actionBtnDownloading: {
    backgroundColor: 'rgba(56, 189, 248, 0.22)',
    borderWidth: 0,
    borderColor: 'transparent',
  },
  downloadPercentText: {
    color: '#38BDF8',
    fontSize: 11,
    fontWeight: '800',
  },
  openFullPlayerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(192, 132, 252, 0.08)',
    borderWidth: 0,
    borderColor: 'transparent',
    borderRadius: 12,
    paddingVertical: 10,
    marginTop: 12,
  },
  openFullPlayerText: {
    color: '#C084FC',
    fontSize: 12,
    fontWeight: '700',
  },
  queueCardSection: {
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    borderRadius: 18,
    padding: 14,
    marginTop: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.06)',
  },
  queueHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  queueHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  queueHeaderTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  queueClearText: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '600',
  },
  queueItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.02)',
    borderRadius: 12,
    padding: 8,
    marginBottom: 6,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.05)',
  },
  queueItemRowActive: {
    borderColor: 'transparent',
    borderWidth: 0,
    backgroundColor: 'rgba(168, 85, 247, 0.12)',
  },
  queueIndexBox: {
    width: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
  },
  queueIndexText: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '800',
  },
  queueItemThumb: {
    width: 38,
    height: 38,
    borderRadius: 8,
    backgroundColor: '#1E2540',
    marginRight: 8,
  },
  queueItemMeta: {
    flex: 1,
    marginRight: 8,
  },
  queueItemTitle: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 2,
  },
  queueItemArtist: {
    color: '#94A3B8',
    fontSize: 10,
    fontWeight: '500',
  },
  queueItemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  queueMiniPlayBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  queueMiniPlayBtnPlaying: {
    backgroundColor: '#8B5CF6',
  },
  queueRemoveBtn: {
    padding: 5,
  },
  historySection: {
    marginTop: 22,
  },
  historyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  historyTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  historyClearText: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '600',
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    borderRadius: 14,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.05)',
  },
  historyRowPlaying: {
    borderColor: 'transparent',
    borderWidth: 0,
    backgroundColor: 'rgba(168, 85, 247, 0.12)',
  },
  historyThumb: {
    width: 44,
    height: 44,
    borderRadius: 9,
    backgroundColor: '#090B14',
    marginRight: 10,
  },
  historyMeta: {
    flex: 1,
    marginRight: 8,
  },
  historySongName: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
  },
  historySongSub: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '500',
  },
  historyRowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  historyIconBtn: {
    padding: 5,
  },
  historyPercentWrap: {
    backgroundColor: 'rgba(56, 189, 248, 0.2)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.4)',
  },
  historyPercentText: {
    color: '#38BDF8',
    fontSize: 10,
    fontWeight: '800',
  },
  historyPlayBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#C084FC',
    justifyContent: 'center',
    alignItems: 'center',
  },
  historyPlayBtnActive: {
    backgroundColor: '#8B5CF6',
  },
  cardProgressWrap: {
    marginTop: 10,
    marginBottom: 2,
  },
  cardProgressTouchArea: {
    paddingVertical: 8,
    justifyContent: 'center',
  },
  cardProgressBarBg: {
    height: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 3,
    overflow: 'hidden',
    width: '100%',
  },
  cardProgressBarFill: {
    height: '100%',
    borderRadius: 3,
  },
  cardTimeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 2,
  },
  cardTimeElapsed: {
    color: '#CBD5E1',
    fontSize: 11,
    fontWeight: '700',
  },
  cardTimeRemaining: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '600',
  },
  quickSeekBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 7,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  quickSeekText: {
    color: '#CBD5E1',
    fontSize: 10.5,
    fontWeight: '700',
  },
  cardCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 6,
  },
  historyDeleteBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 2,
  },
});
