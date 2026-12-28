// A simple drawing of a card machine showing where to find the pairing code,
// Station ID or terminal ID (on the screen, the sticker underneath, or a
// receipt), with the spot highlighted and labelled in words too.
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Rect, Text as SvgText } from 'react-native-svg';

import { Colors as C, Radius, Spacing } from '@/constants/theme';
import type { Spot } from '@/data/card-readers';

export function TerminalPicture({ spot, label }: { spot: Spot; label: string }) {
  const hi = C.warning;
  return (
    <View style={styles.wrap} accessible accessibilityLabel={`Where to look: ${label}`}>
      <Svg width={220} height={150} viewBox="0 0 220 150">
        {spot === 'sticker' ? (
          <>
            {/* The machine turned over: the sticker underneath. */}
            <Rect x={40} y={14} width={140} height={122} rx={16} fill={C.surface} stroke={C.border} strokeWidth={2} />
            <Rect x={62} y={46} width={96} height={52} rx={6} fill="none" stroke={hi} strokeWidth={3} />
            <Line x1={72} y1={62} x2={148} y2={62} stroke={C.textSecondary} strokeWidth={3} />
            <Line x1={72} y1={74} x2={130} y2={74} stroke={C.textSecondary} strokeWidth={3} />
            <Line x1={72} y1={86} x2={140} y2={86} stroke={C.textSecondary} strokeWidth={3} />
            <SvgText x={110} y={124} fontSize={11} fill={C.textSecondary} textAnchor="middle">
              underneath
            </SvgText>
          </>
        ) : spot === 'receipt' ? (
          <>
            {/* A receipt with the terminal ID line highlighted. */}
            <Rect x={70} y={6} width={80} height={138} rx={4} fill={C.surface} stroke={C.border} strokeWidth={2} />
            {[22, 34, 46, 82, 94, 106, 118].map((y) => (
              <Line key={y} x1={80} y1={y} x2={y % 24 === 0 ? 120 : 140} y2={y} stroke={C.textSecondary} strokeWidth={3} />
            ))}
            <Rect x={74} y={56} width={72} height={18} rx={3} fill="none" stroke={hi} strokeWidth={3} />
            <SvgText x={110} y={69} fontSize={10} fill={C.text} textAnchor="middle">
              TID 12345678
            </SvgText>
          </>
        ) : spot === 'app' ? (
          <>
            {/* A phone showing NexGain linked to a card machine. */}
            <Rect x={30} y={10} width={64} height={128} rx={10} fill={C.surface} stroke={C.border} strokeWidth={2} />
            <Rect x={38} y={24} width={48} height={92} rx={4} fill="none" stroke={hi} strokeWidth={3} />
            <Line x1={100} y1={74} x2={128} y2={74} stroke={C.textSecondary} strokeWidth={3} strokeDasharray="5,4" />
            <Rect x={134} y={30} width={62} height={100} rx={10} fill={C.surface} stroke={C.border} strokeWidth={2} />
            <Rect x={142} y={40} width={46} height={30} rx={4} fill={C.accentSoft} />
          </>
        ) : (
          <>
            {/* The front: the code shows on the screen. */}
            <Rect x={60} y={4} width={100} height={142} rx={14} fill={C.surface} stroke={C.border} strokeWidth={2} />
            <Rect x={72} y={16} width={76} height={50} rx={5} fill={C.accentSoft} stroke={hi} strokeWidth={3} />
            <SvgText x={110} y={46} fontSize={14} fontWeight="bold" fill={C.text} textAnchor="middle">
              1234 5678
            </SvgText>
            {[0, 1, 2].map((r) =>
              [0, 1, 2].map((c) => <Circle key={`${r}${c}`} cx={86 + c * 24} cy={86 + r * 18} r={6} fill={C.neutralSoft} stroke={C.border} />),
            )}
          </>
        )}
      </Svg>
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', gap: Spacing.one, padding: Spacing.two, borderRadius: Radius.medium, backgroundColor: C.background },
  label: { color: C.textSecondary, fontSize: 13, textAlign: 'center' },
});
