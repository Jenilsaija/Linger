// Authentication responses travel separately from terminal input and are
// scoped to the socket and challenge that requested them.
export function showSshAuth(pane, ws, challenge) {
  pane.clearAuth?.();
  const form = document.createElement('form');
  form.className = 'ssh-auth dlg';
  form.autocomplete = 'off';
  const heading = document.createElement('h2');
  heading.textContent = 'Sign in to your server';
  const destination = document.createElement('p');
  destination.textContent = challenge.username + '@' + challenge.host + ':' + challenge.port;
  const hint = document.createElement('p');
  hint.className = 'desc';
  hint.textContent = 'Use the credentials for this remote account. Linger won’t save your response.';
  form.append(heading, destination, hint);
  const fields = challenge.labels.map(text => {
    const label = document.createElement('label');
    label.textContent = text;
    const input = document.createElement('input');
    input.type = 'password';
    input.autocomplete = 'off';
    input.maxLength = 4096;
    input.required = true;
    label.append(input);
    form.append(label);
    return input;
  });
  const submit = document.createElement('button');
  submit.className = 'primary';
  submit.textContent = 'Continue';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ghost';
  cancel.textContent = 'Cancel';
  form.append(submit, cancel);
  pane.clearAuth = () => {
    form.reset();
    form.remove();
    delete pane.clearAuth;
  };
  function respond(cancelled) {
    if (pane.ws !== ws || ws.readyState !== 1) return;
    ws.send(JSON.stringify({ t: 'ssh-auth', id: challenge.id, cancel: cancelled,
      answers: cancelled ? [] : fields.map(input => input.value) }));
    pane.clearAuth();
    if (!pane.host.hidden) pane.term.focus();
  }
  form.onsubmit = event => { event.preventDefault(); respond(false); };
  cancel.onclick = () => respond(true);
  form.onkeydown = event => {
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); respond(true); }
  };
  pane.host.append(form);
  if (!pane.host.hidden) fields[0].focus();
}
