export function auditMonth(state: unknown, month: string): Array<{code: string; message: string; severity?: string; personId?: string; date?: string}>;
export function validateAssignment(
  state: unknown,
  assignment: { id?: string; personId: string; date: string; site: string },
  ignoreId?: string | null,
): { errors: Array<{ code: string; message: string }>; warnings: Array<{ code: string; message: string }> };
