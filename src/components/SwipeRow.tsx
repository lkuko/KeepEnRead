import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Animated,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

export type SwipeAction = {
  key: string;
  label: string;
  color: string;
  textColor?: string;
  icon?: ReactNode;
  onPress: () => void;
};

type SwipeRegistry = {
  register: (id: string, close: () => void) => () => void;
  notifyOpen: (id: string) => void;
  closeAll: (except?: string) => void;
};

const SwipeContext = createContext<SwipeRegistry | null>(null);

export function useSwipeController() {
  const closers = useRef(new Map<string, () => void>());
  const active = useRef<string | null>(null);

  return useMemo<SwipeRegistry>(
    () => ({
      register(id, close) {
        closers.current.set(id, close);
        return () => {
          closers.current.delete(id);
          if (active.current === id) active.current = null;
        };
      },
      notifyOpen(id) {
        if (active.current && active.current !== id) {
          closers.current.get(active.current)?.();
        }
        active.current = id;
      },
      closeAll(except) {
        for (const [id, close] of closers.current) {
          if (id !== except) close();
        }
        if (!except) active.current = null;
      },
    }),
    [],
  );
}

export function SwipeGroup({
  controller,
  children,
}: {
  controller?: SwipeRegistry;
  children: ReactNode;
}) {
  const internal = useSwipeController();
  const value = controller ?? internal;
  return <SwipeContext.Provider value={value}>{children}</SwipeContext.Provider>;
}

const ACTION_WIDTH = 72;

export function SwipeRow({
  id,
  actions,
  radius = 14,
  disabled = false,
  style,
  children,
}: {
  id: string;
  actions: readonly SwipeAction[];
  radius?: number;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const registry = useContext(SwipeContext);
  const totalWidth = actions.length * ACTION_WIDTH;
  const translateX = useRef(new Animated.Value(0)).current;
  const offset = useRef(0);
  const open = useRef(false);
  const [isOpen, setIsOpen] = useState(false);
  const widthRef = useRef(totalWidth);
  widthRef.current = totalWidth;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const snapTo = useCallback(
    (target: number) => {
      offset.current = target;
      open.current = target < 0;
      setIsOpen(target < 0);
      Animated.spring(translateX, {
        toValue: target,
        useNativeDriver: true,
        speed: 24,
        bounciness: 3,
      }).start();
    },
    [translateX],
  );

  const close = useCallback(() => {
    if (offset.current !== 0 || open.current) snapTo(0);
  }, [snapTo]);

  useEffect(() => {
    if (!registry) return;
    return registry.register(id, close);
  }, [close, id, registry]);

  useEffect(() => {
    if (disabled && open.current) close();
  }, [close, disabled]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, g) => {
          if (disabledRef.current || widthRef.current <= 0) return false;
          if (Math.abs(g.dx) < 10 || Math.abs(g.dx) <= Math.abs(g.dy) * 1.35) return false;
          return open.current ? g.dx > 0 || g.dx < 0 : g.dx < 0;
        },
        onPanResponderGrant: () => {
          registry?.notifyOpen(id);
          translateX.stopAnimation((val) => {
            offset.current = val;
          });
        },
        onPanResponderMove: (_evt, g) => {
          const width = widthRef.current;
          const next = offset.current + g.dx;
          const clamped = Math.max(-width - 14, Math.min(0, next));
          translateX.setValue(clamped);
        },
        onPanResponderRelease: (_evt, g) => {
          const width = widthRef.current;
          const finalX = offset.current + g.dx;
          const shouldOpen = finalX < -width * 0.35 || (g.vx < -0.35 && finalX < -18);
          if (shouldOpen) {
            registry?.notifyOpen(id);
            snapTo(-width);
          } else {
            snapTo(0);
          }
        },
        onPanResponderTerminate: () => {
          snapTo(open.current ? -widthRef.current : 0);
        },
        onPanResponderTerminationRequest: () => false,
      }),
    [id, registry, snapTo, translateX],
  );

  if (!actions.length) return <View style={style}>{children}</View>;

  const actionsOpacity = translateX.interpolate({
    inputRange: [-18, -2, 0],
    outputRange: [1, 0, 0],
    extrapolate: 'clamp',
  });

  return (
    <View style={[styles.container, { borderRadius: radius }, style]}>
      <Animated.View
        pointerEvents={isOpen ? 'auto' : 'none'}
        style={[styles.actions, { width: totalWidth, opacity: actionsOpacity }]}
      >
        {actions.map((action) => (
          <Pressable
            key={action.key}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            onPress={() => {
              close();
              action.onPress();
            }}
            style={({ pressed }) => [
              styles.actionBtn,
              {
                width: ACTION_WIDTH,
                backgroundColor: action.color,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            {action.icon}
            <Text style={[styles.actionText, { color: action.textColor ?? '#ffffff' }]}>
              {action.label}
            </Text>
          </Pressable>
        ))}
      </Animated.View>
      <Animated.View
        {...panResponder.panHandlers}
        style={{ transform: [{ translateX }] }}
      >
        {children}
        {isOpen && (
          <Pressable
            accessibilityLabel="收起侧滑菜单"
            onPress={close}
            style={StyleSheet.absoluteFill}
          />
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
  },
  actions: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    flexDirection: 'row',
  },
  actionBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
  },
  actionText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
