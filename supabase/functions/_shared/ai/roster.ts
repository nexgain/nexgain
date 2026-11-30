// "Roster staff" on a job card in the AI Assistant: everyone who could go on
// the job, with who's busy at that time and who's already on it. The app shows
// this as a pick-list and saves it once the owner confirms (src/data/ai-roster.ts).
// Pure functions (no database, no AI), shared with the tests.
import { formatDate } from './dates.ts';
import type { BusinessSnapshot } from './types.ts';

/** One team member the owner can roster on a job. */
export type RosterOption = {
  employeeId: string;
  name: string;
  role: string;
  /** Already rostered on another shift at the same time, e.g. "Busy 08:00–12:00 (Office clean)". */
  busy: string | null;
  /** Already on this job (can't be picked again). */
  alreadyOn: boolean;
};

export type RosterProposal = {
  jobId: string;
  /** e.g. "House Wash (Q-4521)" */
  jobLabel: string;
  /** e.g. "11 Nov 2026, 8:00 am–11:00 am" */
  when: string;
  options: RosterOption[];
  /** Ticked to start with. */
  preselected: string[];
};

type JobInfo = BusinessSnapshot['jobs'][number];

/** Business-time "HH:MM" and day of a timestamp (Brisbane). */
const hhmm = (iso: string) => new Date(new Date(iso).getTime() + 10 * 3600_000).toISOString().slice(11, 16);
const dayOf = (iso: string) => new Date(new Date(iso).getTime() + 10 * 3600_000).toISOString().slice(0, 10);
const minutesOf = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + (m || 0);
};
const ampm = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};

export function jobLabelOf(job: JobInfo) {
  return `${job.title}${job.quoteNumber ? ` (${job.quoteNumber})` : ''}`;
}

export function jobWhenOf(job: JobInfo) {
  return `${formatDate(dayOf(job.startsAt))}, ${ampm(hhmm(job.startsAt))}–${ampm(hhmm(job.endsAt))}`;
}

/** Everyone who could go on the job, with who's busy at that time and who's already on it. */
export function rosterProposal(s: BusinessSnapshot, job: JobInfo, preselected: string[] = []): RosterProposal {
  const day = dayOf(job.startsAt);
  const start = minutesOf(hhmm(job.startsAt));
  const end = minutesOf(hhmm(job.endsAt)) || 24 * 60;
  const onJob = new Set([...job.assignedEmployeeIds, ...s.shifts.filter((sh) => sh.jobId === job.id).flatMap((sh) => sh.employeeIds)]);
  const options = s.employees
    .filter((e) => e.status !== 'inactive')
    .map((e) => {
      const clash = s.shifts.find(
        (sh) =>
          sh.jobId !== job.id &&
          sh.date === day &&
          sh.employeeIds.includes(e.id) &&
          minutesOf(sh.start) < end &&
          minutesOf(sh.end) > start,
      );
      return {
        employeeId: e.id,
        name: e.name,
        role: e.role,
        busy: clash ? `Busy ${clash.start}–${clash.end} (${clash.jobType})` : null,
        alreadyOn: onJob.has(e.id),
      };
    })
    // Free people first, then busy ones, then those already on the job.
    .sort((a, b) => Number(a.alreadyOn) - Number(b.alreadyOn) || Number(!!a.busy) - Number(!!b.busy) || a.name.localeCompare(b.name));
  return {
    jobId: job.id,
    jobLabel: jobLabelOf(job),
    when: jobWhenOf(job),
    options,
    preselected: preselected.filter((id) => options.some((o) => o.employeeId === id && !o.alreadyOn)),
  };
}

/** What the chat says when "Roster staff" is tapped on a job: a pick-list, or why there isn't one. */
export function rosterReply(s: BusinessSnapshot, jobId: string, now = new Date()): { text: string; roster?: RosterProposal } {
  const job = s.jobs.find((j) => j.id === jobId);
  if (!job) return { text: "I couldn't find that job any more. It may have been deleted." };
  const label = jobLabelOf(job);
  if (job.status === 'cancelled') return { text: `${label} has been cancelled, so I can't roster anyone on it.` };
  if (job.status === 'completed' || new Date(job.endsAt).getTime() <= now.getTime()) {
    return { text: `${label} has already finished, so there's no one to roster.` };
  }
  if (!s.employees.some((e) => e.status !== 'inactive')) {
    return { text: "You don't have any team members yet. Add them on the Employees page, then I can roster them." };
  }
  const proposal = rosterProposal(s, job);
  if (!proposal.options.some((o) => !o.alreadyOn)) return { text: `Everyone in your team is already rostered on ${label}.` };
  return {
    text: `Who do you want to roster on ${label}, ${proposal.when}? Tick the people below, or choose All employees.`,
    roster: proposal,
  };
}
