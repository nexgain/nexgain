// NexGain E-commerce: Tasks & SOPs (More › Tasks & SOPs).
//   Tasks: to-dos for you or a team member, due dates, priority, repeating
//     (daily / weekly / monthly), linked to a how-to (SOP). Staff see theirs.
//   SOPs: step-by-step guides (packing, returns, receiving...) with starters.
//   Compliance: ACCC, TGA, labelling, Spam Act... check-ups with reminders.
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { FormField, SwitchRow, TextField } from '@/components/owner/form';
import { Badge, Button, Card, goBack, Icon, OwnerIcons, OwnerScreen, PageHeader } from '@/components/owner/ui';
import { Colors as C } from '@/constants/theme';
import { useEmployees } from '@/data/employees';

import { Chips, PickField } from '../components/ec-form';
import { ecStyles as s, Pills } from '../components/ec-ui';
import { blankTask, COMPLIANCE_ITEMS, loadCompliance, saveCompliance, SOP_TEMPLATES, sops, tasks, type ComplianceCheck, type Sop, type Task } from '../data/planning';
import { dayKey } from '../data/reports';

type Tab = 'tasks' | 'sops' | 'compliance';
const TABS: { id: Tab; label: string }[] = [
  { id: 'tasks', label: 'Tasks' },
  { id: 'sops', label: 'SOPs' },
  { id: 'compliance', label: 'Compliance' },
];
const addMonths = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00`);
  x.setMonth(x.getMonth() + n);
  return dayKey(x);
};

export function EcommerceTasksScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.id === params.tab) ? (params.tab as Tab) : 'tasks');
  return (
    <OwnerScreen>
      <PageHeader title="Tasks & SOPs" subtitle="To-dos, how-tos and compliance check-ups." onBack={() => goBack('/ecommerce/menu' as never)} />
      <Pills options={TABS} value={tab} onChange={setTab} />
      {tab === 'tasks' ? <TasksTab /> : null}
      {tab === 'sops' ? <SopsTab /> : null}
      {tab === 'compliance' ? <ComplianceTab /> : null}
    </OwnerScreen>
  );
}

function TasksTab() {
  const employees = useEmployees();
  const [list, setList] = useState<Task[] | null>(null);
  const [sopList, setSops] = useState<Sop[]>([]);
  const [edit, setEdit] = useState<Task | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(() => {
    tasks.load().then(setList);
    sops.load().then(setSops);
  }, []);
  useFocusEffect(reload);
  const today = dayKey(new Date());
  const who = (id: string | null) => (id ? employees.find((e) => e.id === id)?.firstName ?? 'Staff' : 'Me');
  const shown = (list ?? []).filter((t) => showDone || t.status !== 'done').sort((a, b) => (a.status === 'done' ? 1 : 0) - (b.status === 'done' ? 1 : 0) || (a.dueOn ?? '9').localeCompare(b.dueOn ?? '9'));
  const toggle = async (t: Task) => {
    const r = await tasks.save({ ...t, status: t.status === 'done' ? 'todo' : 'done' });
    if ('error' in r) setMsg(r.error);
    reload();
  };
  return (
    <>
      {edit ? (
        <Card title={edit.id ? 'Task' : 'New task'}>
          <FormField label="What needs doing">
            <TextField value={edit.title} onChangeText={(title) => setEdit({ ...edit, title })} accessibilityLabel="Task" />
          </FormField>
          <FormField label="Due (YYYY-MM-DD)">
            <TextField value={edit.dueOn ?? ''} onChangeText={(t) => setEdit({ ...edit, dueOn: t || null })} placeholder={today} accessibilityLabel="Due date" />
          </FormField>
          <PickField label="Who" value={edit.assigneeId} options={employees.map((e) => ({ id: e.id, label: `${e.firstName} ${e.lastName}` }))} onChange={(assigneeId) => setEdit({ ...edit, assigneeId })} allowNone="Me" />
          <Chips
            options={[
              { id: 'low', label: 'Low' },
              { id: 'normal', label: 'Normal' },
              { id: 'high', label: 'Urgent' },
            ]}
            value={edit.priority}
            onChange={(priority) => setEdit({ ...edit, priority: priority as Task['priority'] })}
          />
          <Chips
            options={[
              { id: 'none', label: 'Once' },
              { id: 'daily', label: 'Every day' },
              { id: 'weekly', label: 'Every week' },
              { id: 'monthly', label: 'Every month' },
            ]}
            value={edit.repeat}
            onChange={(repeat) => setEdit({ ...edit, repeat: repeat as Task['repeat'] })}
          />
          <PickField label="How-to (SOP)" value={edit.sopId} options={sopList.map((x) => ({ id: x.id!, label: x.title }))} onChange={(sopId) => setEdit({ ...edit, sopId })} allowNone="None" />
          <FormField label="Notes">
            <TextField value={edit.notes} onChangeText={(notes) => setEdit({ ...edit, notes })} multiline accessibilityLabel="Notes" />
          </FormField>
          <Button
            label="Save"
            onPress={async () => {
              if (!edit.title.trim()) return setMsg('Say what needs doing.');
              if (edit.dueOn && !/^\d{4}-\d{2}-\d{2}$/.test(edit.dueOn)) return setMsg('Enter the date as YYYY-MM-DD.');
              const r = await tasks.save(edit);
              if ('error' in r) return setMsg(r.error);
              setEdit(null);
              setMsg(null);
              reload();
            }}
          />
          {edit.id ? (
            <Button
              label="Delete"
              variant="secondary"
              onPress={async () => {
                await tasks.remove(edit.id!);
                setEdit(null);
                reload();
              }}
            />
          ) : null}
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </Card>
      ) : (
        <Button label="New task" onPress={() => setEdit({ ...blankTask(), dueOn: today })} />
      )}
      {msg ? <Text style={s.danger}>{msg}</Text> : null}
      {list === null ? <ActivityIndicator color={C.accent} /> : null}
      {list && shown.length === 0 ? <Text style={s.muted}>No tasks. Add one for you or your team.</Text> : null}
      {shown.length ? (
        <View style={s.listCard}>
          {shown.map((t, i) => (
            <View key={t.id} style={[s.row, { paddingVertical: 10 }, i > 0 && s.divider]}>
              <Pressable onPress={() => toggle(t)} accessibilityRole="checkbox" accessibilityState={{ checked: t.status === 'done' }} accessibilityLabel={t.title} hitSlop={8}>
                <Icon name={t.status === 'done' ? OwnerIcons.check : { ios: 'circle', android: 'radio_button_unchecked', web: 'radio_button_unchecked' }} color={t.status === 'done' ? C.success : C.textSecondary} size={22} />
              </Pressable>
              <Pressable onPress={() => setEdit(t)} accessibilityRole="button" style={s.flex}>
                <Text style={[s.title, t.status === 'done' && { color: C.textSecondary, textDecorationLine: 'line-through' }]}>{t.title}</Text>
                <Text style={[s.small, t.status !== 'done' && t.dueOn && t.dueOn < today && s.danger]}>
                  {who(t.assigneeId)}
                  {t.dueOn ? ` · due ${t.dueOn}` : ''}
                  {t.repeat !== 'none' ? ` · repeats ${t.repeat}` : ''}
                </Text>
              </Pressable>
              {t.priority === 'high' ? <Badge label="Urgent" tone="danger" /> : null}
            </View>
          ))}
        </View>
      ) : null}
      <SwitchRow label="Show done tasks" value={showDone} onChange={setShowDone} />
    </>
  );
}

function SopsTab() {
  const [list, setList] = useState<Sop[] | null>(null);
  const [edit, setEdit] = useState<Sop | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(() => {
    sops.load().then(setList);
  }, []);
  useFocusEffect(reload);
  const missing = SOP_TEMPLATES.filter((t) => !(list ?? []).some((x) => x.title === t.title));
  return (
    <>
      {edit ? (
        <Card title={edit.id ? edit.title : 'New SOP'}>
          <FormField label="Title">
            <TextField value={edit.title} onChangeText={(title) => setEdit({ ...edit, title })} accessibilityLabel="Title" />
          </FormField>
          <FormField label="Category (e.g. Packing)">
            <TextField value={edit.category} onChangeText={(category) => setEdit({ ...edit, category })} accessibilityLabel="Category" />
          </FormField>
          <FormField label="Steps (one per line)">
            <TextField value={edit.steps.join('\n')} onChangeText={(t) => setEdit({ ...edit, steps: t.split('\n') })} multiline accessibilityLabel="Steps" />
          </FormField>
          <SwitchRow label="Staff can see it" value={edit.staffCanSee} onChange={(staffCanSee) => setEdit({ ...edit, staffCanSee })} />
          <Button
            label="Save"
            onPress={async () => {
              if (!edit.title.trim()) return setMsg('Give it a title.');
              const r = await sops.save({ ...edit, steps: edit.steps.map((x) => x.trim()).filter(Boolean) });
              if ('error' in r) return setMsg(r.error);
              setEdit(null);
              setMsg(null);
              reload();
            }}
          />
          {edit.id ? (
            <Button
              label="Delete"
              variant="secondary"
              onPress={async () => {
                await sops.remove(edit.id!);
                setEdit(null);
                reload();
              }}
            />
          ) : null}
          <Button label="Cancel" variant="secondary" onPress={() => setEdit(null)} />
        </Card>
      ) : (
        <Button label="New SOP" onPress={() => setEdit({ id: null, title: '', category: '', steps: [], staffCanSee: true })} />
      )}
      {msg ? <Text style={s.danger}>{msg}</Text> : null}
      {list === null ? <ActivityIndicator color={C.accent} /> : null}
      {(list ?? []).map((x) => (
        <Pressable key={x.id} onPress={() => setEdit(x)} accessibilityRole="button">
          <Card>
            <View style={s.row}>
              <Text style={[s.title, s.flex]}>{x.title}</Text>
              {x.category ? <Badge label={x.category} tone="neutral" /> : null}
            </View>
            {x.steps.map((step, i) => (
              <Text key={`${i}${step}`} style={s.body}>
                {i + 1}. {step}
              </Text>
            ))}
            {!x.staffCanSee ? <Text style={s.small}>Only you can see this.</Text> : null}
          </Card>
        </Pressable>
      ))}
      {missing.length && list ? (
        <Card title="Starter SOPs">
          <Text style={s.muted}>Add a ready-made guide and change it to suit you.</Text>
          {missing.map((t) => (
            <Button
              key={t.title}
              label={`Add “${t.title}”`}
              variant="secondary"
              onPress={async () => {
                const r = await sops.save({ id: null, ...t });
                if ('error' in r) setMsg(r.error);
                reload();
              }}
            />
          ))}
        </Card>
      ) : null}
    </>
  );
}

function ComplianceTab() {
  const [list, setList] = useState<ComplianceCheck[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(() => {
    loadCompliance().then(setList);
  }, []);
  useFocusEffect(reload);
  const today = dayKey(new Date());
  const save = async (c: ComplianceCheck) => {
    const e = await saveCompliance(c);
    setMsg(e);
    reload();
  };
  return (
    <>
      <Text style={s.muted}>Check each one, tap “Checked”, and NexGain reminds you when it’s due again. A guide only, not legal advice.</Text>
      {msg ? <Text style={s.danger}>{msg}</Text> : null}
      {list === null ? <ActivityIndicator color={C.accent} /> : null}
      {list
        ? COMPLIANCE_ITEMS.map((item) => {
            const c = list.find((x) => x.key === item.key) ?? { key: item.key, checkedOn: null, nextDue: null, notRelevant: false, notes: '' };
            const due = !c.notRelevant && (!c.nextDue || c.nextDue <= today);
            return (
              <Card key={item.key}>
                <View style={s.row}>
                  <Text style={[s.title, s.flex]}>{item.title}</Text>
                  <Badge label={c.notRelevant ? 'Not relevant' : due ? (c.checkedOn ? 'Due again' : 'To check') : `Next ${c.nextDue}`} tone={c.notRelevant ? 'neutral' : due ? 'warning' : 'success'} />
                </View>
                <Text style={s.body}>{item.detail}</Text>
                {c.checkedOn ? <Text style={s.small}>Last checked {c.checkedOn}</Text> : null}
                <View style={s.row}>
                  <View style={s.flex}>
                    <Button label="Checked" variant="secondary" onPress={() => save({ ...c, checkedOn: today, nextDue: addMonths(today, item.months), notRelevant: false })} />
                  </View>
                  <View style={s.flex}>
                    <Button label={c.notRelevant ? 'Relevant' : 'Not relevant'} variant="secondary" onPress={() => save({ ...c, notRelevant: !c.notRelevant })} />
                  </View>
                </View>
              </Card>
            );
          })
        : null}
    </>
  );
}
