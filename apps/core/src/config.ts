import { z } from 'zod';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';

// The source file (apps/core/src) and the build output (dist/core) sit at different depths,
// so the repository root is the nearest ancestor that contains apps/core.
function findProjectRoot(startDir: string): string {
  let dir = startDir;
  while (true) {
    if (fs.existsSync(path.join(dir, 'apps', 'core'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error(`No apps/core directory found above ${startDir}`);
    dir = parent;
  }
}

const projectRoot = findProjectRoot(import.meta.dir);

// Read version from root package.json (single source of truth)
// Uses synchronous read to avoid top-level await, which breaks require() in the EE loader
const packageJsonPath = path.join(projectRoot, 'package.json');
const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'));
const VERSION: string = packageJson.version;

const configSchema = z.object({
  nodeEnv: z.enum(['development', 'production', 'test']).default('production'),
  dataDir: z.string(), // Always provided by loadConfig, never uses default
  secretKey: z.string().min(32, 'SECRET_KEY must be at least 32 characters'),
  adminEmail: z.string().email('ADMIN_EMAIL must be a valid email address'),
  adminPassword: z.string().min(8, 'ADMIN_PASSWORD must be at least 8 characters'),
  port: z.coerce.number().int().min(1).max(65535),
  host: z.string().min(1),
  proxyTokenFile: z.string().optional(),
  appUrl: z
    .string()
    .url('APP_URL must be a valid URL')
    .refine((value) => /^https?:\/\//i.test(value), 'APP_URL must use http or https')
    .optional(),
  trustProxy: z.enum(['auto', 'always', 'never', 'token'], {
    message: 'TRUST_PROXY must be auto, true, false or token',
  }),
});

function parseTrustProxy(value: string | undefined): string {
  if (value === undefined) return 'auto';
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true') return 'always';
  if (normalized === 'false') return 'never';
  return normalized;
}

const DEFAULT_ADMIN_EMAIL = 'admin@example.com';
const DEFAULT_ADMIN_PASSWORD = 'changeme123';

// Empty values (for example `ADMIN_PASSWORD=` in a compose file) count as unset.
function readEnv(name: string): string | undefined {
  const value = process.env[name];
  return value?.trim() ? value : undefined;
}

/**
 * Get or generate the secret key.
 * Reads from .secret file in dataDir, or generates a new one on first run.
 */
function getSecretKey(dataDir: string): string {
  const secretFilePath = path.join(dataDir, '.secret');

  // Try to read existing key
  try {
    if (fs.existsSync(secretFilePath)) {
      const existingKey = fs.readFileSync(secretFilePath, 'utf-8').trim();
      if (existingKey.length >= 32) {
        return existingKey;
      }
    }
  } catch {
    // File doesn't exist or can't be read, will generate new key
  }

  // Generate new secret key
  const newKey = crypto.randomBytes(32).toString('base64');

  // Ensure data directory exists
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  // Save the key with restricted permissions
  fs.writeFileSync(secretFilePath, newKey, { mode: 0o600 });
  console.log(`Generated new secret key and saved to ${secretFilePath}`);

  return newKey;
}

function loadConfig() {
  const nodeEnv = process.env.NODE_ENV || 'production';
  const isDevelopment = nodeEnv === 'development';
  const isTest = nodeEnv === 'test';

  // Default data directory is at project root, not relative to apps/core
  const dataDir = process.env.DATA_DIR || path.join(projectRoot, 'data');

  // Get or generate secret key
  const secretKey =
    isDevelopment || isTest
      ? 'development-secret-key-for-local-testing-only'
      : getSecretKey(dataDir);

  const env = {
    nodeEnv,
    dataDir,
    secretKey,
    adminEmail: readEnv('ADMIN_EMAIL')?.trim() ?? DEFAULT_ADMIN_EMAIL,
    adminPassword: readEnv('ADMIN_PASSWORD') ?? DEFAULT_ADMIN_PASSWORD,
    trustProxy: parseTrustProxy(readEnv('TRUST_PROXY')),
    port: readEnv('PORT') ?? (isDevelopment ? 4300 : 7300),
    host: readEnv('HOST') ?? '0.0.0.0',
    proxyTokenFile: readEnv('PROXY_TOKEN_FILE'),
    appUrl: readEnv('APP_URL')?.trim().replace(/\/+$/, ''),
  };

  const parsed = configSchema.parse(env);

  return {
    ...parsed,
    // Escape hatch for an instance locked out by the "Enforce HTTPS" setting
    disableHttpsEnforcement: readEnv('DISABLE_HTTPS_ENFORCEMENT')?.trim().toLowerCase() === 'true',
    adminEmail: parsed.adminEmail.toLowerCase(),
    // Derived values
    version: VERSION,
    projectRoot,
    dbPath: path.join(parsed.dataDir, 'bugpin.db'),
    uploadsDir: path.join(parsed.dataDir, 'uploads'),
    screenshotsDir: path.join(parsed.dataDir, 'uploads', 'screenshots'),
    attachmentsDir: path.join(parsed.dataDir, 'uploads', 'attachments'),
    brandingDir: path.join(parsed.dataDir, 'uploads', 'branding'),
    defaultBrandingDir: path.join(projectRoot, 'apps/console/public/branding'),
    avatarsDir: path.join(parsed.dataDir, 'uploads', 'avatars'),
    consoleDir: path.join(projectRoot, 'dist/console'),
    portalDir: path.join(projectRoot, 'dist/portal'),
    widgetDir: path.join(projectRoot, 'apps/widget/dist'),
    migrationsDir: path.join(projectRoot, 'apps/core/src/database/migrations'),
    isDev: parsed.nodeEnv === 'development',
    isProd: parsed.nodeEnv === 'production',
    isTest: parsed.nodeEnv === 'test',
  };
}

export const config = loadConfig();
export type Config = typeof config;
