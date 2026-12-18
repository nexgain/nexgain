// NexGain E-commerce: Customer Inbox (More › Customer Inbox; separate from the
// team's Messages). Customers' emails come in from the owner's own Gmail /
// Outlook (connected with inbox access); Instagram DMs, Facebook Messenger,
// Shopify chat and TikTok are coming soon. Each conversation shows the
// customer's orders and tracking, saved replies, an AI-drafted reply (always
// reviewed before sending), who it's assigned to, and open / closed.
// Header: waiting for a reply, average first reply time.
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { FormField, TextField } from "@/components/owner/form";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  goBack,
  OwnerScreen,
  PageHeader,
} from "@/components/owner/ui";
import { Colors as C, Radius, Spacing } from "@/constants/theme";
import {
  connectAccount,
  useConnectedAccounts,
} from "@/data/connected-accounts";
import { employeeFullName, useEmployees } from "@/data/employees";
import { router } from "@/lib/nav";
import { supabase } from "@/lib/supabase";

import {
  EcIcons,
  ecStyles as s,
  Pills,
  Tile,
  Tiles,
} from "../components/ec-ui";
import { PickField } from "../components/ec-form";
import {
  DEFAULT_SAVED_REPLIES,
  draftCustomerReply,
  fillSavedReply,
  isUnanswered,
  loadConversation,
  loadConversations,
  loadSavedReplies,
  replyStats,
  saveSavedReply,
  sendCustomerReply,
  syncInbox,
  updateConversation,
  type Conversation,
  type Message,
  type SavedReply,
} from "../data/customers";
import { loadPageSettings, orderPageUrl } from "../data/shipping";

type Filter = "open" | "unanswered" | "closed" | "all";
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-AU", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

/** staff: the team member's Customer Inbox tab (their own links, orders without money). */
export function EcommerceInboxScreen({ staff = false }: { staff?: boolean }) {
  const accounts = useConnectedAccounts();
  const [filter, setFilter] = useState<Filter>("open");
  const [list, setList] = useState<Conversation[] | null>(null);
  const [all, setAll] = useState<Conversation[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const reload = useCallback(() => {
    loadConversations(filter).then(setList);
    loadConversations("all").then(setAll);
  }, [filter]);
  useFocusEffect(reload);
  const stats = replyStats(all);
  const email = accounts.find(
    (a) => a.provider === "google" || a.provider === "microsoft",
  );

  return (
    <OwnerScreen>
      <PageHeader
        title="Customer Inbox"
        subtitle="Customer messages from every channel."
        onBack={staff ? undefined : () => goBack("/ecommerce/menu" as never)}
      />
      <Tiles columns={2}>
        <Tile
          label="Waiting for a reply"
          value={String(stats.waiting)}
          warn={stats.waiting > 0}
        />
        <Tile
          label="Average first reply"
          value={
            stats.averageFirstReplyMinutes == null
              ? "–"
              : stats.averageFirstReplyMinutes < 90
                ? `${stats.averageFirstReplyMinutes} min`
                : `${Math.round(stats.averageFirstReplyMinutes / 60)} h`
          }
        />
      </Tiles>
      {staff ? null : (
        <Card>
          <Text style={s.title}>Email</Text>
          <Text style={s.small}>
            {email
              ? `Customers’ emails to ${email.email} come in here every 10 minutes (only from people who have ordered, or replies to a conversation).`
              : "Connect Gmail or Outlook with inbox access so customers’ emails come in here."}
          </Text>
          <View style={styles.links}>
            <Pressable
              onPress={async () => {
                setMessage("Checking…");
                const r = await syncInbox();
                setMessage(r.error ?? `${r.data?.added ?? 0} new.`);
                reload();
              }}
              accessibilityRole="button"
              hitSlop={6}
            >
              <Text style={styles.link}>Check now</Text>
            </Pressable>
            <Pressable
              onPress={() =>
                connectAccount(
                  email?.provider === "microsoft" ? "microsoft" : "google",
                  { access: "invoices" },
                ).then(reload)
              }
              accessibilityRole="button"
              hitSlop={6}
            >
              <Text style={styles.link}>
                {email ? "Allow inbox access again" : "Connect Gmail"}
              </Text>
            </Pressable>
            {!email ? (
              <Pressable
                onPress={() =>
                  connectAccount("microsoft", { access: "invoices" }).then(
                    reload,
                  )
                }
                accessibilityRole="button"
                hitSlop={6}
              >
                <Text style={styles.link}>Connect Outlook</Text>
              </Pressable>
            ) : null}
          </View>
          <Text style={s.small}>
            Instagram DMs, Facebook Messenger, Shopify chat and TikTok: coming
            soon.
          </Text>
          {message ? <Text style={s.muted}>{message}</Text> : null}
        </Card>
      )}
      <Pills
        options={[
          { id: "open", label: "Open" },
          { id: "unanswered", label: `Waiting (${stats.waiting})` },
          { id: "closed", label: "Closed" },
          { id: "all", label: "All" },
        ]}
        value={filter}
        onChange={setFilter}
      />
      {list === null ? (
        <ActivityIndicator color={C.accent} />
      ) : list.length === 0 ? (
        <Card>
          <EmptyState icon={EcIcons.chat} message="No conversations here." />
        </Card>
      ) : (
        <View style={s.listCard}>
          {list.map((c, i) => (
            <Pressable
              key={c.id}
              onPress={() =>
                router.push({
                  pathname: staff
                    ? "/ecommerce/customer-chat/[id]"
                    : "/ecommerce/conversation/[id]",
                  params: { id: c.id },
                } as never)
              }
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.row,
                i > 0 && s.divider,
                pressed && s.pressed,
              ]}
            >
              <View style={s.flex}>
                <Text
                  style={[s.title, c.unread && styles.bold]}
                  numberOfLines={1}
                >
                  {c.customerName || c.customerHandle}
                </Text>
                <Text style={s.small} numberOfLines={1}>
                  {c.subject || c.channel} · {when(c.lastMessageAt)}
                </Text>
              </View>
              {isUnanswered(c) ? (
                <Badge label="Waiting" tone="warning" />
              ) : null}
              {c.unread ? <View style={styles.dot} /> : null}
            </Pressable>
          ))}
        </View>
      )}
      <SavedRepliesCard />
    </OwnerScreen>
  );
}

function SavedRepliesCard() {
  const [list, setList] = useState<SavedReply[]>([]);
  const [edit, setEdit] = useState<{
    id: string | null;
    title: string;
    body: string;
  } | null>(null);
  const reload = useCallback(() => {
    loadSavedReplies().then(setList);
  }, []);
  useFocusEffect(reload);
  return (
    <Card title="Saved replies">
      {list.map((r, i) => (
        <Pressable
          key={r.id}
          onPress={() => setEdit({ ...r })}
          accessibilityRole="button"
          style={[styles.saved, i > 0 && s.divider]}
        >
          <Text style={s.title}>{r.title}</Text>
          <Text style={s.small} numberOfLines={2}>
            {r.body}
          </Text>
        </Pressable>
      ))}
      {list.length === 0 && !edit ? (
        <Button
          label="Add the usual ones (where’s my order, returns, sizing, shipping)"
          variant="secondary"
          onPress={async () => {
            for (const r of DEFAULT_SAVED_REPLIES)
              await saveSavedReply({ id: null, ...r });
            reload();
          }}
        />
      ) : null}
      {edit ? (
        <View style={styles.form}>
          <FormField label="Title">
            <TextField
              value={edit.title}
              onChangeText={(title) => setEdit({ ...edit, title })}
              accessibilityLabel="Saved reply title"
            />
          </FormField>
          <FormField label="Message ({first_name}, {order_number}, {status}, {tracking}, {returns_page} are filled in)">
            <TextField
              value={edit.body}
              onChangeText={(body) => setEdit({ ...edit, body })}
              multiline
              accessibilityLabel="Saved reply"
            />
          </FormField>
          <Button
            label="Save"
            onPress={async () => {
              await saveSavedReply(edit);
              setEdit(null);
              reload();
            }}
          />
          <Button
            label="Cancel"
            variant="secondary"
            onPress={() => setEdit(null)}
          />
        </View>
      ) : (
        <Button
          label="New saved reply"
          variant="secondary"
          onPress={() => setEdit({ id: null, title: "", body: "" })}
        />
      )}
    </Card>
  );
}

type OrderLite = {
  id: string;
  number: string;
  status: string;
  total: number;
  carrier: string;
  tracking: string;
  trackingUrl: string;
  placedAt: string;
};

export function EcommerceConversationScreen({
  staff = false,
}: {
  staff?: boolean;
}) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const back = staff
    ? "/ecommerce/customer-messages"
    : "/ecommerce/customer-inbox";
  const employees = useEmployees().filter((e) => !e.deletedAt);
  const [data, setData] = useState<
    { conversation: Conversation; messages: Message[] } | null | undefined
  >(undefined);
  const [orders, setOrders] = useState<OrderLite[]>([]);
  const [saved, setSaved] = useState<SavedReply[]>([]);
  const [pageSlug, setPageSlug] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!id) return;
    loadConversation(id).then(async (d) => {
      setData(d);
      if (d?.conversation.customerId) {
        // Staff get orders without money (the database only gives money to those allowed).
        const { data: o } = staff
          ? await supabase.rpc("ec_staff_customer_orders", {
              p_customer: d.conversation.customerId,
            })
          : await supabase
              .from("ec_orders")
              .select(
                "id, order_number, status, total, carrier, tracking_number, tracking_url, placed_at",
              )
              .eq("customer_id", d.conversation.customerId)
              .order("placed_at", { ascending: false })
              .limit(5);
        setOrders(
          ((o ?? []) as Record<string, unknown>[]).map((r) => ({
            id: String(r.id),
            number: String(r.order_number ?? ""),
            status: String(r.status ?? ""),
            total: Number(r.total ?? 0),
            carrier: String(r.carrier ?? ""),
            tracking: String(r.tracking_number ?? ""),
            trackingUrl: String(r.tracking_url ?? ""),
            placedAt: String(r.placed_at ?? ""),
          })),
        );
      }
    });
    loadSavedReplies().then(setSaved);
    loadPageSettings().then((p) => setPageSlug(p?.slug ?? null));
  }, [id, staff]);
  useFocusEffect(load);

  if (data === undefined) {
    return (
      <OwnerScreen>
        <PageHeader title="Conversation" onBack={() => goBack(back as never)} />
        <ActivityIndicator color={C.accent} />
      </OwnerScreen>
    );
  }
  if (!data) {
    return (
      <OwnerScreen>
        <PageHeader title="Conversation" onBack={() => goBack(back as never)} />
        <Text style={s.muted}>This conversation couldn’t be found.</Text>
      </OwnerScreen>
    );
  }
  const c = data.conversation;
  const latest = orders[0];

  async function send() {
    setBusy("send");
    setError(null);
    const r = await sendCustomerReply(c.id, text);
    setBusy(null);
    if (r.error) return setError(r.error);
    setText("");
    load();
  }

  async function draft() {
    setBusy("draft");
    setError(null);
    const r = await draftCustomerReply(c.id);
    setBusy(null);
    if (r.error) return setError(r.error);
    setText(r.data?.text ?? "");
  }

  return (
    <OwnerScreen>
      <PageHeader
        title={c.customerName || c.customerHandle}
        subtitle={[c.customerHandle, c.channel].filter(Boolean).join(" · ")}
        onBack={() => goBack(back as never)}
      />
      {orders.length ? (
        <Card title="Their orders">
          {orders.map((o, i) => (
            <Pressable
              key={o.id}
              disabled={staff}
              onPress={() =>
                router.push({
                  pathname: "/ecommerce/order/[id]",
                  params: { id: o.id },
                } as never)
              }
              accessibilityRole={staff ? undefined : "button"}
              style={[styles.order, i > 0 && s.divider]}
            >
              <View style={s.flex}>
                <Text style={s.title}>
                  {o.number} · {o.status.replace("_", " ")}
                </Text>
                <Text style={s.small}>
                  {new Date(o.placedAt).toLocaleDateString("en-AU")}
                  {o.tracking ? ` · ${o.carrier} ${o.tracking}` : ""}
                </Text>
              </View>
            </Pressable>
          ))}
        </Card>
      ) : null}
      <Card title={c.subject || "Messages"}>
        {data.messages.map((m) => (
          <View
            key={m.id}
            style={[
              styles.bubble,
              m.direction === "out" ? styles.out : styles.in,
            ]}
          >
            <Text style={s.body}>{m.body}</Text>
            <Text style={s.small}>
              {m.direction === "out"
                ? m.senderName || "You"
                : c.customerName || "Customer"}{" "}
              · {when(m.createdAt)}
            </Text>
          </View>
        ))}
      </Card>
      <Card title="Reply">
        {saved.length ? (
          <PickField
            label="Use a saved reply"
            value={null}
            options={saved.map((r) => ({ id: r.id, label: r.title }))}
            onChange={(rid) => {
              const r = saved.find((x) => x.id === rid);
              if (r)
                setText(
                  fillSavedReply(r.body, {
                    firstName: c.customerName.split(" ")[0] ?? "",
                    orderNumber: latest?.number ?? "",
                    status: latest?.status.replace("_", " ") ?? "",
                    tracking: latest?.trackingUrl || latest?.tracking || "",
                    returnsPage: orderPageUrl(pageSlug) ?? "",
                  }),
                );
            }}
            placeholder="Choose…"
          />
        ) : null}
        <TextField
          value={text}
          onChangeText={setText}
          multiline
          placeholder="Write your reply"
          accessibilityLabel="Reply"
        />
        <View style={styles.two}>
          <Button
            label={busy === "draft" ? "Writing…" : "AI draft"}
            variant="secondary"
            onPress={draft}
            disabled={busy !== null}
            fill
          />
          <Button
            label={busy === "send" ? "Sending…" : "Send"}
            onPress={send}
            disabled={busy !== null || !text.trim() || c.channel !== "email"}
            fill
          />
        </View>
        {c.channel !== "email" ? (
          <Text style={s.small}>
            Replies on {c.channel} are coming soon. Reply in that app for now.
          </Text>
        ) : null}
        <Text style={s.small}>
          AI drafts use their orders and tracking. Check it before you send.
        </Text>
        {error ? <Text style={s.danger}>{error}</Text> : null}
      </Card>
      <Card>
        {employees.length ? (
          <PickField
            label="Assigned to"
            value={c.assignedTo}
            options={employees.map((e) => ({
              id: e.id,
              label: employeeFullName(e),
            }))}
            onChange={async (assigned_to) => {
              await updateConversation(c.id, { assigned_to });
              load();
            }}
            allowNone="Not assigned"
          />
        ) : null}
        <Button
          label={c.status === "open" ? "Close conversation" : "Reopen"}
          variant="secondary"
          onPress={async () => {
            await updateConversation(c.id, {
              status: c.status === "open" ? "closed" : "open",
            });
            load();
          }}
        />
      </Card>
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.two,
    paddingVertical: Spacing.three - 4,
    minHeight: 60,
  },
  bold: { fontWeight: "800" },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.accent },
  links: { flexDirection: "row", gap: Spacing.four, flexWrap: "wrap" },
  link: { color: C.accent, fontSize: 14, fontWeight: "700" },
  saved: { paddingVertical: Spacing.two, gap: 2 },
  form: { gap: Spacing.two },
  order: { paddingVertical: Spacing.two },
  bubble: {
    padding: Spacing.three - 4,
    borderRadius: Radius.medium,
    gap: 4,
    maxWidth: "92%",
  },
  in: { backgroundColor: C.background, alignSelf: "flex-start" },
  out: { backgroundColor: C.accentSoft, alignSelf: "flex-end" },
  two: { flexDirection: "row", gap: Spacing.two },
});
