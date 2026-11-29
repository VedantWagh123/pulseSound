import React, { useState, useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Animated,
  Dimensions,
  Alert as RNAlert,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

const { width } = Dimensions.get('window');

let alertListener = null;
const originalRNAlert = RNAlert.alert;

/**
 * Trigger the custom dark glassmorphic Pulse Alert dialog
 */
export const showPulseAlert = (title, message, buttons = [], options = {}) => {
  if (alertListener) {
    alertListener({ title, message, buttons, options });
  } else {
    originalRNAlert(title, message, buttons, options);
  }
};

// Safely monkey-patch React Native's default Alert.alert so ALL existing and future alerts
// automatically render this premium dark UI instead of the native white dialog
try {
  Object.defineProperty(RNAlert, 'alert', {
    value: (title, message, buttons, options) => {
      showPulseAlert(title, message, buttons, options);
    },
    configurable: true,
    writable: true,
  });
} catch (_) {
  try {
    RNAlert.alert = (title, message, buttons, options) => {
      showPulseAlert(title, message, buttons, options);
    };
  } catch (_) {}
}

export const PulseAlertModal = () => {
  const [visible, setVisible] = useState(false);
  const [alertData, setAlertData] = useState({
    title: '',
    message: '',
    buttons: [],
    options: {},
  });

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(0.92)).current;

  useEffect(() => {
    alertListener = (data) => {
      setAlertData(data);
      setVisible(true);
      fadeAnim.setValue(0);
      scaleAnim.setValue(0.92);
      Animated.parallel([
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.spring(scaleAnim, {
          toValue: 1,
          friction: 8,
          tension: 80,
          useNativeDriver: true,
        }),
      ]).start();
    };

    return () => {
      alertListener = null;
    };
  }, [fadeAnim, scaleAnim]);

  const handleDismiss = () => {
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 0,
        duration: 140,
        useNativeDriver: true,
      }),
      Animated.timing(scaleAnim, {
        toValue: 0.94,
        duration: 140,
        useNativeDriver: true,
      }),
    ]).start(() => {
      setVisible(false);
    });
  };

  const handleButtonPress = (btn) => {
    handleDismiss();
    if (typeof btn?.onPress === 'function') {
      setTimeout(() => {
        try {
          btn.onPress();
        } catch (e) {
          console.warn('[PulseAlert] Button press error:', e);
        }
      }, 100);
    }
  };

  if (!visible) return null;

  const buttons = Array.isArray(alertData.buttons) && alertData.buttons.length > 0
    ? alertData.buttons
    : [{ text: 'OK', style: 'default' }];

  const isDestructive = buttons.some((b) => b.style === 'destructive') ||
    alertData.title?.toLowerCase().includes('delete') ||
    alertData.title?.toLowerCase().includes('remove') ||
    alertData.title?.toLowerCase().includes('clear');

  const isError = alertData.title?.toLowerCase().includes('error') ||
    alertData.title?.toLowerCase().includes('failed') ||
    alertData.title?.toLowerCase().includes('unable');

  const iconSymbol = isDestructive ? '🗑️' : (isError ? '⚠️' : '✨');
  const accentGradient = isDestructive
    ? ['#EF4444', '#DC2626']
    : (isError ? ['#F59E0B', '#D97706'] : ['#8B5CF6', '#38BDF8']);

  return (
    <Modal
      transparent
      visible={visible}
      animationType="none"
      onRequestClose={handleDismiss}
      statusBarTranslucent
    >
      <View style={styles.overlay}>
        <Animated.View style={[styles.backdrop, { opacity: fadeAnim }]}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={alertData.options?.cancelable ? handleDismiss : undefined}
          />
        </Animated.View>

        <Animated.View
          style={[
            styles.cardContainer,
            {
              opacity: fadeAnim,
              transform: [{ scale: scaleAnim }],
            },
          ]}
        >
          {/* Subtle luminous glow ring */}
          <LinearGradient
            colors={isDestructive ? ['#EF444455', '#7C3AED22'] : ['#8B5CF666', '#38BDF822']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.glowBorder}
          >
            <View style={styles.innerCard}>
              {/* Header Icon */}
              <View style={styles.iconCircle}>
                <Text style={styles.iconText}>{iconSymbol}</Text>
              </View>

              {/* Title */}
              {Boolean(alertData.title) && (
                <Text style={styles.titleText}>{alertData.title}</Text>
              )}

              {/* Message */}
              {Boolean(alertData.message) && (
                <Text style={styles.messageText}>{alertData.message}</Text>
              )}

              {/* Actions */}
              <View
                style={[
                  styles.buttonRow,
                  buttons.length > 2 ? styles.buttonCol : null,
                ]}
              >
                {buttons.map((btn, idx) => {
                  const isCancel = btn.style === 'cancel';
                  const isBtnDestructive = btn.style === 'destructive';

                  if (isCancel) {
                    return (
                      <TouchableOpacity
                        key={`alert-btn-${idx}`}
                        style={[styles.btn, styles.cancelBtn]}
                        onPress={() => handleButtonPress(btn)}
                        activeOpacity={0.75}
                      >
                        <Text style={styles.cancelBtnText}>{btn.text || 'Cancel'}</Text>
                      </TouchableOpacity>
                    );
                  }

                  return (
                    <TouchableOpacity
                      key={`alert-btn-${idx}`}
                      style={[styles.btn, styles.actionBtn]}
                      onPress={() => handleButtonPress(btn)}
                      activeOpacity={0.8}
                    >
                      <LinearGradient
                        colors={isBtnDestructive ? ['#EF4444', '#DC2626'] : accentGradient}
                        start={{ x: 0, y: 0 }}
                        end={{ x: 1, y: 0 }}
                        style={styles.actionBtnGradient}
                      >
                        <Text style={styles.actionBtnText}>{btn.text || 'OK'}</Text>
                      </LinearGradient>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </LinearGradient>
        </Animated.View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 28,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(5, 7, 18, 0.82)',
  },
  cardContainer: {
    width: Math.min(width - 48, 360),
    borderRadius: 22,
    overflow: 'hidden',
  },
  glowBorder: {
    padding: 1.5,
    borderRadius: 22,
  },
  innerCard: {
    backgroundColor: '#0F1122',
    borderRadius: 21,
    paddingHorizontal: 22,
    paddingTop: 24,
    paddingBottom: 20,
    alignItems: 'center',
  },
  iconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#181B34',
    borderWidth: 1,
    borderColor: '#2D3256',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  iconText: {
    fontSize: 22,
  },
  titleText: {
    color: '#F8FAFC',
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 8,
    letterSpacing: 0.2,
  },
  messageText: {
    color: '#94A3B8',
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 22,
    paddingHorizontal: 4,
  },
  buttonRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 10,
    justifyContent: 'center',
  },
  buttonCol: {
    flexDirection: 'column',
    gap: 8,
  },
  btn: {
    flex: 1,
    height: 44,
    borderRadius: 14,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  cancelBtn: {
    backgroundColor: '#1B1E36',
    borderWidth: 1,
    borderColor: '#292D50',
  },
  cancelBtnText: {
    color: '#94A3B8',
    fontSize: 14,
    fontWeight: '600',
  },
  actionBtn: {
    elevation: 3,
  },
  actionBtnGradient: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  actionBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
});
