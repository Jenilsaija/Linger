import test from 'node:test';
import assert from 'node:assert/strict';
import { sshAuth } from '../src/ssh-auth.js';

const profile = { username: 'demo', host: 'example.org' };

test('key-only servers never ask password profiles for a password', () => {
  const login = sshAuth(profile, assert.fail);
  login.handler(['publickey'], false, method => assert.equal(method, false));
  assert.match(login.failure(), /SSH key for demo@example.org/);
});

test('password is preserved exactly and rejected credentials are not replayed', () => {
  const value = '  A $ test 🟢  ';
  const login = sshAuth(profile, (labels, respond) => respond([value]));
  login.handler(['password', 'keyboard-interactive'], false, auth => {
    assert.deepEqual(auth, { type: 'password', username: 'demo', password: value });
  });
  login.handler(['password', 'keyboard-interactive'], false, auth => assert.equal(auth, false));
  assert.match(login.failure(), /rejected password/);
  assert(!login.failure().includes(value));
});

test('keyboard-interactive accepts separate password and verification challenges', () => {
  const answers = ['example', '123456'];
  const login = sshAuth(profile, (labels, respond) => {
    assert.deepEqual(labels, ['SSH password', 'Server verification code']);
    respond(answers);
  });
  login.handler(['keyboard-interactive'], false, method => {
    assert.equal(method.type, 'keyboard-interactive');
    method.prompt('', '', '', [{ prompt: 'Password:' }, { prompt: 'OTP:' }], result => assert.deepEqual(result, answers));
  });
});

test('key authentication can require a second factor', () => {
  const login = sshAuth({ ...profile, key_enc: 'mock' }, assert.fail);
  login.handler(['publickey'], false, method => assert.equal(method, 'publickey'));
  login.handler(['keyboard-interactive'], true, method => assert.equal(method.type, 'keyboard-interactive'));
});
