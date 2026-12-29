/**
 * Generate a prefixed unique ID
 * @param prefix - Entity type prefix (e.g., 'rpt' for reports, 'proj' for projects)
 * @returns Prefixed UUID like 'rpt_abc123...'
 */
export function generateId(prefix: string): string {
  const uuid = crypto.randomUUID().replace(/-/g, '');
  return `${prefix}_${uuid}`;
}

export function generateApiKey(): string {
  return generateId('proj');
}

export function generateSessionId(): string {
  return generateId('sess');
}

export function generateFileId(): string {
  return generateId('file');
}

export function generateUserId(): string {
  return generateId('usr');
}

export function generateReportId(): string {
  return generateId('rpt');
}

export function generateWebhookId(): string {
  return generateId('whk');
}

export function generateApiTokenId(): string {
  return generateId('tok');
}

/**
 * Generate an API token value
 * @returns API token like 'bpat_xxxxxxxxxxxxx' (BugPin API Token)
 */
export function generateApiToken(): string {
  return generateId('bpat');
}

export function generatePasswordResetTokenId(): string {
  return generateId('pwr');
}
