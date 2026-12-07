import { describe, expect, it } from 'vitest';
import { COMMON_PASSWORDS } from './commonPasswords';
import { passwordProblem, PASSWORD_MAX } from './passwords';

describe('new password rules', () => {
  it('accepts long or unusual passwords, without composition rules', () => {
    for (const ok of ['correct horse battery staple', 'secret123', 'mul-bap-jip-chaek', '물 밥 집 책 학교', 'x'.repeat(7) + 'y', 'Tr0ub4dor&3']) expect(passwordProblem(ok), ok).toBeNull();
    expect(passwordProblem('a'.repeat(PASSWORD_MAX - 1) + 'b')).toBeNull();
  });

  it('refuses short and overlong passwords', () => {
    expect(passwordProblem('abc123')).toMatch(/at least 8/);
    expect(passwordProblem('ab'.repeat(PASSWORD_MAX))).toMatch(/at most/);
  });

  it('refuses the most common passwords, whatever their case', () => {
    expect(COMMON_PASSWORDS.length).toBeGreaterThan(2000);
    for (const p of ['password', '12345678', 'Football', 'TRUSTNO1', 'iloveyou']) expect(passwordProblem(p), p).toMatch(/most common/);
  });

  it('refuses repeats and runs', () => {
    for (const p of ['zzzzzzzzz', 'abcdefghij', '98765432', 'lmnopqrs', 'ZYXWVUTSR']) expect(passwordProblem(p), p).toMatch(/too easy|most common/);
    expect(passwordProblem('lmnopqrs')).toMatch(/too easy/);
  });

  it('refuses passwords built from the username, the name, the site or a guessed word', () => {
    expect(passwordProblem('mina_park2024', { username: 'mina_park' })).toMatch(/username or name/);
    expect(passwordProblem('Mina Park!!', { username: 'm1', displayName: 'Mina Park' })).toMatch(/username or name/);
    expect(passwordProblem('krapanim2024', { displayName: 'Mina Park' })).toMatch(/username or name/);
    expect(passwordProblem('m1n@park!', { username: 'minapark' })).toMatch(/username or name/);
    expect(passwordProblem('Vocab2024!')).toMatch(/name of this site/);
    expect(passwordProblem('v0cab123')).toMatch(/name of this site/);
    expect(passwordProblem('pa55word!!')).toMatch(/every guesser tries/);
    expect(passwordProblem('P@ssword99!')).toMatch(/every guesser tries/);
    expect(passwordProblem('qwerty2024')).toMatch(/every guesser tries|most common/);
    // A name inside a longer passphrase is fine: the whole password is compared, not parts of it.
    expect(passwordProblem('mina likes kimchi stew', { displayName: 'Mina' })).toBeNull();
  });
});
