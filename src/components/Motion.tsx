import { useEffect, useRef, type ReactNode } from 'react';
import {
  Animated,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ImageSourcePropType,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';

export function SpringPressable({
  children,
  style,
  containerStyle,
  scaleTo = 0.972,
  disabled,
  onPressIn,
  onPressOut,
  ...props
}: PressableProps & {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  scaleTo?: number;
}) {
  const scale = useRef(new Animated.Value(1)).current;

  function animate(toValue: number) {
    Animated.spring(scale, {
      toValue,
      useNativeDriver: true,
      speed: 36,
      bounciness: 6,
    }).start();
  }

  return (
    <Animated.View style={[containerStyle, { transform: [{ scale }] }]}>
      <Pressable
        disabled={disabled}
        onPressIn={(event) => {
          if (!disabled) animate(scaleTo);
          onPressIn?.(event);
        }}
        onPressOut={(event) => {
          animate(1);
          onPressOut?.(event);
        }}
        style={style}
        {...props}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}

export function FadeSlideIn({
  children,
  delay = 0,
  offset = 10,
  style,
}: {
  children: ReactNode;
  delay?: number;
  offset?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(offset)).current;

  useEffect(() => {
    const animation = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 280,
        delay,
        useNativeDriver: true,
      }),
      Animated.spring(translateY, {
        toValue: 0,
        delay,
        speed: 18,
        bounciness: 4,
        useNativeDriver: true,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [delay, opacity, translateY]);

  return (
    <Animated.View style={[style, { opacity, transform: [{ translateY }] }]}>
      {children}
    </Animated.View>
  );
}

export function BounceAvatar({
  source,
  size = 64,
  borderColor,
  label,
  onPress,
}: {
  source: ImageSourcePropType;
  size?: number;
  borderColor: string;
  label: string;
  onPress?: () => void;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const tilt = useRef(new Animated.Value(0)).current;

  function trigger() {
    Animated.sequence([
      Animated.parallel([
        Animated.timing(scale, { toValue: 0.9, duration: 75, useNativeDriver: true }),
        Animated.timing(tilt, { toValue: -1, duration: 75, useNativeDriver: true }),
      ]),
      Animated.parallel([
        Animated.spring(scale, { toValue: 1, speed: 18, bounciness: 14, useNativeDriver: true }),
        Animated.spring(tilt, { toValue: 0, speed: 16, bounciness: 12, useNativeDriver: true }),
      ]),
    ]).start();
    onPress?.();
  }

  const rotate = tilt.interpolate({
    inputRange: [-1, 0, 1],
    outputRange: ['-5deg', '0deg', '5deg'],
  });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={trigger}
      hitSlop={6}
    >
      <Animated.View
        style={[
          styles.avatarFrame,
          {
            width: size,
            height: size,
            borderRadius: size * 0.34,
            borderColor,
            transform: [{ scale }, { rotate }],
          },
        ]}
      >
        <Image source={source} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
      </Animated.View>
    </Pressable>
  );
}

export function LightboxModal({
  visible,
  source,
  title,
  subtitle,
  aspectRatio = 0.75,
  onClose,
}: {
  visible: boolean;
  source: ImageSourcePropType | null;
  title?: string;
  subtitle?: string;
  aspectRatio?: number;
  onClose: () => void;
}) {
  const safe = useSafeAreaInsets();
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) {
      anim.setValue(0);
      return;
    }
    Animated.spring(anim, {
      toValue: 1,
      speed: 20,
      bounciness: 5,
      useNativeDriver: true,
    }).start();
  }, [anim, visible]);

  if (!visible || !source) return null;

  const scale = anim.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] });

  return (
    <Modal
      transparent
      visible={visible}
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.lightboxOverlay,
          { paddingTop: safe.top + 16, paddingBottom: safe.bottom + 24 },
        ]}
      >
        <Pressable accessibilityLabel="关闭大图" style={StyleSheet.absoluteFill} onPress={onClose} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭大图"
          onPress={onClose}
          style={[styles.lightboxClose, { top: safe.top + 14 }]}
        >
          <X color="#ffffff" size={22} />
        </Pressable>
        <Animated.View style={[styles.lightboxCard, { opacity: anim, transform: [{ scale }] }]}>
          <Image
            source={source}
            style={[styles.lightboxImage, { aspectRatio }]}
            resizeMode="cover"
          />
          {(title || subtitle) && (
            <View style={styles.lightboxCaption}>
              {!!title && <Text style={styles.lightboxTitle}>{title}</Text>}
              {!!subtitle && <Text style={styles.lightboxSub}>{subtitle}</Text>}
            </View>
          )}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  avatarFrame: {
    overflow: 'hidden',
    borderWidth: 2,
  },
  lightboxOverlay: {
    flex: 1,
    backgroundColor: '#07130ed9',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
  },
  lightboxClose: {
    position: 'absolute',
    right: 18,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#ffffff24',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  lightboxCard: {
    width: '100%',
    maxWidth: 420,
    alignItems: 'center',
    gap: 14,
  },
  lightboxImage: {
    width: '100%',
    maxHeight: '76%',
    borderRadius: 20,
  },
  lightboxCaption: {
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
  },
  lightboxTitle: {
    color: '#ffffff',
    fontSize: 19,
    fontWeight: '700',
    textAlign: 'center',
  },
  lightboxSub: {
    color: '#d6e3dc',
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
  },
});
