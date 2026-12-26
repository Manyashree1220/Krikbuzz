import { Role } from '@prisma/client';

export type PublicRole = 'fan' | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface JwtPayload {
  sub: string;
  email: string;
  role: Role;
  iat?: number;
  exp?: number;
}

export function toPublicRole(role: Role): PublicRole {
  return role === Role.ADMIN ? 'admin' : 'fan';
}

export function isValidNonNegativeIntString(value: string): boolean {
  return /^(0|[1-9]\d*)$/.test(value);
}

export function parseNonNegativeInt(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value === 'string' && isValidNonNegativeIntString(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}
