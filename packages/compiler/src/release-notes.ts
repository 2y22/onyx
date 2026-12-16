export interface Migration {
  change: string;
  migration: string;
}

export function isMigration(value: unknown): value is Migration {
  return (
    !!value &&
    typeof value === "object" &&
    "change" in value &&
    typeof value.change === "string" &&
    !!value.change.trim() &&
    "migration" in value &&
    typeof value.migration === "string" &&
    !!value.migration.trim()
  );
}
