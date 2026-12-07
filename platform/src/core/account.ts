/**
 * Deleting an account is confirmed by typing its name (the username, or the
 * display name for an account that only signs in with Google). A guest has
 * no name, so a guest types a fixed word. The website and the server use
 * the same rule.
 */
import type { User } from './types';

export const GUEST_CONFIRM_WORD = 'delete';

export function deleteConfirmWord(user: Pick<User, 'kind' | 'username' | 'displayName'>): string {
  return user.kind === 'member' ? (user.username ?? user.displayName) : GUEST_CONFIRM_WORD;
}

/** Case and surrounding spaces do not matter; everything else does. */
export function confirmMatches(typed: string, word: string): boolean {
  return typed.trim().toLowerCase() === word.trim().toLowerCase();
}

/**
 * Accounts made with a username have a password; accounts made with Google
 * have neither (they cannot add one later). So the website asks for a
 * password exactly when the account has a username. The server checks the
 * password itself either way.
 */
export function needsPassword(user: Pick<User, 'kind' | 'username'>): boolean {
  return user.kind === 'member' && !!user.username;
}
