import { isPortalDutyPreference } from './source-refresh.js';

export function hasPortalDutyPreferences(state, month) {
  return (state.requests ?? []).some(row => isPortalDutyPreference(row) && (row.sourceMonth ?? row.start?.slice(0, 7)) === month)
    || (state.portalDutyPreferences?.notes ?? []).some(row => row.month === month);
}

export const managedMonthMessage = 'Bu ayda portaldan aktarılmış onaylı nöbet istekleri var. Ayı silmeden önce Nöbet İstekleri bölümünden bu istekleri yeniden değerlendirin. Yalnız nöbetleri kaldırmak için Yapılanları sil seçeneğini kullanabilirsiniz.';

/** Remove a planning month and its duties while retaining the reusable source records. */
export function removeMonth(state, month) {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month.startsWith('0000-')) {
    throw new RangeError('Geçerli bir planlama ayı seçilmelidir.');
  }
  if (!state || !state.months || typeof state.months !== 'object' || Array.isArray(state.months) || !Array.isArray(state.assignments)) {
    throw new TypeError('Planlama ayları veya nöbet kayıtları hatalı.');
  }
  if (!Object.hasOwn(state.months, month)) throw new RangeError('Silinecek planlama ayı bulunamadı.');
  if (hasPortalDutyPreferences(state, month)) throw new Error(managedMonthMessage);

  const assignments = state.assignments.filter(row => typeof row?.date !== 'string' || !row.date.startsWith(`${month}-`));
  const removedAssignments = state.assignments.length - assignments.length;
  delete state.months[month];
  state.assignments = assignments;
  return { removedAssignments };
}
