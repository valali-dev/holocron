// Copying the SSH command and switching the server off with a PIN.
import { texts } from './texts.js';
import { $, fill } from './dom.js';
import { copyText } from './copy.js';
import { request, openDialog, submitDialog } from './dialogs.js';

const EXPECTED_MS = 120000; // the server should be off by then
// Holocron itself is among the first to stop. Only when nothing answers for
// this long, the rest of the server has had time to finish as well.
const SILENCE_MS = 15000;

let user = null;
let state = null; // null, 'going', 'off' or 'failed'

export function renderPower({ sshUser, poweroff }) {
  user = sshUser;
  $('ssh-copy').hidden = !sshUser;
  $('poweroff').hidden = !poweroff;
  $('server-part').hidden = !sshUser && !poweroff;
}

const TEXTS = {
  going: () => [texts.powerGoing, texts.powerGoingHint],
  off: () => [texts.powerOffDone, texts.powerOffDoneHint],
  failed: () => [texts.powerFailed, texts.powerFailedHint],
};
const CORES = { going: 'core caution pulse', off: 'core off', failed: 'core alarm' };

function show(next) {
  state = next;
  const [title, hint] = TEXTS[state]();
  $('shutdown-title').textContent = title;
  $('shutdown-hint').textContent = hint;
  $('shutdown-core').className = CORES[state];
}

// The notice on the page, for when the dialog was closed. null: nothing to say.
export function powerNotice(online) {
  if (state === 'off' && online) {
    // It has started again.
    state = null;
    $('shutdown-dialog').close();
  }
  return state && TEXTS[state]().join('. ');
}

const answers = () => fetch('/favicon.svg', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(3000) })
  .then(() => true, () => false);

async function watchShutdown() {
  show('going');
  openDialog($('shutdown-dialog'));
  const start = Date.now();
  let silentSince = null;
  while (state === 'going') {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (await answers()) {
      silentSince = null;
      if (Date.now() - start > EXPECTED_MS) show('failed');
    } else if (!navigator.onLine) {
      silentSince = null; // this device is offline, that says nothing about the server
    } else {
      silentSince ??= Date.now();
      if (Date.now() - silentSince >= SILENCE_MS) show('off');
    }
  }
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
  let done = false;
  submitDialog($('poweroff-dialog'), async () => {
    await request('POST', '/api/poweroff', { pin });
    done = true;
  }).then(() => (done ? watchShutdown() : $('pin').focus()));
});
