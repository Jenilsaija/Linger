// Select only methods offered by the remote SSH server. Never replay a
// password into a different challenge or silently retry rejected credentials.
export function sshAuth(profile, ask) {
  const username = profile.username;
  const account = username + '@' + profile.host;
  let attempted, reason;
  return {
    failure: () => reason || 'SSH sign-in failed. Check the saved host and username.',
    handler(methods, partial, next) {
      if (methods == null) return next('none');
      if (attempted && !partial) {
        if (attempted === 'publickey') reason = 'The server rejected the SSH key for ' + account + '. Check the username and authorized_keys.';
        else if (attempted === 'password') reason = 'The server rejected password sign-in for ' + account + '. Check the SSH username and remote account password.';
        else reason = 'The server rejected the interactive sign-in for ' + account + '. Check the requested password or verification code.';
        return next(false);
      }
      if (!attempted && profile.key_enc) {
        if (methods.includes('publickey')) {
          attempted = 'publickey';
          return next('publickey');
        }
        reason = 'The server does not offer SSH key sign-in for ' + account + '. Check the authentication setting in Edit host.';
        return next(false);
      }
      if (methods.includes('password') && attempted !== 'password') {
        attempted = 'password';
        ask(['SSH password'], ([password]) => next({ type: 'password', username, password }));
        return;
      }
      if (methods.includes('keyboard-interactive') && attempted !== 'keyboard-interactive') {
        attempted = 'keyboard-interactive';
        return next({
          type: 'keyboard-interactive', username,
          prompt(_name, _instructions, _language, prompts, respond) {
            if (!prompts.length) return respond([]);
            // Only display fixed labels. Remote prompt strings are untrusted.
            ask(prompts.map(({ prompt }) => /password/i.test(prompt) ? 'SSH password'
              : /code|otp|token/i.test(prompt) ? 'Server verification code' : 'SSH sign-in response'), respond);
          },
        });
      }
      reason = methods.includes('publickey')
        ? 'The server requires an SSH key for ' + account + '. Select Edit host and configure the matching key.'
        : 'No supported SSH sign-in method is available for ' + account + '. Check the SSH account and server policy.';
      return next(false);
    },
  };
}
