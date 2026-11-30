type LogLevel = "info" | "warn" | "error";
type LogField = string | number | boolean | null | undefined;

export function logEvent(
  level: LogLevel,
  event: string,
  fields: Record<string, LogField> = {},
): void {
  const line = JSON.stringify({ level, event, ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}
