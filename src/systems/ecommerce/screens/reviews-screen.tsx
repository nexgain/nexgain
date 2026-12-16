// NexGain E-commerce: Reviews (More › Reviews). Rating per product (lowest
// first), every review, bad review alerts (1–2 stars go to Notifications),
// replies with an AI draft. Shopify has no built-in reviews API (reviews live
// in review apps), so reviews are added here or imported from a review app's
// CSV until a review app connection is built.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { FormField, TextField } from '@/components/owner/form';
import { Button, Card, EmptyState, goBack, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Spacing } from '@/constants/theme';
import { useProducts } from '@/systems/retail/data/stock';

import { EcIcons, ecStyles as s } from '../components/ec-ui';
import { Chips, InfoRow, PickField } from '../components/ec-form';
import { draftReviewReply, loadReviews, ratingsByProduct, saveReview, type Review } from '../data/customers';

const stars = (n: number) => '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);

export function EcommerceReviewsScreen() {
  const products = useProducts();
  const [list, setList] = useState<Review[] | null>(null);
  const [edit, setEdit] = useState<(Omit<Review, 'id' | 'repliedAt'> & { id: string | null }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    loadReviews().then(setList);
  }, []);
  useFocusEffect(reload);
  const nameOf = (id: string | null) => products.find((p) => p.id === id)?.name ?? 'Store';
  const byProduct = ratingsByProduct(list ?? []);
  const overall = list?.length ? Math.round((list.reduce((t, r) => t + r.rating, 0) / list.length) * 10) / 10 : null;

  return (
    <OwnerScreen>
      <PageHeader title="Reviews" subtitle={overall ? `${overall} ★ average from ${list!.length} reviews` : 'What customers say about your products.'} onBack={() => goBack('/ecommerce/menu' as never)} />
      {list === null ? <ActivityIndicator color={C.accent} /> : null}
      {byProduct.length ? (
        <Card title="Rating per product (lowest first)">
          {byProduct.slice(0, 12).map((r) => (
            <InfoRow key={r.productId} label={nameOf(r.productId)} value={`${r.average} ★ (${r.count})`} tone={r.average < 3.5 ? 'bad' : r.average < 4.2 ? 'warn' : 'good'} />
          ))}
        </Card>
      ) : null}
      {edit ? (
        <Card title={edit.id ? 'Review' : 'Add a review'}>
          <PickField label="Product" value={edit.productId} options={products.map((p) => ({ id: p.id, label: p.name }))} onChange={(productId) => setEdit({ ...edit, productId })} allowNone="The store in general" />
          <Chips options={[1, 2, 3, 4, 5].map((n) => ({ id: String(n), label: `${n} ★` }))} value={String(edit.rating)} onChange={(v) => setEdit({ ...edit, rating: Number(v) })} />
          <FormField label="Title">
            <TextField value={edit.title} onChangeText={(title) => setEdit({ ...edit, title })} accessibilityLabel="Review title" />
          </FormField>
          <FormField label="Review">
            <TextField value={edit.body} onChangeText={(body) => setEdit({ ...edit, body })} multiline accessibilityLabel="Review" />
          </FormField>
          <FormField label="Name">
            <TextField value={edit.author} onChangeText={(author) => setEdit({ ...edit, author })} accessibilityLabel="Reviewer name" />
          </FormField>
          <FormField label="Your reply">
            <TextField value={edit.reply} onChangeText={(reply) => setEdit({ ...edit, reply })} multiline accessibilityLabel="Reply" />
          </FormField>
          {edit.id ? (
            <Button
              label={busy ? 'Writing…' : 'AI draft a reply'}
              variant="secondary"
              disabled={busy}
              onPress={async () => {
                setBusy(true);
                const r = await draftReviewReply(edit.id!);
                setBusy(false);
                if (r.error) setError(r.error);
                else setEdit({ ...edit, reply: r.data?.text ?? '' });
              }}
            />
          ) : null}
          {error ? <Text style={s.danger}>{error}</Text> : null}
          <Button
            label="Save"
            onPress={async () => {
              const e = await saveReview(edit);
              setError(e);
              if (!e) {
                setEdit(null);
                reload();
              }
            }}
          />
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </Card>
      ) : (
        <Button
          label="Add a review"
          variant="secondary"
          onPress={() => setEdit({ id: null, productId: null, channelId: null, rating: 5, title: '', body: '', author: '', reviewedOn: new Date().toISOString().slice(0, 10), reply: '' })}
        />
      )}
      {list && list.length === 0 ? (
        <Card>
          <EmptyState icon={EcIcons.chat} message="No reviews yet. Turn on the review request email in Marketing › Follow-ups to get more." />
        </Card>
      ) : null}
      {(list ?? []).map((r) => (
        <Pressable key={r.id} onPress={() => setEdit({ ...r })} accessibilityRole="button">
          <Card>
            <View style={s.row}>
              <Text style={[styles.stars, r.rating <= 2 && s.danger]}>{stars(r.rating)}</Text>
              <Text style={[s.small, s.flex]}>
                {nameOf(r.productId)} · {r.author || 'Customer'} · {r.reviewedOn}
              </Text>
            </View>
            {r.title ? <Text style={s.title}>{r.title}</Text> : null}
            {r.body ? <Text style={s.body}>{r.body}</Text> : null}
            {r.reply ? <Text style={s.muted}>Your reply: {r.reply}</Text> : <Text style={[s.small, r.rating <= 3 && s.warn]}>Not replied yet</Text>}
          </Card>
        </Pressable>
      ))}
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  stars: { color: C.warning, fontSize: 16, letterSpacing: 1 },
  pad: { gap: Spacing.two },
});
