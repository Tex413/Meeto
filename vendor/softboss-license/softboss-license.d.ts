// Types for softboss-license.mjs (softBoss license format 1).
export interface LicensePayload {
  version: 1; kid: string; license_id: string; product: string; edition: string;
  addons: string[]; holder: string | null; seats: number; issued: string;
  updates_until: string | null; expires: string | null; features: Record<string, string>;
}
export type Reason = 'valid' | 'typo' | 'malformed' | 'unsupported_version' | 'unknown_key'
  | 'bad_signature' | 'wrong_product' | 'revoked' | 'expired' | 'updates_ended';
export interface LicenseResult {
  valid: boolean; reason: Reason; message: string; payload: LicensePayload | null;
  revocations: null | 'ok' | 'bad_revocations';
}
export interface RevocationList { kid: string; sequence: number; issued: string | null; ids: Set<string>; }
export interface VerifyOptions {
  product: string;
  /** kid -> 32-byte public key as 64 hex digits */
  keys: Record<string, string | Uint8Array>;
  today?: string | Date; buildDate?: string | Date; revocations?: string | RevocationList;
}
export const FORMAT: 1;
export const REVOCATION_PREFIX: 'SBREV';
export const REASONS: Record<Reason, string>;
export function verify(text: string, options: VerifyOptions): Promise<LicenseResult>;
export function decode(text: string): LicensePayload;
export function openLicense(text: string, keys: VerifyOptions['keys']): Promise<LicensePayload>;
export function parseRevocations(text: string, keys: VerifyOptions['keys']): Promise<RevocationList>;
export function parsePayload(bytes: Uint8Array): LicensePayload;
export function keyText(text: string): string;
export function unarmor(text: string): [string, Uint8Array];
export function holderHash(licenseId: string, holder: string): Promise<string>;
export function holderMatches(payload: LicensePayload, email: string): Promise<boolean>;
export function unlockedAddons(results: LicenseResult[]): Set<string>;
