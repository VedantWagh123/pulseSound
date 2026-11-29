import React, { useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  TouchableOpacity,
  Animated,
  PanResponder,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { usePlayer } from '../context/PlayerContext';

export const MiniPlayer = ({ insideModal = false }) => {
  const {
    currentTrack,
    isPlaying,
    playbackPosition,
    playbackDuration,
    togglePlayPause,
    nextTrack,
    setIsFullPlayerOpen,
    isFullPlayerOpen,
    isYouTubeModalOpen,
    dismissCurrentTrack,
    formatTime,
  } = usePlayer();

  const panX = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(1)).current;

  // Ensure mini-player is immediately centered and fully visible when track starts or changes
  useEffect(() => {
    if (currentTrack) {
      panX.setValue(0);
      fadeAnim.setValue(1);
    }
  }, [currentTrack]);

  // Swipe gesture handler to dismiss on swipe left or right
  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gestureState) => {
        // Trigger swipe only when horizontal movement is clear and > 10px
        return (
          Math.abs(gestureState.dx) > 10 &&
          Math.abs(gestureState.dx) > Math.abs(gestureState.dy)
        );
      },
      onPanResponderMove: (_, gestureState) => {
        panX.setValue(gestureState.dx);
        // Dim subtly as user drags further out
        const opacity = Math.max(0.15, 1 - Math.abs(gestureState.dx) / 320);
        fadeAnim.setValue(opacity);
      },
      onPanResponderRelease: (_, gestureState) => {
        const swipeThreshold = 75;
        if (gestureState.dx > swipeThreshold) {
          // Swiped Right -> Animate off-screen to the right and dismiss
          Animated.parallel([
            Animated.timing(panX, {
              toValue: 450,
              duration: 200,
              useNativeDriver: true,
            }),
            Animated.timing(fadeAnim, {
              toValue: 0,
              duration: 200,
              useNativeDriver: true,
            }),
          ]).start(() => {
            if (dismissCurrentTrack) dismissCurrentTrack();
            panX.setValue(0);
            fadeAnim.setValue(1);
          });
        } else if (gestureState.dx < -swipeThreshold) {
          // Swiped Left -> Animate off-screen to the left and dismiss
          Animated.parallel([
            Animated.timing(panX, {
              toValue: -450,
              duration: 200,
              useNativeDriver: true,
            }),
            Animated.timing(fadeAnim, {
              toValue: 0,
              duration: 200,
              useNativeDriver: true,
            }),
          ]).start(() => {
            if (dismissCurrentTrack) dismissCurrentTrack();
            panX.setValue(0);
            fadeAnim.setValue(1);
          });
        } else {
          // Snap back smoothly if swipe was cancelled
          Animated.parallel([
            Animated.spring(panX, {
              toValue: 0,
              friction: 7,
              tension: 50,
              useNativeDriver: true,
            }),
            Animated.timing(fadeAnim, {
              toValue: 1,
              duration: 150,
              useNativeDriver: true,
            }),
          ]).start();
        }
      },
    })
  ).current;

  if (!currentTrack || isFullPlayerOpen) return null;
  if (!insideModal && isYouTubeModalOpen) return null;
  if (insideModal && !isYouTubeModalOpen) return null;

  const currentTrackImage = typeof currentTrack.image === 'string'
    ? { uri: currentTrack.image }
    : currentTrack.image?.uri
    ? { uri: currentTrack.image.uri }
    : currentTrack.image;

  const progressPercent =
    playbackDuration > 0
      ? Math.min((playbackPosition / playbackDuration) * 100, 100)
      : 0;

  return (
    <View style={[styles.wrapper, insideModal && styles.wrapperInsideModal]}>
      <Animated.View
        {...panResponder.panHandlers}
        style={[
          styles.container,
          {
            transform: [{ translateX: panX }],
            opacity: fadeAnim,
          },
        ]}
      >
        <TouchableOpacity
          activeOpacity={0.92}
          onPress={() => setIsFullPlayerOpen(true)}
          style={styles.innerTouchable}
        >
          {/* Glowing Progress Bar */}
          <View style={styles.progressBarBg}>
            <LinearGradient
              colors={['#8B5CF6', '#EC4899', '#06B6D4']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={[styles.progressBarFill, { width: `${progressPercent}%` }]}
            />
          </View>

          <View style={styles.contentRow}>
            {/* Album Art with violet border */}
            <View style={styles.artWrapper}>
              <Image source={currentTrackImage} style={styles.art} resizeMode="cover" />
            </View>

            {/* Title & Live Progress */}
            <View style={styles.meta}>
              <Text numberOfLines={1} style={styles.title}>
                {currentTrack.name}
              </Text>
              <View style={styles.timeMetaRow}>
                <Text numberOfLines={1} style={styles.desc}>
                  {currentTrack.artist || currentTrack.album || currentTrack.desc || 'Pulse Sound'}
                </Text>
                <View style={styles.timePill}>
                  <Text style={styles.timeElapsedText}>
                    {formatTime ? formatTime(playbackPosition) : '0:00'}
                  </Text>
                  <Text style={styles.timeDividerText}>/</Text>
                  <Text style={styles.timeRemainingText}>
                    {formatTime ? formatTime(playbackDuration || 0) : '0:00'}
                  </Text>
                </View>
              </View>
            </View>

            {/* Controls */}
            <View style={styles.controls}>
              <TouchableOpacity
                onPress={togglePlayPause}
                style={styles.playBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <LinearGradient
                  colors={['#8B5CF6', '#6D28D9']}
                  style={styles.playBtnGradient}
                >
                  <Ionicons
                    name={isPlaying ? 'pause' : 'play'}
                    size={18}
                    color="#FFFFFF"
                    style={{ marginLeft: isPlaying ? 0 : 2 }}
                  />
                </LinearGradient>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={nextTrack}
                style={styles.nextBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="play-skip-forward" size={20} color="#C4B5FD" />
              </TouchableOpacity>
            </View>
          </View>
        </TouchableOpacity>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: 12,
    marginBottom: 6,
  },
  wrapperInsideModal: {
    paddingHorizontal: 14,
    marginBottom: 8,
    marginTop: 4,
  },
  container: {
    backgroundColor: '#0D1124',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    overflow: 'hidden',
    shadowColor: '#8B5CF6',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 8,
  },
  innerTouchable: {
    width: '100%',
  },
  progressBarBg: {
    height: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    width: '100%',
  },
  progressBarFill: {
    height: '100%',
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 8,
  },
  artWrapper: {
    width: 44,
    height: 44,
    borderRadius: 10,
    overflow: 'hidden',
    marginRight: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  art: {
    width: '100%',
    height: '100%',
  },
  meta: {
    flex: 1,
    paddingRight: 6,
  },
  title: {
    color: '#F8FAFC',
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 2,
  },
  timeMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  desc: {
    color: '#A78BFA',
    fontSize: 11,
    flexShrink: 1,
    maxWidth: '52%',
  },
  timePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.22)',
  },
  timeElapsedText: {
    color: '#38BDF8',
    fontSize: 10,
    fontWeight: '800',
  },
  timeDividerText: {
    color: 'rgba(255, 255, 255, 0.35)',
    fontSize: 9,
    fontWeight: '600',
  },
  timeRemainingText: {
    color: '#C084FC',
    fontSize: 10,
    fontWeight: '800',
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingRight: 6,
  },
  playBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    overflow: 'hidden',
  },
  playBtnGradient: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  nextBtn: {
    padding: 4,
  },
});
