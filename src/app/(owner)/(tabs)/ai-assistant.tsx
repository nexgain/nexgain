import { useEffect, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View, type ScrollViewInstance, type TextInputInstance } from 'react-native';

import { AI_ACCENT, AI_ACCENT_SOFT, ResultCardView, RosterPicker } from '@/components/owner/ai-ui';
import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { Button, Card, Icon, OwnerIcons, OwnerScreen, ownerStyles, PageHeader, type IconName } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import {
  askAssistant,
  clearChat,
  deleteAllSavedChats,
  deleteSavedChat,
  newChat,
  openChat,
  retryLast,
  useAiChat,
  type Chat,
  type ChatMessage,
} from '@/data/ai-chat';
import { useBusiness } from '@/data/business';
import { formatShortDate } from '@/data/employee-roster';
import { systemOf } from '@/data/systems';
import { useIsAgency } from '@/systems/realestate/data/realestate';
import { AiActionCard } from '@/systems/hospitality/components/owner/ai-action-card';

const SUGGESTIONS: { label: string; question: string; icon: IconName }[] = [
  { label: 'Find this job', question: 'Find my next job', icon: OwnerIcons.calendar },
  { label: 'Find a transaction', question: 'Find my most recent transactions', icon: OwnerIcons.card },
  { label: 'Which invoices are overdue?', question: 'Which invoices are overdue?', icon: OwnerIcons.receipt },
  { label: 'Have material costs increased?', question: 'Have material costs increased?', icon: OwnerIcons.trendingUp },
];

/** NexGain Hospitality (cafes and restaurants): questions that fit a food business. */
const HOSPITALITY_SUGGESTIONS: { label: string; question: string; icon: IconName }[] = [
  { label: 'What’s my revenue this month?', question: 'What’s my revenue this month?', icon: OwnerIcons.money },
  { label: 'What’s my best seller this week?', question: 'What’s my best-selling item this week?', icon: OwnerIcons.trendingUp },
  { label: 'What’s my profit this month?', question: 'What’s my profit this month?', icon: OwnerIcons.receipt },
  { label: 'Which supplier do I spend most with?', question: 'Which supplier have I spent the most with this month?', icon: OwnerIcons.card },
];

/** NexGain Entertainment & Leisure venues: questions that fit a venue. */
const LEISURE_SUGGESTIONS: { label: string; question: string; icon: IconName }[] = [
  { label: 'How much did I take this week?', question: 'How much income did I take this week, and how does it compare with last week?', icon: OwnerIcons.money },
  { label: 'Which sales type earns the most?', question: 'Which sales type brought in the most this month?', icon: OwnerIcons.trendingUp },
  { label: 'When are my busiest times?', question: 'When are my busiest times of the day and week?', icon: OwnerIcons.clock },
  { label: 'Are my wages too high?', question: 'What were my wages as a percentage of income this week? Were any days over-staffed?', icon: OwnerIcons.receipt },
];

/** NexGain Real Estate: questions that fit an agent or agency. */
const REAL_ESTATE_SUGGESTIONS: { label: string; question: string; icon: IconName }[] = [
  { label: 'How much have I earned in fees?', question: 'How much have I earned in fees this financial year, and what’s my profit?', icon: OwnerIcons.money },
  { label: 'Who should I call today?', question: 'Which leads should I call today?', icon: OwnerIcons.bell },
  { label: 'Which listings are slow?', question: 'Which listings have been on the market longest without an offer?', icon: OwnerIcons.trendingUp },
  { label: 'How much GST do I owe?', question: 'How much GST is in my fees this quarter?', icon: OwnerIcons.receipt },
];

/** NexGain Delivery & Logistics. */
const DELIVERY_SUGGESTIONS: { label: string; question: string; icon: IconName }[] = [
  { label: 'How are today’s deliveries going?', question: 'How are today’s deliveries going? Who’s behind?', icon: OwnerIcons.trendingUp },
  { label: 'What’s my profit per drop?', question: 'What was my revenue, costs and profit per drop last week?', icon: OwnerIcons.money },
  { label: 'Which driver fails the most?', question: 'Which drivers had the most failed deliveries this month, and why?', icon: OwnerIcons.bell },
  { label: 'Approve this week’s timesheets', question: 'Approve the finished timesheets waiting for approval.', icon: OwnerIcons.calendar },
];

/** NexGain E-commerce: online sales, profit, spending and GST. */
const ECOMMERCE_SUGGESTIONS: { label: string; question: string; icon: IconName }[] = [
  { label: 'How’s my profit this month?', question: 'What’s my profit this month after expenses?', icon: OwnerIcons.money },
  { label: 'Where is my money going?', question: 'What are my biggest expenses this month?', icon: OwnerIcons.trendingUp },
  { label: 'How much GST do I owe?', question: 'How much GST do I owe this quarter?', icon: OwnerIcons.receipt },
  { label: 'Ideas to sell more', question: 'Give me three practical ideas to sell more online this month.', icon: OwnerIcons.lightbulb },
];

/** Agencies with staff: agents, commission and rentals too. */
const AGENCY_SUGGESTIONS: { label: string; question: string; icon: IconName }[] = [
  { label: 'How is the agency going?', question: 'How much agency commission have we kept this month, and what’s our profit?', icon: OwnerIcons.money },
  { label: 'Who are my top agents?', question: 'Which agents have sold the most this month, and what commission is ready to pay?', icon: OwnerIcons.people },
  { label: 'Which rentals are in arrears?', question: 'Which rentals are in arrears, and how much is owing?', icon: OwnerIcons.receipt },
  { label: 'Who should I call today?', question: 'Which leads should we call today?', icon: OwnerIcons.bell },
];

/**
 * Voice: the phone keyboard's own microphone types what you say (Expo has no
 * in-app speech-to-text, and this way it works in Expo Go with nothing to install).
 */
const MIC_TIP =
  Platform.OS === 'ios'
    ? {
        how: "Tap the microphone on your keyboard (bottom right) and say your question. Tap it again when you're done.",
        missing: "No microphone on the keyboard? Open Settings > General > Keyboard and turn on Enable Dictation.",
      }
    : Platform.OS === 'android'
      ? {
          how: 'Tap the microphone on your keyboard (top right on Gboard) and say your question.',
          missing: 'No microphone? Open Settings > System > Keyboard > Gboard > Voice typing and turn it on.',
        }
      : {
          how: "Use your computer's dictation to speak your question into the box.",
          missing: 'On a Mac press the Fn key twice; on Windows press the Windows key + H.',
        };

/** Previous chats shown before "See all". */
const SHOWN_CHATS = 5;

// The owner's AI Assistant: ask anything about the business and tap through
// to the real jobs, invoices and people.
export default function AiAssistantScreen() {
  const { current, saved, sending } = useAiChat();
  const [confirm, setConfirm] = useState<'clear' | 'delete-all' | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const chatOpen = current.messages.length > 0;
  // NexGain Hospitality: its own example questions (the other systems are unchanged).
  const system = systemOf(useBusiness());
  const agency = useIsAgency();
  const suggestions =
    system === 'hospitality'
      ? HOSPITALITY_SUGGESTIONS
      : system === 'leisure'
        ? LEISURE_SUGGESTIONS
        : system === 'delivery'
          ? DELIVERY_SUGGESTIONS
        : system === 'ecommerce'
          ? ECOMMERCE_SUGGESTIONS
        : system === 'realestate'
          ? agency
            ? AGENCY_SUGGESTIONS
            : REAL_ESTATE_SUGGESTIONS
          : SUGGESTIONS;

  // "Ask AI about this" on an insight opens this screen with a question ready to send.
  const { ask } = useLocalSearchParams<{ ask?: string }>();
  const navigation = useNavigation();
  useEffect(() => {
    if (!ask) return;
    askAssistant(ask);
    navigation.setParams({ ask: undefined } as never);
  }, [ask, navigation]);

  // New answers scroll into view (the chat and its type bar are at the top, under the header).
  const count = current.messages.length;
  const chatY = useRef(0);
  const chatHeight = useRef(0);
  useEffect(() => {
    if (count === 0) return;
    setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, chatY.current + chatHeight.current - 520), animated: true }), 150);
  }, [count, sending]);


  return (
    <OwnerScreen scrollRef={scrollRef}>
      <PageHeader
        title="AI Assistant"
        subtitle="Ask anything about your business"
        right={chatOpen ? <Button label="New chat" icon={OwnerIcons.sparkles} variant="secondary" onPress={newChat} /> : undefined}
      />

      {chatOpen ? (
        <View
          onLayout={(e) => {
            chatY.current = e.nativeEvent.layout.y;
            chatHeight.current = e.nativeEvent.layout.height;
          }}>
          <Card
            title={current.title || 'Chat'}
            icon={OwnerIcons.sparkles}
            right={
              <Pressable
                onPress={() => setConfirm('clear')}
                disabled={sending}
                accessibilityRole="button"
                accessibilityLabel="Clear this chat"
                hitSlop={8}
                style={({ pressed }) => [styles.clear, pressed && styles.pressed]}>
                <Icon name={{ ios: 'trash', android: 'delete', web: 'delete' }} color={C.textSecondary} size={14} />
                <Text style={styles.clearText}>Clear</Text>
              </Pressable>
            }>
            <View style={styles.thread}>
              {current.messages.map((m) => (
                <Message key={m.id} message={m} onRetry={retryLast} />
              ))}
              {sending && (
                <View style={styles.aiRow}>
                  <Avatar />
                  <View style={[styles.aiBubble, styles.thinking]}>
                    <ActivityIndicator color={AI_ACCENT} size="small" />
                    <Text style={styles.aiText}>Looking into it…</Text>
                  </View>
                </View>
              )}
            </View>
            {/* Keep the conversation going, right under the latest answer. */}
            <ChatInput placeholder="Ask a follow-up question…" disabled={sending} />
            <Text style={ownerStyles.mutedText}>The AI only uses your NexGain data. Check anything important before acting on it.</Text>
            <View style={styles.chatFooter}>
              {/* Files this chat under Previous chats and starts a fresh one (the same as New chat). */}
              <Button
                label="Save chat"
                icon={{ ios: 'tray.and.arrow.down.fill', android: 'save', web: 'save' }}
                disabled={sending}
                onPress={newChat}
              />
              <Button
                label="Clear chat"
                icon={{ ios: 'trash', android: 'delete', web: 'delete' }}
                variant="secondary"
                disabled={sending}
                onPress={() => setConfirm('clear')}
              />
            </View>
          </Card>
        </View>
      ) : (
        <>
          <Card title="Ask NexGain AI" icon={OwnerIcons.sparkles}>
            <ChatInput placeholder="Ask anything about your business" disabled={sending} />
          </Card>

          <View style={styles.suggestions}>
            <Text style={styles.sectionTitle}>Try asking...</Text>
            <View style={styles.grid}>
              {suggestions.map((s) => (
                <Pressable
                  key={s.label}
                  onPress={() => askAssistant(s.question)}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.chip, pressed && styles.pressed]}>
                  <View style={styles.chipIcon}>
                    <Icon name={s.icon} color={AI_ACCENT} size={16} />
                  </View>
                  <Text style={styles.chipText}>{s.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        </>
      )}

      <PreviousChats chats={saved} disabled={sending} onDeleteAll={() => setConfirm('delete-all')} />

      <ConfirmDialog
        visible={confirm !== null}
        message={
          confirm === 'clear'
            ? "Clear this chat? It will be deleted and won't be kept in Previous chats."
            : 'Delete all previous chats from this phone?'
        }
        confirmLabel={confirm === 'clear' ? 'Clear chat' : 'Delete all'}
        onConfirm={() => {
          if (confirm === 'clear') clearChat();
          else deleteAllSavedChats();
          setConfirm(null);
        }}
        onCancel={() => setConfirm(null)}
      />
    </OwnerScreen>
  );
}

/** The question box: type (or use the keyboard's microphone) and send. */
function ChatInput({ placeholder, disabled }: { placeholder: string; disabled: boolean }) {
  const [text, setText] = useState('');
  const [showMicTip, setShowMicTip] = useState(false);
  const inputRef = useRef<TextInputInstance>(null);
  const canSend = !!text.trim() && !disabled;

  function send() {
    if (!canSend) return;
    askAssistant(text);
    setText('');
    setShowMicTip(false);
  }

  return (
    <View style={styles.inputWrap}>
      <View style={styles.inputBox}>
        <TextInput
          ref={inputRef}
          value={text}
          onChangeText={setText}
          placeholder={placeholder}
          placeholderTextColor={C.textMuted}
          multiline
          maxLength={4000}
          returnKeyType="send"
          submitBehavior="blurAndSubmit"
          onSubmitEditing={send}
          accessibilityLabel={placeholder}
          style={styles.input}
        />
        <Pressable
          onPress={() => {
            // Speech-to-text uses the keyboard's own microphone (works in Expo Go, nothing to install).
            // Re-focusing brings the keyboard back up even if it was just closed.
            inputRef.current?.blur();
            setTimeout(() => inputRef.current?.focus(), 50);
            setShowMicTip(true);
          }}
          accessibilityRole="button"
          accessibilityLabel="Speak your question"
          hitSlop={6}
          style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
          <Icon name={{ ios: 'mic.fill', android: 'mic', web: 'mic' }} color={C.textSecondary} size={18} />
        </Pressable>
        <Pressable
          onPress={send}
          disabled={!canSend}
          accessibilityRole="button"
          accessibilityLabel="Send"
          style={({ pressed }) => [styles.sendButton, !canSend && styles.disabled, pressed && styles.pressed]}>
          <Icon name={{ ios: 'arrow.up', android: 'arrow_upward', web: 'arrow_upward' }} color={C.onAccent} size={18} />
        </Pressable>
      </View>
      {showMicTip && (
        <View style={styles.micTip}>
          <Icon name={{ ios: 'mic.fill', android: 'mic', web: 'mic' }} color={C.accent} size={16} />
          <View style={styles.flex}>
            <Text style={styles.micTipText}>{MIC_TIP.how}</Text>
            <Text style={styles.hint}>{MIC_TIP.missing}</Text>
          </View>
          <Pressable onPress={() => setShowMicTip(false)} accessibilityRole="button" accessibilityLabel="Close tip" hitSlop={10}>
            <Icon name={{ ios: 'xmark', android: 'close', web: 'close' }} color={C.textSecondary} size={14} />
          </Pressable>
        </View>
      )}
    </View>
  );
}

/** Chats from before: tap one to carry on with it, or delete it. */
function PreviousChats({ chats, disabled, onDeleteAll }: { chats: Chat[]; disabled: boolean; onDeleteAll: () => void }) {
  const [showAll, setShowAll] = useState(false);
  if (chats.length === 0) {
    return (
      <Card title="Previous chats" icon={{ ios: 'clock.arrow.circlepath', android: 'history', web: 'history' }}>
        <Text style={ownerStyles.mutedText}>
          No previous chats yet. When you tap New chat, the chat you were having is saved here so you can come back to it.
        </Text>
      </Card>
    );
  }
  const shown = showAll ? chats : chats.slice(0, SHOWN_CHATS);
  return (
    <Card
      title="Previous chats"
      icon={{ ios: 'clock.arrow.circlepath', android: 'history', web: 'history' }}
      right={
        <Pressable onPress={onDeleteAll} disabled={disabled} accessibilityRole="button" accessibilityLabel="Delete all previous chats" hitSlop={8}>
          <Text style={styles.clearText}>Delete all</Text>
        </Pressable>
      }>
      {shown.map((chat, i) => {
        const questions = chat.messages.filter((m) => m.role === 'user').length;
        return (
          <View key={chat.id} style={[styles.savedRow, i > 0 && styles.divider]}>
            <Pressable
              onPress={() => openChat(chat.id)}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={`Open chat: ${chat.title}`}
              style={({ pressed }) => [styles.savedMain, pressed && styles.pressed]}>
              <Icon name={{ ios: 'bubble.left.and.bubble.right', android: 'forum', web: 'forum' }} color={AI_ACCENT} size={16} />
              <View style={styles.flex}>
                <Text style={styles.savedTitle} numberOfLines={1}>
                  {chat.title || 'Chat'}
                </Text>
                <Text style={styles.savedMeta}>
                  {formatShortDate(new Date(chat.updatedAt))} · {questions} {questions === 1 ? 'question' : 'questions'}
                </Text>
              </View>
              <Icon name={OwnerIcons.chevron} color={C.textSecondary} size={12} />
            </Pressable>
            <Pressable
              onPress={() => deleteSavedChat(chat.id)}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityLabel={`Delete chat: ${chat.title}`}
              hitSlop={8}
              style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
              <Icon name={{ ios: 'trash', android: 'delete', web: 'delete' }} color={C.textSecondary} size={15} />
            </Pressable>
          </View>
        );
      })}
      {chats.length > SHOWN_CHATS && (
        <Button label={showAll ? 'Show fewer' : `See all ${chats.length} chats`} variant="secondary" onPress={() => setShowAll(!showAll)} />
      )}
    </Card>
  );
}

function Avatar() {
  return (
    <View style={styles.avatar}>
      <Image source={require('@/assets/nexgain-logo.png')} style={styles.avatarImage} contentFit="contain" accessibilityLabel="NexGain AI" />
    </View>
  );
}

function Message({ message: m, onRetry }: { message: ChatMessage; onRetry: () => void }) {
  if (m.role === 'user') {
    return (
      <View style={styles.userRow}>
        <View style={styles.userBubble}>
          <Text style={styles.userText}>{m.text}</Text>
        </View>
      </View>
    );
  }
  return (
    <View style={styles.aiRow}>
      <Avatar />
      <View style={styles.aiContent}>
        <View style={[styles.aiBubble, m.failed && styles.failedBubble]}>
          <Text style={[styles.aiText, m.failed && styles.failedText]} selectable>
            {m.text}
          </Text>
        </View>
        {m.cards.map((c) => (
          <ResultCardView key={`${c.type}:${c.id}`} card={c} />
        ))}
        {m.roster && <RosterPicker messageId={m.id} proposal={m.roster} done={!!m.rosterDone} />}
        {/* NexGain Hospitality: changes waiting for the owner's Yes / No. */}
        {m.actions?.map((a) => (
          <AiActionCard key={a.id} messageId={m.id} action={a} done={m.actionsDone?.[a.id]} />
        ))}
        {m.failed && <Button label="Try again" variant="secondary" onPress={onRetry} />}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  pressed: {
    opacity: 0.7,
  },
  disabled: {
    opacity: 0.45,
  },
  divider: {
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  inputWrap: {
    gap: Spacing.two,
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: Spacing.two,
    paddingVertical: Spacing.two,
    paddingLeft: Spacing.three,
    paddingRight: Spacing.two,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: C.inputBorder,
    backgroundColor: C.surface,
  },
  input: {
    flex: 1,
    minHeight: 36,
    maxHeight: 120,
    paddingTop: 8,
    paddingBottom: 8,
    color: C.text,
    fontSize: 16,
  },
  iconButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: C.accent,
  },
  hint: {
    color: C.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  micTip: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.two + 2,
    padding: Spacing.three - 4,
    borderRadius: Radius.medium,
    backgroundColor: AI_ACCENT_SOFT,
  },
  micTipText: {
    color: C.text,
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 2,
  },
  clear: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
  },
  chatFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: Spacing.two,
    paddingTop: Spacing.two,
    borderTopWidth: 1,
    borderTopColor: C.border,
  },
  clearText: {
    color: C.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  suggestions: {
    gap: Spacing.three - 4,
  },
  sectionTitle: {
    color: C.text,
    fontSize: 16,
    fontWeight: '700',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.three - 4,
  },
  chip: {
    flexGrow: 1,
    flexBasis: '45%',
    minHeight: 76,
    gap: Spacing.two,
    padding: Spacing.three - 4,
    borderRadius: Radius.medium,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.surface,
  },
  chipIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AI_ACCENT_SOFT,
  },
  chipText: {
    color: C.text,
    fontSize: 14,
    fontWeight: '600',
  },
  savedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
  },
  savedMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three - 4,
    paddingVertical: Spacing.two + 2,
  },
  savedTitle: {
    color: C.text,
    fontSize: 15,
    fontWeight: '600',
  },
  savedMeta: {
    color: C.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  thread: {
    gap: Spacing.three - 4,
  },
  userRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  userBubble: {
    maxWidth: '85%',
    paddingVertical: Spacing.two + 2,
    paddingHorizontal: Spacing.three - 2,
    borderRadius: 18,
    borderBottomRightRadius: 6,
    backgroundColor: C.accent,
  },
  userText: {
    color: C.onAccent,
    fontSize: 15,
    lineHeight: 21,
  },
  aiRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.two,
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    // Dark behind the logo (its "NEX" is white).
    backgroundColor: C.logoBackground,
    borderWidth: 1,
    borderColor: C.logoBackground,
  },
  avatarImage: {
    width: 24,
    height: 24,
  },
  aiContent: {
    flex: 1,
    gap: Spacing.two,
  },
  aiBubble: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    paddingVertical: Spacing.two + 2,
    paddingHorizontal: Spacing.three - 2,
    borderRadius: 18,
    borderTopLeftRadius: 6,
    // Inside the chat card, so one step lighter than the card itself.
    backgroundColor: C.surfaceRaised,
    borderWidth: 1,
    borderColor: C.border,
  },
  thinking: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  aiText: {
    color: C.text,
    fontSize: 15,
    lineHeight: 21,
  },
  failedBubble: {
    borderColor: C.warningBorder,
  },
  failedText: {
    color: C.warning,
  },
});
