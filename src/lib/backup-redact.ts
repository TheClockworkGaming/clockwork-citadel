type SettingRecord = {
  key?: unknown;
  value?: unknown;
};

function parseValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

export function redactStaffBudgetValue(value: unknown): unknown {
  const parsed = parseValue(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return parsed;
  const next = { ...(parsed as Record<string, unknown>) };
  delete next.pinHash;
  delete next.ownerSub;
  return next;
}

export function redactBackupPayload(payload: unknown): unknown {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
  const record = payload as Record<string, unknown>;
  const settings = record.settings;
  if (!Array.isArray(settings)) return payload;
  return {
    ...record,
    settings: settings.map((row) => {
      if (!row || typeof row !== "object") return row;
      const setting = row as SettingRecord;
      if (setting.key !== "staff_budget") return row;
      return { ...setting, value: redactStaffBudgetValue(setting.value) };
    }),
  };
}

export function staffBudgetSecrets(value: unknown): { pinHash?: string; ownerSub?: string } {
  const parsed = parseValue(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const record = parsed as Record<string, unknown>;
  return {
    pinHash: typeof record.pinHash === "string" ? record.pinHash : undefined,
    ownerSub: typeof record.ownerSub === "string" ? record.ownerSub : undefined,
  };
}
