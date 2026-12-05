// Keeping text boxes above the phone keyboard, everywhere in the app (all four
// systems, owner and employee, sign-up, forms and pop-ups).
//
// Uses only React Native's own parts, so it works in Expo Go and in real builds:
//
//   <KeyboardAwareScrollView>  A ScrollView for whole pages (the shared
//     OwnerScreen / EmployeeScreen wrappers use it). When a text box is tapped,
//     the page scrolls so the box sits just above the keyboard.
//       - iPhone: iOS's own keyboard insets (automaticallyAdjustKeyboardInsets).
//       - Android: apps are edge-to-edge, so the window no longer shrinks for
//         the keyboard. The page makes room (KeyboardAvoidingView, "padding")
//         and scrolls the focused box into view, also when moving to the next box.
//     Tapping outside a text box (or dragging the page) closes the keyboard;
//     buttons still work on the first tap, and Next / Done still work.
//
//   <KeyboardAvoider>  For pop-ups and sheets (Modal): lifts the sheet above the
//     keyboard. Wrap everything inside the Modal (backdrop and sheet).
//
// Computers (web) are unchanged: there's no on-screen keyboard.
import { forwardRef, useCallback, useEffect, useRef, type ReactNode } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

/** Space kept between the bottom of the text box and the top of the keyboard. */
const GAP = 24;

type InputLike = { measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void };

/** Scrolls `scroll` so the focused text box sits just above the keyboard (Android). */
function useScrollFocusedIntoView(scroll: React.RefObject<ScrollViewInstance | null>, offset: React.RefObject<number>) {
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    let keyboardTop: number | null = null;
    let last: unknown = null;
    let timer: ReturnType<typeof setInterval> | null = null;

    const reveal = () => {
      const input = TextInput.State.currentlyFocusedInput() as InputLike | null;
      if (!input?.measureInWindow || keyboardTop === null || !scroll.current) return;
      input.measureInWindow((_x, y, _w, h) => {
        if (keyboardTop === null || !scroll.current) return;
        const below = y + h + GAP - keyboardTop;
        // Too low (under the keyboard), or scrolled off the top.
        if (below > 0) scroll.current.scrollTo({ y: (offset.current ?? 0) + below, animated: true });
        else if (y < GAP * 2) scroll.current.scrollTo({ y: Math.max(0, (offset.current ?? 0) + y - GAP * 2), animated: true });
      });
    };

    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      keyboardTop = e.endCoordinates.screenY;
      last = TextInput.State.currentlyFocusedInput();
      // After the page has made room for the keyboard.
      setTimeout(reveal, 80);
      // Moving to the next box with the keyboard already open.
      if (timer) clearInterval(timer);
      timer = setInterval(() => {
        const now = TextInput.State.currentlyFocusedInput();
        if (now && now !== last) {
          last = now;
          setTimeout(reveal, 60);
        }
      }, 250);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      keyboardTop = null;
      last = null;
      if (timer) clearInterval(timer);
      timer = null;
    });
    return () => {
      show.remove();
      hide.remove();
      if (timer) clearInterval(timer);
    };
  }, [scroll, offset]);
}

export type KeyboardAwareScrollViewProps = ScrollViewProps & {
  /** Style for the outer box on Android (it fills its space by default). */
  containerStyle?: StyleProp<ViewStyle>;
};

/** A ScrollView that keeps the focused text box above the keyboard. Same props as ScrollView. */
export const KeyboardAwareScrollView = forwardRef<ScrollViewInstance, KeyboardAwareScrollViewProps>(function KeyboardAwareScrollView(
  { containerStyle, onScroll, keyboardShouldPersistTaps = 'handled', keyboardDismissMode, scrollEventThrottle, ...props },
  ref,
) {
  const inner = useRef<ScrollViewInstance | null>(null);
  const offset = useRef(0);
  useScrollFocusedIntoView(inner, offset);

  // Both our own ref and the caller's.
  const setRef = useCallback(
    (node: ScrollViewInstance | null) => {
      inner.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  const handleScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      offset.current = e.nativeEvent.contentOffset.y;
      onScroll?.(e);
    },
    [onScroll],
  );

  const scrollView = (
    <ScrollView
      ref={setRef}
      onScroll={handleScroll}
      scrollEventThrottle={scrollEventThrottle ?? 16}
      // Tap outside a text box: the keyboard closes (buttons still work first time).
      keyboardShouldPersistTaps={keyboardShouldPersistTaps}
      // Drag the page down: the keyboard closes.
      keyboardDismissMode={keyboardDismissMode ?? (Platform.OS === 'ios' ? 'interactive' : 'on-drag')}
      // iPhone: iOS moves the page up for the keyboard and scrolls to the box.
      automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
      {...props}
    />
  );

  if (Platform.OS !== 'android') return scrollView;
  return (
    // Grows to fill a full-height page, and sizes to its content in a pop-up sheet.
    <KeyboardAvoidingView behavior="padding" style={[styles.grow, containerStyle]}>
      {scrollView}
    </KeyboardAvoidingView>
  );
});

/**
 * For pop-ups (Modal) and screens with a box fixed at the bottom (e.g. a chat
 * box): moves its contents up above the keyboard. Wrap everything inside the
 * Modal, e.g. <Modal><KeyboardAvoider>{backdrop}{sheet}</KeyboardAvoider></Modal>.
 */
export function KeyboardAvoider({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  if (Platform.OS === 'web') return <>{children}</>;
  return (
    <KeyboardAvoidingView behavior="padding" style={[styles.fill, style]}>
      {children}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flexGrow: 1, flexShrink: 1 },
});
