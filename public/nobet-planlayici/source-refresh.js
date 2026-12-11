import { personGroupId, personDutyActive } from './person-history.js';

export const sourceValueSignature = value => JSON.stringify(value, (_key, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);

const validMonth = value => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/u.test(value);
const copy = value => structuredClone(value);
export const isPortalDutyPreference = row => row?.source === 'portal-duty-preference'
  || String(row?.id ?? '').startsWith('portal-pref:') || Object.hasOwn(row ?? {}, 'sourceRequestId');

function mergeDutyPreferences(local, server, result) {
  if (server?.portalDutyPreferences?.version !== 1) return;
  const managed = (server.requests ?? []).filter(isPortalDutyPreference);
  result.requests = [...(result.requests ?? []).filter(row => !isPortalDutyPreference(row)), ...copy(managed)];
  result.portalDutyPreferences = copy(server.portalDutyPreferences);
  // Undo and queued saves must use the latest approved preferences without losing manual edits.
  const monthEntries = (state, month) => ({
    entries: (state.requests ?? []).filter(row => isPortalDutyPreference(row) && row.start?.slice(0, 7) === month)
      .sort((a, b) => String(a.id).localeCompare(String(b.id))),
    notes: (state.portalDutyPreferences?.notes ?? []).filter(row => row.month === month)
      .sort((a, b) => String(a.requestId).localeCompare(String(b.requestId))),
  });
  for (const [month, info] of Object.entries(result.months ?? {})) {
    if (info.completedAt && sourceValueSignature(monthEntries(local, month)) !== sourceValueSignature(monthEntries(result, month))) info.completedAt = null;
  }
  for (const month of new Set([...managed.map(row => row.start?.slice(0, 7)), ...(server.portalDutyPreferences.notes ?? []).map(row => row.month)])) {
    if (validMonth(month) && !result.months[month] && server.months?.[month]) result.months[month] = copy(server.months[month]);
  }
}


export function istanbulMonth(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit',
  }).formatToParts(now);
  return `${parts.find(part => part.type === 'year').value}-${parts.find(part => part.type === 'month').value}`;
}

export function plannerSourceCutoff(server) {
  const source = server?.portalSource;
  const from = validMonth(source?.fromMonth) ? source.fromMonth : '2026-11';
  return `${from}-01`;
}

/**
 * A save reply may arrive after another local edit. Adopt only fields owned by Asistan;
 * assignments, targets, membership, lifetimes and the pending local edit remain local.
 */
export function mergePlannerSourceFields(local, server) {
  const result = copy(local);
  mergeDutyPreferences(local, server, result);
  if (server?.portalSource?.version !== 1) return result;
  const people = new Map((server.people ?? []).map(person => [person.id, person]));
  result.people = result.people.map(person => {
    const canonical = people.get(person.id);
    if (!canonical) return person;
    person.name = canonical.name;
    for (const key of ['portalIdentityId', 'rosterHistory']) {
      if (Object.hasOwn(canonical, key)) person[key] = copy(canonical[key]);
      else delete person[key];
    }
    if (Object.hasOwn(canonical, 'groupHistory')) person.groupHistory = copy(canonical.groupHistory);
    else delete person.groupHistory;
    return person;
  });
  const personIds = new Set(result.people.map(person => person.id));
  if (server.portalSource.registryManaged) for (const person of server.people ?? []) if (!personIds.has(person.id)) result.people.push(copy(person));
  const groupIds = new Set(result.groups.map(group => group.id));
  for (const group of server.groups ?? []) {
    if (!groupIds.has(group.id)) { result.groups.push(copy(group));groupIds.add(group.id); }
    else {
      const current = result.groups.find(item => item.id === group.id);
      if (Object.hasOwn(group, 'rankHistory')) current.rankHistory = copy(group.rankHistory);
      else delete current.rankHistory;
    }
  }
  const cutoff = plannerSourceCutoff(server);
  const previousDay = new Date(Date.parse(`${cutoff}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const future = (server.rotations ?? []).filter(row => row.end >= cutoff)
    .map(row => ({ ...copy(row), start: row.start < cutoff ? cutoff : row.start }));
  const usedIds = new Set(future.map(row => row.id));
  const historical = result.rotations.filter(row => row.start < cutoff).map(row => {
    const retained = { ...row, end: row.end >= cutoff ? previousDay : row.end };
    // A range crossing the boundary becomes two records; keep canonical future IDs stable.
    if (usedIds.has(retained.id)) {
      const base = `${retained.id}:before:${cutoff}`;
      retained.id = base;
      for (let suffix = 2; usedIds.has(retained.id); suffix++) retained.id = `${base}:${suffix}`;
    }
    usedIds.add(retained.id);
    return retained;
  });
  result.rotations = [...historical, ...future];
  result.portalSource = copy(server.portalSource);
  return invalidateSourceCompletion(local, result, cutoff.slice(0, 7));
}

/** An idle read must never replace edits made while its request was in flight. */
export function canAdoptPlannerRefresh(start, current, { allowPublishing = false } = {}) {
  return start.revision === current.revision && start.editVersion === current.editVersion
    && !current.dirty && !current.saving && !current.error && !current.conflict
    && !current.dialogOpen && !current.shareOpen && current.visible
    && (allowPublishing || !current.publishing);
}

function monthPlanSource(state, month) {
  const first = `${month}-01`;
  const end = new Date(`${first}T00:00:00Z`);end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const last = end.toISOString().slice(0, 10);
  return {
    rotations: state.rotations.filter(row => row.start <= last && row.end >= first)
      .map(row => ({personId:row.personId,start:row.start < first ? first : row.start,end:row.end > last ? last : row.end,site:row.site,unit:row.unit}))
      .sort((a,b)=>sourceValueSignature(a).localeCompare(sourceValueSignature(b))),
    groups: state.people.filter(person => (person.from ?? '0001-01-01') <= last)
      .map(person => [person.id,personGroupId(person,month),personDutyActive(person,first),personDutyActive(person,last)]).sort((a,b)=>a[0].localeCompare(b[0])),
  };
}
export function invalidateSourceCompletion(before, after, cutoffMonth) {
  const result = structuredClone(after);
  for (const [month, info] of Object.entries(result.months)) {
    if (month >= cutoffMonth && info.completedAt && sourceValueSignature(monthPlanSource(before,month)) !== sourceValueSignature(monthPlanSource(result,month))) info.completedAt = null;
  }
  return result;
}
