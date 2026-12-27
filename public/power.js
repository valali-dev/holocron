// Copying the SSH command and switching the server off with a PIN.
import { texts } from './texts.js';
import { $, fill } from './dom.js';
import { copyText } from './copy.js';
import { request, openDialog, submitDialog } from './dialogs.js';

const EXPECTED_MS = 120000; // the server should be off by then

let user = null;
let offSince = null;
let wasOff = false;

export function renderPower({ sshUser, poweroff }) {
  user = sshUser;
  $('ssh-copy').hidden = !sshUser;
  $('poweroff').hidden = !poweroff;
  $('server-part').hidden = !sshUser && !poweroff;
}

// The notice after switching off, null when nothing was switched off.
export function powerNotice(online) {
  if (!offSince) return null;
  if (!online) {
    wasOff = true;
    return texts.powerIsOff;
  }
  if (wasOff) {
    // It has started again.
    offSince = null;
    wasOff = false;
    return null;
  }
  if (Date.now() - offSince < EXPECTED_MS) return texts.powerGoingOff;
  return texts.powerStillOn;
}

// The same address as this page, at home as well as through Tailscale.
$('ssh-copy').addEventListener('click', () => copyText(`ssh ${user}@${location.hostname}`));

$('poweroff').addEventListener('click', () => {
  $('pin').value = '';
  $('poweroff-hint').textContent = fill(texts.powerHint, { host: location.hostname });
  openDialog($('poweroff-dialog'));
});

$('poweroff-dialog').querySelector('form').addEventListener('submit', (event) => {
  event.preventDefault();
  const pin = $('pin').value;
  $('pin').value = '';
  submitDialog($('poweroff-dialog'), async () => {
    await request('POST', '/api/poweroff', { pin });
    offSince = Date.now();
  }).then(() => $('pin').focus());
});
