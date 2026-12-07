/**
 * Who may moderate: promote, demote and list admin accounts from the command
 * line (npm run admin), so a fresh install never needs the sample data to get
 * its first admin. The same command makes password reset links, so the only
 * admin can get back in too.
 */
import type { StoredUser, UserStore } from '../ports';
import { normalizeUsername } from './auth';
import { COMMAND_LINE, RecoveryError, RESET_LINK_HOURS, type RecoveryService } from './recovery';

export interface AdminResult {
  ok: boolean;
  lines: string[];
}

export const ADMIN_USAGE = [
  'Usage:',
  '  admin list                   show admin accounts',
  '  admin promote <username>     make an account an admin',
  '  admin demote <username>      make an admin a learner again',
  '  admin reset-link <username>  make a one-time link to set a new password',
];

const describe = (u: StoredUser) => `${u.username ?? '(no username)'}  ${u.displayName}  since ${u.createdAt.slice(0, 10)}`;

export async function adminCommand(users: UserStore, args: string[], recovery?: RecoveryService): Promise<AdminResult> {
  const [command, rawName] = args;
  const fail = (...lines: string[]): AdminResult => ({ ok: false, lines });

  if (command === 'reset-link' && recovery) {
    if (!rawName) return fail('Which account? reset-link <username>');
    try {
      const link = await recovery.makeLink(COMMAND_LINE, rawName);
      return {
        ok: true,
        lines: [
          `Reset link for ${link.username} (${link.displayName}), works once within ${RESET_LINK_HOURS} hours:`,
          '',
          `  ${link.url ?? link.path}`,
          '',
          ...(link.url ? [] : ['Put your site address in front of it (set PUBLIC_URL to have it done for you).']),
          'Give it to them yourself. Setting the password signs out all their devices.',
        ],
      };
    } catch (err) {
      if (err instanceof RecoveryError) return fail(err.message);
      throw err;
    }
  }

  if (command === 'list') {
    const admins = await users.listByRole('admin');
    if (!admins.length) return { ok: true, lines: ['No admins yet. Make one with: admin promote <username>'] };
    return { ok: true, lines: admins.map(describe) };
  }
  if (command !== 'promote' && command !== 'demote') return fail(...ADMIN_USAGE);
  if (!rawName) return fail(`Which account? ${command} <username>`);

  const username = normalizeUsername(rawName);
  const user = await users.getByUsername(username);
  if (!user) return fail(`No account called "${username}". It must sign up first.`);
  if (user.kind !== 'member') return fail(`"${username}" is a guest. Only signed-up accounts can be admins.`);

  if (command === 'promote') {
    if (user.role === 'admin') return { ok: true, lines: [`${username} is already an admin.`] };
    await users.update(user.id, { role: 'admin' });
    return { ok: true, lines: [`${username} is now an admin. They see the Admin page after signing in again or reloading.`] };
  }

  if (user.role !== 'admin') return { ok: true, lines: [`${username} is not an admin.`] };
  const admins = await users.listByRole('admin');
  if (admins.length <= 1) return fail(`${username} is the only admin. Promote someone else first, so reports can still be handled.`);
  await users.update(user.id, { role: 'learner' });
  return { ok: true, lines: [`${username} is a learner again.`] };
}
