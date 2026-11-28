import React, { useState, useEffect } from 'react';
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
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { usePlayer } from '../context/PlayerContext';
import { resolveYouTubeTrack, fetchYouTubeOEmbed } from '../config/api';

const YOUTUBE_HISTORY_STORAGE_KEY = '@pulse_youtube_history';

export const YouTubeStreamModal = () => {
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
  } = usePlayer();

  const [inputUrl, setInputUrl] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [instantPreview, setInstantPreview] = useState(null);
  const [resolvedSong, setResolvedSong] = useState(null);
  const [recentTracks, setRecentTracks] = useState([]);
  const [isExportingTrackId, setIsExportingTrackId] = useState(null);
  const [exportProgressMap, setExportProgressMap] = useState({});
  const [offlineProgressMap, setOfflineProgressMap] = useState({});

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

  // Load history on mount or when modal opens
  useEffect(() => {
    if (isYouTubeModalOpen) {
      loadRecentHistory();
      if (initialYouTubeUrl) {
        setInputUrl(initialYouTubeUrl);
        handleResolve(initialYouTubeUrl, { autoPlay: true });
        setInitialYouTubeUrl('');
      }
    } else {
      setErrorMessage('');
      setInstantPreview(null);
      setIsLoading(false);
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

  const handlePasteFromClipboard = async () => {
    try {
      const text = await Clipboard.getStringAsync();
      if (text && text.trim()) {
        const clean = text.trim();
        setInputUrl(clean);
        setErrorMessage('');
        handleResolve(clean, { autoPlay: true });
      } else {
        if (showInAppToast) {
          showInAppToast('Clipboard is empty or contains no link', 'info');
        }
      }
    } catch (e) {
      Alert.alert('Paste Error', 'Unable to read from clipboard. Please type or paste manually.');
    }
  };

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
          duration: 'Resolving stream...',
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
      if (autoPlay) {
        playTrack(result.song);
        if (showInAppToast) {
          showInAppToast(`⚡ Now Playing: ${result.song.name} 🎶`, 'success');
        }
      } else if (showInAppToast) {
        showInAppToast(`⚡ Ready: ${result.song.name}`, 'success');
      }
    } else {
      setInstantPreview(null);
      setErrorMessage(result?.message || 'Could not extract audio stream from this link. Please check the URL.');
    }
  };

  const handlePlayNow = (song) => {
    if (!song) return;
    playTrack(song);
    // Keep YouTube modal open so user can see playback controls, like, and download!
    if (showInAppToast) {
      showInAppToast(`⚡ Now Playing: ${song.name} 🎶`, 'success');
    }
  };

  const handleAddToPlaylist = (song) => {
    if (!song) return;
    setAddToPlaylistSong(song);
    setIsYouTubeModalOpen(false);
  };

  const handleDownload = async (song) => {
    if (!song) return;
    const songId = String(song._id || song.id);
    if (isTrackDownloaded && isTrackDownloaded(songId)) {
      if (showInAppToast) showInAppToast(`"${song.name}" is already saved offline!`, 'info');
      return;
    }

    setOfflineProgressMap((prev) => ({ ...prev, [songId]: 18 }));
    const pInterval = setInterval(() => {
      setOfflineProgressMap((prev) => {
        const cur = prev[songId] || 18;
        if (cur < 92) {
          return { ...prev, [songId]: cur + Math.floor(Math.random() * 12) + 9 };
        }
        return prev;
      });
    }, 240);

    if (showInAppToast) {
      showInAppToast(`Downloading "${song.name}" for offline playback... 📥`, 'info');
    }

    try {
      await downloadSong(song);
      setOfflineProgressMap((prev) => ({ ...prev, [songId]: 100 }));
    } catch (_) {}

    clearInterval(pInterval);
    setTimeout(() => {
      setOfflineProgressMap((prev) => {
        const copy = { ...prev };
        delete copy[songId];
        return copy;
      });
    }, 1400);
  };

  const handleExportToDevice = async (song) => {
    if (!song) return;
    const songId = String(song._id || song.id);
    setIsExportingTrackId(songId);
    setExportProgressMap((prev) => ({ ...prev, [songId]: 15 }));

    const pInterval = setInterval(() => {
      setExportProgressMap((prev) => {
        const cur = prev[songId] || 15;
        if (cur < 92) {
          return { ...prev, [songId]: cur + Math.floor(Math.random() * 14) + 8 };
        }
        return prev;
      });
    }, 260);

    try {
      if (exportSongToDevice) {
        await exportSongToDevice(song);
      }
      setExportProgressMap((prev) => ({ ...prev, [songId]: 100 }));
    } catch (_) {}

    clearInterval(pInterval);
    setTimeout(() => {
      setIsExportingTrackId(null);
      setExportProgressMap((prev) => {
        const copy = { ...prev };
        delete copy[songId];
        return copy;
      });
    }, 1400);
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
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.modalOverlay}
      >
        <View style={styles.modalCard}>
          {/* Ambient Background Gradient */}
          <LinearGradient
            colors={['#181024', '#0F121E', '#080912']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />

          {/* Header Row */}
          <View style={styles.headerRow}>
            <View style={styles.headerBadgeWrap}>
              <View style={styles.ytIconBadge}>
                <Ionicons name="logo-youtube" size={18} color="#FF0000" />
              </View>
              <View>
                <Text style={styles.headerTitle}>YouTube Streamer</Text>
                <Text style={styles.headerSub}>Stream • Save to Playlist • Offline Download</Text>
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
            {/* Input Bar */}
            <View style={styles.inputCard}>
              <Text style={styles.inputLabel}>PASTE YOUTUBE VIDEO / SONG LINK</Text>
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
                  onSubmitEditing={() => handleResolve(inputUrl, { autoPlay: true })}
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
                    <Text style={styles.pasteBadgeText}>Paste & Play</Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Submit Button */}
              <TouchableOpacity
                onPress={() => handleResolve(inputUrl, { autoPlay: true })}
                disabled={isLoading}
                activeOpacity={0.82}
                style={styles.submitBtn}
              >
                <LinearGradient
                  colors={['#8B5CF6', '#EC4899', '#EF4444']}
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
                      <Ionicons name="flash" size={16} color="#FFFFFF" />
                      <Text style={styles.submitBtnText}>Fast Stream & Play</Text>
                    </View>
                  )}
                </LinearGradient>
              </TouchableOpacity>
            </View>

            {/* Error Message */}
            {errorMessage ? (
              <View style={styles.errorBanner}>
                <Ionicons name="alert-circle" size={18} color="#F87171" />
                <Text style={styles.errorText}>{errorMessage}</Text>
              </View>
            ) : null}

            {/* Instant oEmbed 150ms Preview Card while audio stream is resolving */}
            {instantPreview && !resolvedSong && (
              <View style={[styles.resolvedCard, { borderColor: 'rgba(168, 85, 247, 0.45)' }]}>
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
                      <View style={[styles.liveStreamBadge, { backgroundColor: 'rgba(168, 85, 247, 0.18)', flexDirection: 'row', alignItems: 'center', gap: 5 }]}>
                        <ActivityIndicator size="small" color="#C084FC" style={{ transform: [{ scale: 0.7 }] }} />
                        <Text style={[styles.liveStreamBadgeText, { color: '#C084FC' }]}>⚡ Preparing Audio Stream...</Text>
                      </View>
                    </View>
                  </View>
                </View>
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
              const exportPercent = exportProgressMap[resSongId];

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
                        {isThisSongPlaying ? (
                          <LinearGradient
                            colors={['rgba(139, 92, 246, 0.28)', 'rgba(56, 189, 248, 0.22)']}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 0 }}
                            style={styles.liveStreamBadgeGradient}
                          >
                            <Ionicons name="radio" size={11} color="#38BDF8" />
                            <Text style={styles.liveStreamPlayingText}>STREAMING LIVE</Text>
                          </LinearGradient>
                        ) : (
                          <View style={styles.liveStreamBadge}>
                            <Text style={styles.liveStreamBadgeText}>⚡ 100% Free Stream</Text>
                          </View>
                        )}
                      </View>
                    </View>
                  </View>

                  {/* Primary Action Buttons */}
                  <View style={styles.actionsGrid}>
                    {/* Play / Pause / Resume Toggle Button */}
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
                        size={15}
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

                    {/* Like / Wishlist Heart Toggle */}
                    <TouchableOpacity
                      onPress={() => toggleLikeSong && toggleLikeSong(resSongId, resolvedSong)}
                      style={[
                        styles.actionBtnSecondary,
                        isLiked && styles.actionBtnLiked,
                      ]}
                      activeOpacity={0.82}
                    >
                      <Ionicons
                        name={isLiked ? 'heart' : 'heart-outline'}
                        size={15}
                        color={isLiked ? '#F43F5E' : '#C084FC'}
                      />
                      <Text style={[styles.actionBtnSecondaryText, isLiked && { color: '#F43F5E' }]}>
                        {isLiked ? 'Liked' : 'Like'}
                      </Text>
                    </TouchableOpacity>

                    {/* Save to Playlist */}
                    <TouchableOpacity
                      onPress={() => handleAddToPlaylist(resolvedSong)}
                      style={styles.actionBtnSecondary}
                      activeOpacity={0.82}
                    >
                      <Ionicons name="add-circle-outline" size={15} color="#C084FC" />
                      <Text style={styles.actionBtnSecondaryText}>Save</Text>
                    </TouchableOpacity>

                    {/* Offline Download with numerical percentage */}
                    <TouchableOpacity
                      onPress={() => handleDownload(resolvedSong)}
                      style={[
                        styles.actionBtnSecondary,
                        isDownloaded && styles.actionBtnDownloaded,
                        Boolean(offlinePercent) && { borderColor: '#38BDF8', backgroundColor: 'rgba(56, 189, 248, 0.15)' },
                      ]}
                      activeOpacity={0.82}
                    >
                      <Ionicons
                        name={
                          isDownloaded
                            ? 'checkmark-circle'
                            : Boolean(offlinePercent)
                            ? 'cloud-download'
                            : 'cloud-download-outline'
                        }
                        size={15}
                        color={isDownloaded ? '#10B981' : Boolean(offlinePercent) ? '#38BDF8' : '#94A3B8'}
                      />
                      <Text
                        style={[
                          styles.actionBtnSecondaryText,
                          isDownloaded && { color: '#10B981' },
                          Boolean(offlinePercent) && { color: '#38BDF8' },
                        ]}
                      >
                        {Boolean(offlinePercent)
                          ? `${offlinePercent}%`
                          : isDownloaded
                          ? 'Saved'
                          : 'Download'}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {/* Dedicated Fast Export to Device Storage (.mp3) with numerical percentage */}
                  <TouchableOpacity
                    onPress={() => handleExportToDevice(resolvedSong)}
                    disabled={isExportingTrackId === resSongId}
                    style={styles.actionBtnDevice}
                    activeOpacity={0.82}
                  >
                    <LinearGradient
                      colors={['rgba(139, 92, 246, 0.22)', 'rgba(56, 189, 248, 0.18)', 'rgba(16, 185, 129, 0.2)']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={styles.actionBtnDeviceGradient}
                    >
                      {exportPercent ? (
                        <View style={styles.deviceBtnContent}>
                          <View style={styles.percentBadge}>
                            <Text style={styles.percentBadgeText}>{exportPercent}%</Text>
                          </View>
                          <Text style={styles.actionBtnDeviceText}>
                            Saving to Phone Storage... {exportPercent}%
                          </Text>
                        </View>
                      ) : (
                        <View style={styles.deviceBtnContent}>
                          <View style={styles.deviceIconCircle}>
                            <Ionicons name="phone-portrait-outline" size={14} color="#38BDF8" />
                          </View>
                          <Text style={styles.actionBtnDeviceText}>Save to Phone Storage (.mp3)</Text>
                          <View style={styles.mp3Badge}>
                            <Text style={styles.mp3BadgeText}>MP3</Text>
                          </View>
                        </View>
                      )}
                    </LinearGradient>
                  </TouchableOpacity>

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

            {/* Recent Imports History */}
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
                  const exportPercent = exportProgressMap[sId];

                  return (
                    <TouchableOpacity
                      key={`yt-hist-${sId}`}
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

                        {/* Offline Download with numerical percentage */}
                        <TouchableOpacity
                          onPress={() => handleDownload(song)}
                          style={styles.historyIconBtn}
                          title="Offline Download"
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
                              color={isDownloaded ? '#10B981' : '#94A3B8'}
                            />
                          )}
                        </TouchableOpacity>

                        {/* Save to Phone Storage (.mp3) with numerical percentage */}
                        <TouchableOpacity
                          onPress={() => handleExportToDevice(song)}
                          disabled={isExportingTrackId === sId}
                          style={styles.historyIconBtn}
                          title="Save to Phone Storage (.mp3)"
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                          {exportPercent ? (
                            <View style={styles.historyPercentWrap}>
                              <Text style={styles.historyPercentText}>{exportPercent}%</Text>
                            </View>
                          ) : (
                            <Ionicons name="download-outline" size={16} color="#38BDF8" />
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
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.78)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    height: '84%',
    backgroundColor: '#0A0C16',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    overflow: 'hidden',
    borderTopWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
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
    backgroundColor: 'rgba(255, 0, 0, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(255, 0, 0, 0.28)',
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
    paddingBottom: 36,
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
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginTop: 14,
  },
  errorText: {
    color: '#F87171',
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  resolvedCard: {
    borderRadius: 20,
    padding: 16,
    marginTop: 16,
    overflow: 'hidden',
    borderWidth: 1.2,
    position: 'relative',
  },
  resolvedCardNormal: {
    backgroundColor: '#121626',
    borderColor: 'rgba(255, 255, 255, 0.09)',
  },
  resolvedCardPlaying: {
    backgroundColor: '#16142B',
    borderColor: 'rgba(168, 85, 247, 0.65)',
    shadowColor: '#8B5CF6',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 16,
    elevation: 8,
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
    gap: 6,
    marginTop: 14,
  },
  actionBtnPlay: {
    flex: 1.1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 4,
  },
  actionBtnPlayPlaying: {
    backgroundColor: '#8B5CF6',
  },
  actionBtnPlayPaused: {
    backgroundColor: '#3B82F6',
  },
  actionBtnPlayText: {
    color: '#090A0F',
    fontSize: 11,
    fontWeight: '800',
  },
  actionBtnSecondary: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: '#1E2540',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  actionBtnLiked: {
    borderColor: 'rgba(244, 63, 94, 0.4)',
    backgroundColor: 'rgba(244, 63, 94, 0.12)',
  },
  actionBtnSecondaryText: {
    color: '#F1F5F9',
    fontSize: 11,
    fontWeight: '700',
  },
  actionBtnDownloaded: {
    borderColor: 'rgba(16, 185, 129, 0.4)',
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
  },
  actionBtnDevice: {
    marginTop: 12,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.35)',
  },
  actionBtnDeviceGradient: {
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deviceBtnContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  deviceIconCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(56, 189, 248, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtnDeviceText: {
    color: '#38BDF8',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  mp3Badge: {
    backgroundColor: 'rgba(139, 92, 246, 0.25)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.5)',
  },
  mp3BadgeText: {
    color: '#C084FC',
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  percentBadge: {
    backgroundColor: 'rgba(56, 189, 248, 0.25)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#38BDF8',
  },
  percentBadgeText: {
    color: '#38BDF8',
    fontSize: 11,
    fontWeight: '800',
  },
  historySection: {
    marginTop: 24,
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
    backgroundColor: '#121626',
    borderRadius: 14,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.05)',
  },
  historyRowPlaying: {
    borderColor: 'rgba(168, 85, 247, 0.5)',
    backgroundColor: 'rgba(139, 92, 246, 0.12)',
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
  openFullPlayerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(192, 132, 252, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(192, 132, 252, 0.3)',
    borderRadius: 12,
    paddingVertical: 10,
    marginTop: 12,
  },
  openFullPlayerText: {
    color: '#C084FC',
    fontSize: 12,
    fontWeight: '700',
  },
});

