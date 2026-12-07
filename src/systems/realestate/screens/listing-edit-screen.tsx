// NexGain Real Estate: add or edit a listing. The same form on both sides:
//   owner  /realestate/listing/new or /<id>     (Listings tab)
//   agent  /realestate/my-listing/new or /<id>  (the agent's own Listings tab)
// Status at the top: Appraisal, Listed, Under offer, Under contract, Sold,
// Withdrawn. Marking it Sold needs the sale price; the agency fee (sale price
// x fee %, GST included) is then worked out and counted. Agencies pick the
// agent; the agent's commission is then ready on the Agents page.
// An agent's listing is always theirs: they can't change the agent, the
// agency fee % (the owner's) or delete it (they mark it Withdrawn). The
// database enforces this too (20261222000000_real_estate_agent_listings.sql).
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/owner/confirm-dialog';
import { SelectBox } from '@/components/owner/employee-ui';
import { FormField, TextField } from '@/components/owner/form';
import { Button, Card, goBack, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C, Radius, Spacing } from '@/constants/theme';
import { useBusiness } from '@/data/business';
import { currentEmployeeStore, useCurrentEmployee } from '@/data/current-employee';
import { formatMoney } from '@/data/payroll';
import { router } from '@/lib/nav';

import { OptionalDate } from '../components/optional-date';
import { reStyles as s } from '../components/re-ui';
import { feeFor, gstInFee, splitFee } from '../data/numbers';
import {
  deleteListing,
  removeListingPhoto,
  saveListing,
  APPROVAL_LABEL,
  approveListing,
  sendBackListing,
  STAGE_HELP,
  STAGE_LABEL,
  STAGES_FOR,
  uploadListingPhoto,
  useRealEstate,
  type Agent,
  type Listing,
  type ListingDraft,
  type ListingPhoto,
  type ListingType,
  type Stage,
} from '../data/realestate';

const TYPES = ['House', 'Unit / apartment', 'Townhouse', 'Land', 'Acreage / rural', 'Commercial', 'Other'] as const;

export type ListingMode = 'owner' | 'agent';
const LIST_PATH: Record<ListingMode, string> = { owner: '/realestate/listings', agent: '/realestate/my-listings' };

const blank = (feePercent: number, agentId: string | null): ListingDraft => ({
  id: null,
  agentId,
  address: '',
  suburb: '',
  state: '',
  postcode: '',
  propertyType: 'House',
  beds: null,
  baths: null,
  cars: null,
  priceText: '',
  priceLow: null,
  priceHigh: null,
  stage: 'appraisal',
  listingType: 'sale',
  landSize: '',
  description: '',
  photos: [],
  contractDate: null,
  weeklyRent: null,
  leaseStart: null,
  leaseEnd: null,
  feeType: 'percent',
  feeFlat: null,
  secondAgentId: null,
  secondAgentShare: 50,
  vendorName: '',
  vendorPhone: '',
  vendorEmail: '',
  enquiries: 0,
  offers: 0,
  note: '',
  listedOn: null,
  financeDate: null,
  settlementDate: null,
  salePrice: null,
  feePercent,
});

const num = (t: string) => (t.trim() === '' ? null : Number(t.replace(/[$,\s]/g, '')));
const show = (n: number | null) => (n === null ? '' : String(n));

/**
 * Why the agent side has no agent record to show. Everyone who joins a real
 * estate agency is made an agent automatically (by the database), so this only
 * shows while loading, before the database update has been run, or if the
 * owner has marked them as no longer with the agency.
 */
export function agentMissingText(re: { loaded: boolean; notReady: boolean; agents?: Agent[] }) {
  if (!re.loaded) return 'Loading…';
  if (re.notReady) return 'Real estate isn’t switched on yet: the agency’s database update hasn’t been run. Ask the agency owner to run it, then open the app again.';
  // Staff (Group B): listings and appointments are for agents.
  const me = currentEmployeeStore.get();
  if (me && re.agents?.some((a) => a.employeeId === me.id && a.active && a.workerGroup === 'staff')) {
    return 'Listings are for agents. You’re set up as staff, so your shifts are on My Schedule. If that’s wrong, ask the agency owner.';
  }
  return 'You’re not an active agent at this agency right now. Ask the agency owner to check you on their Agents page.';
}

/** The signed-in person's record at the agency (agents and staff). */
export function useMyRecord(): Agent | null {
  const me = useCurrentEmployee();
  const re = useRealEstate();
  return re.agents.find((a) => !!me && a.employeeId === me.id && a.active) ?? null;
}

/** The signed-in agent (Group A only: staff get null, so listing pages are closed to them). */
export function useMyAgent(): Agent | null {
  const mine = useMyRecord();
  return mine && mine.workerGroup === 'agent' ? mine : null;
}

export function ListingEditScreen({ mode = 'owner' }: { mode?: ListingMode }) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const re = useRealEstate();
  const myAgent = useMyAgent();
  const existing = re.listings.find((l) => l.id === id) ?? null;
  const missing = (id !== 'new' && !existing) || (mode === 'agent' && !myAgent);
  if (missing) {
    return (
      <OwnerScreen>
        {mode === 'agent' ? <Stack.Screen options={{ headerShown: false }} /> : null}
        <PageHeader title="Listing" onBack={() => goBack(LIST_PATH[mode] as never)} />
        <Text style={s.muted}>
          {mode === 'agent' && !myAgent ? agentMissingText(re) : !re.loaded ? 'Loading…' : 'This listing wasn’t found.'}
        </Text>
      </OwnerScreen>
    );
  }
  return <Form key={existing?.id ?? 'new'} existing={existing} mode={mode} myAgent={myAgent} />;
}

function Form({ existing, mode, myAgent }: { existing: Listing | null; mode: ListingMode; myAgent: Agent | null }) {
  const re = useRealEstate();
  const business = useBusiness();
  const agentSide = mode === 'agent';
  const agency = re.settings.mode === 'agency';
  const listPath = LIST_PATH[mode] as never;
  const [d, setD] = useState<ListingDraft>(existing ? { ...existing } : blank(re.settings.defaultFeePercent, agentSide ? (myAgent?.id ?? null) : null));
  const [text, setText] = useState({
    beds: show(d.beds),
    baths: show(d.baths),
    cars: show(d.cars),
    salePrice: show(d.salePrice),
    feePercent: show(d.feePercent),
    enquiries: String(d.enquiries),
    offers: String(d.offers),
    feeFlat: show(d.feeFlat),
    weeklyRent: show(d.weeklyRent),
    secondShare: String(d.secondAgentShare),
  });
  const [photoBusy, setPhotoBusy] = useState(false);
  // New listings: photos go in a folder named for this form until it's saved.
  const [photoKey] = useState(() => existing?.id ?? `new-${Date.now().toString(36)}`);
  const lease = d.listingType === 'lease';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (changes: Partial<ListingDraft>) => setD((x) => ({ ...x, ...changes }));
  const setT = (k: keyof typeof text, v: string) => setText((x) => ({ ...x, [k]: v }));

  const sale = num(text.salePrice);
  const pct = num(text.feePercent);
  const flat = num(text.feeFlat);
  const fee = d.feeType === 'flat' ? (flat !== null && Number.isFinite(flat) ? flat : null) : sale && pct !== null && Number.isFinite(sale) && Number.isFinite(pct) ? feeFor(sale, pct) : null;
  const agent = re.agents.find((a) => a.id === d.agentId) ?? null;
  const second = re.agents.find((a) => a.id === d.secondAgentId) ?? null;
  const secondShare = num(text.secondShare) ?? 0;
  const split = fee !== null && agent ? splitFee(fee, agent.splitPercent) : null;
  const secondPart = split && second ? Math.round(split.agent * secondShare) / 100 : 0;

  function setType(listingType: ListingType) {
    set({ listingType, stage: STAGES_FOR[listingType].includes(d.stage) ? d.stage : STAGES_FOR[listingType][0] });
  }

  async function addPhotos() {
    setError(null);
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: 10, quality: 0.7 });
    if (picked.canceled) return;
    setPhotoBusy(true);
    const added: ListingPhoto[] = [];
    for (const asset of picked.assets.slice(0, Math.max(0, 20 - d.photos.length))) {
      const r = await uploadListingPhoto(photoKey, { uri: asset.uri, mimeType: asset.mimeType, fileName: asset.fileName });
      if (r.error) {
        setError(r.error);
        break;
      }
      if (r.photo) added.push(r.photo);
    }
    setPhotoBusy(false);
    setD((x) => ({ ...x, photos: [...x.photos, ...added] }));
  }

  function removePhoto(path: string) {
    setD((x) => ({ ...x, photos: x.photos.filter((ph) => ph.path !== path) }));
    removeListingPhoto(path).catch(() => {});
  }
  const gstRegistered = business?.gstRegistered ?? false;
  // Locked once commission on this sale is being paid (owed / payable commission can still change).
  const commissionLocked = existing ? re.commissions.some((c) => c.listingId === existing.id && c.status !== 'ready' && c.status !== 'pending') : false;
  const approval = existing?.approvalStatus ?? (agentSide ? 'pending' : 'approved');
  const [reason, setReason] = useState('');
  const [sendingBack, setSendingBack] = useState(false);
  const [approving, setApproving] = useState(false);
  // Only agents (Group A) can be given listings.
  const listingAgents = re.agents.filter((a) => a.workerGroup === 'agent' && (a.active || a.id === d.agentId));
  const agentGone = !!existing && !!existing.agentId && !re.agents.some((a) => a.id === existing.agentId && a.active && a.workerGroup === 'agent');

  async function approve() {
    if (!existing) return;
    setApproving(true);
    setError(null);
    const e = await approveListing(existing.id);
    setApproving(false);
    if (e) setError(e);
  }

  async function sendBack() {
    if (!existing) return;
    setApproving(true);
    setError(null);
    const e = await sendBackListing(existing.id, reason);
    setApproving(false);
    if (e) return setError(e);
    setSendingBack(false);
    setReason('');
  }

  async function save() {
    setError(null);
    if (!d.address.trim()) return setError('Enter the property’s address.');
    const ints = (['beds', 'baths', 'cars', 'enquiries', 'offers'] as const).map((k) => [k, num(text[k])] as const);
    for (const [k, v] of ints) if (v !== null && (!Number.isInteger(v) || v < 0)) return setError(`Check ${k} (a whole number).`);
    if (pct === null || !Number.isFinite(pct) || pct < 0 || pct > 20) return setError('The agency fee is a % from 0 to 20 (e.g. 2.2).');
    if (d.feeType === 'flat' && flat !== null && (!Number.isFinite(flat) || flat < 0)) return setError('Check the flat agency fee.');
    if (d.stage === 'settled' && d.feeType === 'flat' && flat === null) return setError('Enter the agency fee (a flat $ amount).');
    const rent = num(text.weeklyRent);
    if (rent !== null && (!Number.isFinite(rent) || rent < 0)) return setError('Check the weekly rent.');
    if (d.stage === 'leased' && !rent) return setError('Enter the weekly rent to mark it as leased.');
    if (d.leaseStart && d.leaseEnd && d.leaseEnd < d.leaseStart) return setError('The lease ends before it starts.');
    if (d.secondAgentId && (!Number.isFinite(secondShare) || secondShare < 0 || secondShare > 100)) return setError('The second agent’s share is a % from 0 to 100.');
    if (sale !== null && (!Number.isFinite(sale) || sale <= 0)) return setError('Check the sale price.');
    if (d.stage === 'settled' && !sale) return setError('Enter the sale price to mark it as sold.');
    setBusy(true);
    const get = (k: (typeof ints)[number][0]) => ints.find(([x]) => x === k)![1];
    const r = await saveListing({
      ...d,
      beds: get('beds'),
      baths: get('baths'),
      cars: get('cars'),
      enquiries: get('enquiries') ?? 0,
      offers: get('offers') ?? 0,
      salePrice: lease ? null : sale,
      feePercent: pct,
      feeFlat: d.feeType === 'flat' ? flat : null,
      weeklyRent: rent,
      secondAgentShare: d.secondAgentId ? secondShare : 50,
      listedOn: d.stage !== 'appraisal' && d.stage !== 'withdrawn' && !d.listedOn ? new Date().toISOString().slice(0, 10) : d.listedOn,
    });
    setBusy(false);
    if (r.error) return setError(r.error);
    goBack(listPath);
  }

  async function remove() {
    if (!existing) return;
    setConfirmDelete(false);
    const e = await deleteListing(existing.id);
    if (e) return setError(e);
    goBack(listPath);
  }

  return (
    <OwnerScreen>
      {agentSide ? <Stack.Screen options={{ headerShown: false }} /> : null}
      <PageHeader
        title={existing ? existing.address : 'Add listing'}
        subtitle={existing ? `${STAGE_LABEL[existing.stage]} · ${APPROVAL_LABEL[existing.approvalStatus]}` : agentSide ? 'It’s saved under your name and sent to your agency for approval.' : undefined}
        onBack={() => goBack(listPath)}
      />

      {/* Approval: agents' listings wait for the owner before they go live. */}
      {existing && approval !== 'approved' ? (
        <View style={[s.card, approval === 'changes_needed' ? styles.warnCard : styles.infoCard]}>
          <Text style={s.title}>{approval === 'pending' ? (agentSide ? 'Waiting for Owner approval' : 'Waiting for your approval') : 'Changes needed'}</Text>
          {approval === 'changes_needed' ? <Text style={s.body}>Reason: {existing.rejectionReason}</Text> : null}
          <Text style={s.muted}>
            {agentSide
              ? approval === 'pending'
                ? 'Your agency checks new listings before they go live. You’ll get a notification when it’s approved.'
                : 'Fix what’s asked, then tap “Save and resubmit”. It goes back to your agency for approval.'
              : approval === 'pending'
                ? `Added by ${re.agents.find((a) => a.id === existing.agentId)?.name ?? 'an agent'}${existing.submittedAt ? ` on ${new Date(existing.submittedAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}. It isn’t live until you approve it.`
                : 'Sent back to the agent. It comes back here when they resubmit.'}
          </Text>
          {!agentSide && approval === 'pending' ? (
            sendingBack ? (
              <>
                <FormField label="What needs changing? (the agent sees this)">
                  <TextField value={reason} onChangeText={setReason} multiline placeholder="e.g. Add the land size and better photos" accessibilityLabel="Reason" />
                </FormField>
                <View style={styles.pair}>
                  <View style={styles.flex1}>
                    <Button label={approving ? 'Sending…' : 'Send back'} onPress={sendBack} disabled={approving} />
                  </View>
                  <View style={styles.flex1}>
                    <Button label="Cancel" variant="secondary" onPress={() => setSendingBack(false)} />
                  </View>
                </View>
              </>
            ) : (
              <View style={styles.pair}>
                <View style={styles.flex1}>
                  <Button label={approving ? 'Approving…' : 'Approve'} onPress={approve} disabled={approving} />
                </View>
                <View style={styles.flex1}>
                  <Button label="Send back" variant="secondary" onPress={() => setSendingBack(true)} />
                </View>
              </View>
            )
          ) : null}
        </View>
      ) : null}

      <Card title="Status" icon={OwnerIcons.chart}>
        <View style={styles.segment} accessibilityRole="radiogroup" accessibilityLabel="Sale or lease">
          {(['sale', 'lease'] as const).map((k) => (
            <Pressable key={k} onPress={() => setType(k)} accessibilityRole="radio" accessibilityState={{ selected: d.listingType === k }} style={[styles.segmentItem, d.listingType === k && styles.segmentOn]}>
              <Text style={[styles.segmentText, d.listingType === k && styles.segmentTextOn]}>{k === 'sale' ? 'For sale' : 'For lease'}</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Status">
          {STAGES_FOR[d.listingType].map((st) => (
            <Pressable key={st} onPress={() => set({ stage: st as Stage })} accessibilityRole="radio" accessibilityState={{ selected: d.stage === st }} style={[styles.chip, d.stage === st && styles.chipOn]}>
              <Text style={[styles.chipText, d.stage === st && styles.chipTextOn]}>{STAGE_LABEL[st as Stage]}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={s.muted}>{STAGE_HELP[d.stage]}</Text>
        {d.stage === 'settled' && !sale ? <Text style={s.warn}>Add the sale price under “Sale and fee” below.</Text> : null}
        {d.stage === 'settled' ? (
          <View style={styles.pair}>
            <FormField label="Contract date" style={styles.flex1}>
              <OptionalDate label="Contract date" value={d.contractDate} onChange={(contractDate) => set({ contractDate })} />
            </FormField>
            <FormField label="Settlement date" style={styles.flex1}>
              <OptionalDate label="Settlement date" value={d.settlementDate} onChange={(settlementDate) => set({ settlementDate })} />
            </FormField>
          </View>
        ) : null}
        {lease ? (
          <>
            <FormField label={d.stage === 'leased' ? 'Weekly rent ($)' : 'Asking rent per week ($)'}>
              <TextField value={text.weeklyRent} onChangeText={(t) => setT('weeklyRent', t)} keyboardType="decimal-pad" placeholder="e.g. 650" accessibilityLabel="Weekly rent" />
            </FormField>
            {d.stage === 'leased' ? (
              <View style={styles.pair}>
                <FormField label="Lease start" style={styles.flex1}>
                  <OptionalDate label="Lease start" value={d.leaseStart} onChange={(leaseStart) => set({ leaseStart })} />
                </FormField>
                <FormField label="Lease end" style={styles.flex1}>
                  <OptionalDate label="Lease end" value={d.leaseEnd} onChange={(leaseEnd) => set({ leaseEnd })} />
                </FormField>
              </View>
            ) : null}
          </>
        ) : null}
      </Card>

      <Card title="Photos" icon={{ ios: 'photo.on.rectangle', android: 'photo_library', web: 'photo_library' } as never}>
        {d.photos.length > 0 ? (
          <View style={styles.photos}>
            {d.photos.map((ph) => (
              <View key={ph.path} style={styles.photoBox}>
                {ph.uri ? <Image source={{ uri: ph.uri }} style={styles.photo} contentFit="cover" /> : <View style={styles.photo} />}
                <Pressable onPress={() => removePhoto(ph.path)} accessibilityRole="button" accessibilityLabel="Remove photo" hitSlop={6} style={styles.photoRemove}>
                  <Text style={styles.photoRemoveText}>×</Text>
                </Pressable>
              </View>
            ))}
          </View>
        ) : (
          <Text style={s.muted}>No photos yet. The first photo shows on the listing card.</Text>
        )}
        <Button label={photoBusy ? 'Uploading…' : '+ Add photos'} variant="secondary" onPress={addPhotos} disabled={photoBusy || d.photos.length >= 20} />
      </Card>

      <Card title="Property" icon={OwnerIcons.receipt}>
        <FormField label="Address">
          <TextField value={d.address} onChangeText={(t) => set({ address: t })} placeholder="e.g. 12 Bay St" accessibilityLabel="Address" />
        </FormField>
        <View style={styles.pair}>
          <FormField label="Suburb" style={styles.flex2}>
            <TextField value={d.suburb} onChangeText={(t) => set({ suburb: t })} accessibilityLabel="Suburb" />
          </FormField>
          <FormField label="State" style={styles.flex1}>
            <TextField value={d.state} onChangeText={(t) => set({ state: t.toUpperCase() })} maxLength={3} accessibilityLabel="State" />
          </FormField>
          <FormField label="Postcode" style={styles.flex1}>
            <TextField value={d.postcode} onChangeText={(t) => set({ postcode: t.replace(/\D/g, '') })} maxLength={4} keyboardType="number-pad" accessibilityLabel="Postcode" />
          </FormField>
        </View>
        <FormField label="Property type">
          <SelectBox label="Property type" value={(TYPES as readonly string[]).includes(d.propertyType) ? (d.propertyType as (typeof TYPES)[number]) : 'Other'} options={TYPES} onChange={(propertyType) => set({ propertyType })} />
        </FormField>
        <View style={styles.pair}>
          {(['beds', 'baths', 'cars'] as const).map((k) => (
            <FormField key={k} label={k === 'beds' ? 'Beds' : k === 'baths' ? 'Baths' : 'Car spaces'} style={styles.flex1}>
              <TextField value={text[k]} onChangeText={(t) => setT(k, t.replace(/\D/g, ''))} keyboardType="number-pad" accessibilityLabel={k} />
            </FormField>
          ))}
        </View>
        <FormField label="Land size">
          <TextField value={d.landSize} onChangeText={(t) => set({ landSize: t })} placeholder="e.g. 607 m²" accessibilityLabel="Land size" />
        </FormField>
        {!lease ? (
          <FormField label="Price guide (as it shows)">
            <TextField value={d.priceText} onChangeText={(t) => set({ priceText: t })} placeholder="e.g. $1.45m – $1.55m, Offers over $700,000, Auction" accessibilityLabel="Price guide" />
          </FormField>
        ) : null}
        <FormField label="Description">
          <TextField value={d.description} onChangeText={(t) => set({ description: t })} multiline placeholder="What makes it special…" accessibilityLabel="Description" />
        </FormField>
      </Card>

      {agency && !agentSide ? (
        <Card title={existing ? 'Listing agent (reassign)' : 'Listing agent'} icon={OwnerIcons.people}>
          {agentGone || (existing && !existing.agentId && !['settled', 'leased', 'withdrawn'].includes(existing.stage)) ? (
            <Text style={s.warn}>Needs agent: choose who looks after it now.</Text>
          ) : null}
          {listingAgents.length === 0 ? (
            <Text style={s.muted}>Add your agents on the Agents page first.</Text>
          ) : (
            <SelectBox
              label="Listing agent"
              value={d.agentId ?? ''}
              options={['', ...listingAgents.map((a) => a.id)]}
              display={(v) => (v ? (re.agents.find((a) => a.id === v)?.name ?? v) : 'Needs agent')}
              onChange={(v) => set({ agentId: v || null })}
            />
          )}
          {existing ? <Text style={s.small}>Reassigning moves it to the new agent’s My Listings; the old agent can’t edit it any more. It’s kept in the history below.</Text> : null}
          {!lease && re.agents.length > 1 ? (
            <>
              <FormField label="Second (selling) agent, if two agents share the sale">
                <SelectBox
                  label="Second agent"
                  value={d.secondAgentId ?? ''}
                  options={['', ...re.agents.filter((a) => (a.active || a.id === d.secondAgentId) && a.id !== d.agentId).map((a) => a.id)]}
                  display={(v) => (v ? (re.agents.find((a) => a.id === v)?.name ?? v) : 'None')}
                  onChange={(v) => set({ secondAgentId: v || null })}
                />
              </FormField>
              {d.secondAgentId ? (
                <FormField label="Their % of the agents’ commission">
                  <TextField value={text.secondShare} onChangeText={(t) => setT('secondShare', t)} keyboardType="decimal-pad" accessibilityLabel="Second agent share" />
                </FormField>
              ) : null}
            </>
          ) : null}
        </Card>
      ) : null}

      <Card title="Vendor" icon={OwnerIcons.people}>
        <FormField label="Name">
          <TextField value={d.vendorName} onChangeText={(t) => set({ vendorName: t })} accessibilityLabel="Vendor name" />
        </FormField>
        <View style={styles.pair}>
          <FormField label="Phone" style={styles.flex1}>
            <TextField value={d.vendorPhone} onChangeText={(t) => set({ vendorPhone: t })} keyboardType="phone-pad" accessibilityLabel="Vendor phone" />
          </FormField>
          <FormField label="Email" style={styles.flex1}>
            <TextField value={d.vendorEmail} onChangeText={(t) => set({ vendorEmail: t })} keyboardType="email-address" autoCapitalize="none" accessibilityLabel="Vendor email" />
          </FormField>
        </View>
      </Card>

      <Card title="Campaign" icon={OwnerIcons.calendar}>
        <View style={styles.pair}>
          <FormField label="Enquiries" style={styles.flex1}>
            <TextField value={text.enquiries} onChangeText={(t) => setT('enquiries', t.replace(/\D/g, ''))} keyboardType="number-pad" accessibilityLabel="Enquiries" />
          </FormField>
          <FormField label="Offers" style={styles.flex1}>
            <TextField value={text.offers} onChangeText={(t) => setT('offers', t.replace(/\D/g, ''))} keyboardType="number-pad" accessibilityLabel="Offers" />
          </FormField>
        </View>
        <FormField label="Finance date">
          <OptionalDate label="Finance date" value={d.financeDate} onChange={(financeDate) => set({ financeDate })} />
        </FormField>
        {!lease && d.stage !== 'settled' ? (
          <FormField label="Settlement date">
            <OptionalDate label="Settlement date" value={d.settlementDate} onChange={(settlementDate) => set({ settlementDate })} />
          </FormField>
        ) : null}
        <FormField label="Note (shows on the card)">
          <TextField value={d.note} onChangeText={(t) => set({ note: t })} placeholder="e.g. Vendor wants a quick sale" accessibilityLabel="Note" />
        </FormField>
        {/* Solo agents run their own open homes; in an agency each agent books them in their app. */}
        {existing && !agentSide && !agency ? (
          <Pressable
            onPress={() => router.push({ pathname: '/realestate/event/[id]', params: { id: 'new', listing: existing.id } } as never)}
            accessibilityRole="button"
            style={styles.linkRow}>
            <Text style={styles.link}>+ Book an open home, appraisal or inspection</Text>
          </Pressable>
        ) : null}
      </Card>

      {!lease ? (
      <Card title="Sale and fee" icon={OwnerIcons.money}>
        {!agentSide ? (
          <View style={styles.segment} accessibilityRole="radiogroup" accessibilityLabel="Agency fee type">
            {(['percent', 'flat'] as const).map((k) => (
              <Pressable key={k} onPress={() => set({ feeType: k })} accessibilityRole="radio" accessibilityState={{ selected: d.feeType === k }} style={[styles.segmentItem, d.feeType === k && styles.segmentOn]}>
                <Text style={[styles.segmentText, d.feeType === k && styles.segmentTextOn]}>{k === 'percent' ? 'Fee as a %' : 'Flat fee ($)'}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <View style={styles.pair}>
          <FormField label="Sale price ($)" style={styles.flex2}>
            <TextField value={text.salePrice} onChangeText={(t) => setT('salePrice', t)} keyboardType="decimal-pad" placeholder="e.g. 1120000" accessibilityLabel="Sale price" editable={!commissionLocked} />
          </FormField>
          {d.feeType === 'flat' ? (
            <FormField label="Agency fee ($)" style={styles.flex1}>
              <TextField value={text.feeFlat} onChangeText={(t) => setT('feeFlat', t)} keyboardType="decimal-pad" accessibilityLabel="Flat agency fee" editable={!commissionLocked && !agentSide} />
            </FormField>
          ) : (
            <FormField label="Agency fee %" style={styles.flex1}>
              <TextField
                value={text.feePercent}
                onChangeText={(t) => setT('feePercent', t)}
                keyboardType="decimal-pad"
                accessibilityLabel="Agency fee percent"
                editable={!commissionLocked && !agentSide}
              />
            </FormField>
          )}
        </View>
        {agentSide ? <Text style={s.small}>The agency fee % is set by your agency.</Text> : null}
        {fee !== null ? (
          <View style={styles.fee}>
            <View style={s.row}>
              <Text style={[s.body, s.flex]}>Agency fee{d.feeType === 'flat' ? ' (flat)' : ` (${pct}%)`}</Text>
              <Text style={styles.feeValue}>{formatMoney(fee)}</Text>
            </View>
            {gstRegistered ? <Text style={s.small}>Includes GST of {formatMoney(gstInFee(fee, true))}</Text> : null}
            {split && agent ? (
              <>
                <View style={s.row}>
                  <Text style={[s.body, s.flex]}>{agentSide ? 'Your share' : `${agent.name.split(' ')[0]}’s`} ({agent.splitPercent}%{second ? `, less ${second.name.split(' ')[0]}’s ${secondShare}%` : ''})</Text>
                  <Text style={s.title}>{formatMoney(Math.round((split.agent - secondPart) * 100) / 100)}</Text>
                </View>
                {second ? (
                  <View style={s.row}>
                    <Text style={[s.body, s.flex]}>{second.name.split(' ')[0]}’s share (selling agent)</Text>
                    <Text style={s.title}>{formatMoney(secondPart)}</Text>
                  </View>
                ) : null}
                <View style={s.row}>
                  <Text style={[s.body, s.flex]}>Agency keeps</Text>
                  <Text style={s.title}>{formatMoney(split.agency)}</Text>
                </View>
              </>
            ) : null}
          </View>
        ) : (
          <Text style={s.muted}>The fee is worked out when you add the sale price ({agentSide ? 'the agency’s' : 'your default'} is {re.settings.defaultFeePercent}%, GST included).</Text>
        )}
        {commissionLocked ? <Text style={s.warn}>The commission for this sale is already being paid, so the price and fee can’t change.</Text> : null}
        {agency ? <Text style={s.small}>Commission is payable on settlement. Until then it shows as “Owed – pending settlement”.{split && agent && agent.tiers.length ? ' A higher tier split may apply once the agent passes their yearly target.' : ''}</Text> : null}
      </Card>
      ) : null}

      {error ? <Text style={s.danger}>{error}</Text> : null}
      <Button
        label={busy ? 'Saving…' : existing ? (agentSide && approval === 'changes_needed' ? 'Save and resubmit' : 'Save') : agentSide ? 'Add listing for approval' : 'Add listing'}
        onPress={save}
        disabled={busy}
      />
      {existing && existing.history.length > 0 ? (
        <Card title="History" icon={OwnerIcons.clock}>
          {[...existing.history].reverse().map((h, i) => (
            <Text key={i} style={s.small}>
              {h.at ? `${new Date(h.at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}: ` : ''}
              {h.text}
            </Text>
          ))}
        </Card>
      ) : null}
      {existing && !agentSide ? <Button label="Delete listing" variant="secondary" onPress={() => setConfirmDelete(true)} /> : null}
      {existing && agentSide ? <Text style={s.small}>To take it off the market, set the status to Withdrawn.</Text> : null}
      <ConfirmDialog
        visible={confirmDelete}
        message={`Delete ${existing?.address ?? 'this listing'}? Its appointments are deleted too.`}
        confirmLabel="Delete"
        onConfirm={remove}
        onCancel={() => setConfirmDelete(false)}
      />
    </OwnerScreen>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', gap: Spacing.two },
  warnCard: { borderColor: C.warning, backgroundColor: C.warningSoft },
  infoCard: { borderColor: C.accent, backgroundColor: C.accentSoft },
  flex1: { flex: 1 },
  flex2: { flex: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  segment: { flexDirection: 'row', borderRadius: Radius.medium, borderWidth: 1, borderColor: C.border, overflow: 'hidden' },
  segmentItem: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface },
  segmentOn: { backgroundColor: C.text },
  segmentText: { color: C.text, fontSize: 14, fontWeight: '600' },
  segmentTextOn: { color: C.surface },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  photoBox: { width: 88, height: 88 },
  photo: { width: 88, height: 88, borderRadius: Radius.medium, backgroundColor: C.accentSoft },
  photoRemove: { position: 'absolute', top: 4, right: 4, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  photoRemoveText: { color: '#fff', fontSize: 16, fontWeight: '700', lineHeight: 18 },
  chip: { minHeight: 38, paddingHorizontal: Spacing.three - 4, borderRadius: Radius.pill, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, justifyContent: 'center' },
  chipOn: { backgroundColor: C.accent, borderColor: C.accent },
  chipText: { color: C.text, fontSize: 13, fontWeight: '600' },
  chipTextOn: { color: C.onAccent },
  fee: { gap: 6, padding: Spacing.three - 4, borderRadius: Radius.medium, backgroundColor: C.accentSoft },
  feeValue: { color: C.text, fontSize: 18, fontWeight: '800' },
  linkRow: { minHeight: 40, justifyContent: 'center' },
  link: { color: C.accent, fontSize: 14, fontWeight: '600' },
});
