'use strict';
const element = id => document.getElementById(id);
const pending = new Map(), selected = new Set(), messages = [];
let socket, snapshot = null;
let completionVersion = 0;
let originalPlaybackEnd = null;

const originalVideo = element('original-video');
originalVideo.addEventListener('timeupdate', () => {
  if (originalPlaybackEnd !== null && !originalVideo.seeking && originalVideo.currentTime >= originalPlaybackEnd) {
    originalPlaybackEnd = null;
    originalVideo.pause();
  }
});
originalVideo.addEventListener('ended', () => { originalPlaybackEnd = null; });

function playOriginalSegment(segment) {
  originalVideo.pause();
  originalVideo.currentTime = segment.start;
  originalPlaybackEnd = segment.end;
  void originalVideo.play().catch(error => notice(error.message));
}

// Direct CSS properties work with the server's existing stylesheet policy.
function styleClient() {
  const rules = [
    ['body', { margin: '0', fontFamily: 'Segoe UI, system-ui, sans-serif', fontSize: '14px', lineHeight: '1.5', color: '#243247', background: '#f4f6f8', display: 'flex', flexDirection: 'column' }],
    ['#app-header', { padding: '14px 22px', background: '#ffffff', borderBottom: '1px solid #dce3ea', flexShrink: '0' }],
    ['h1', { margin: '0', fontSize: '23px' }],
    ['h2', { margin: '0 0 8px', fontSize: '18px' }],
    ['h3', { margin: '12px 0 6px', fontSize: '15px' }],
    ['p', { margin: '9px 0' }],
    ['#connection', { display: 'inline-block', margin: '4px 14px 0 0', color: '#516278' }],
    ['#notice', { display: 'inline', overflowWrap: 'anywhere' }],
    ['#layout', { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', flex: '1', minHeight: '0' }],
    ['#steps', { padding: '18px', minWidth: '0' }],
    ['.step', { border: '1px solid #d5dde6', borderRadius: '8px', marginBottom: '12px', background: '#ffffff', overflow: 'hidden' }],
    ['summary', { cursor: 'pointer', fontWeight: '600', padding: '12px 14px' }],
    ['.step-body', { padding: '0 16px 14px' }],
    ['.step-check', { display: 'inline-block', width: '21px', textAlign: 'center', marginRight: '6px', borderRadius: '50%', color: '#8290a0', background: '#edf1f5' }],
    ['input:not([type="checkbox"]), select, textarea', { boxSizing: 'border-box', maxWidth: '100%', padding: '7px 9px', border: '1px solid #bdc9d6', borderRadius: '5px', background: '#ffffff', color: '#243247', font: 'inherit' }],
    ['input[type="text"], input:not([type]), textarea', { width: '100%' }],
    ['input[type="number"]', { width: '7rem', margin: '3px 4px' }],
    ['textarea', { display: 'block', resize: 'vertical', margin: '6px 0' }],
    ['button', { padding: '7px 11px', margin: '4px 4px 4px 0', border: '1px solid #b6c4d4', borderRadius: '5px', background: '#f4f7fb', color: '#233f62', font: 'inherit', cursor: 'pointer' }],
    ['fieldset', { minWidth: '0', margin: '12px 0', padding: '12px', border: '1px solid #d5dde6', borderRadius: '6px' }],
    ['legend', { fontWeight: '600', overflowWrap: 'anywhere' }],
    ['pre', { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontFamily: 'Consolas, monospace', fontSize: '12px' }],
    ['#title', { maxHeight: '220px', overflow: 'auto', background: '#f4f6f8', padding: '10px', borderRadius: '5px' }],
    ['#console', { minWidth: '0', minHeight: '0', padding: '18px', boxSizing: 'border-box', borderLeft: '1px solid #d5dde6', background: '#ffffff', display: 'flex', flexDirection: 'column' }],
    ['#console > p', { color: '#516278', margin: '0 0 8px' }],
    ['#raw', { fontFamily: 'Consolas, monospace', minHeight: '100px', flexShrink: '0' }],
    ['#send-raw', { alignSelf: 'flex-start', flexShrink: '0' }],
    ['#service-details', { flexShrink: '0', maxHeight: '180px', overflow: 'auto' }],
    ['#service-details summary', { padding: '7px 0', fontSize: '13px' }],
    ['#events', { flex: '1', minHeight: '140px', overflow: 'auto', margin: '0', padding: '12px', border: '1px solid #d5dde6', borderRadius: '6px', background: '#f6f8fb' }],
    ['video, audio', { maxWidth: '100%', display: 'block', margin: '8px 0' }],
    ['a', { color: '#1e5a93', overflowWrap: 'anywhere' }],
  ];
  for (const [selector, styles] of rules) for (const node of document.querySelectorAll(selector)) Object.assign(node.style, styles);
  responsiveLayout();
}
function responsiveLayout() {
  const narrow = window.matchMedia('(max-width: 800px)').matches;
  Object.assign(document.body.style, { height: narrow ? 'auto' : '100dvh', overflow: narrow ? 'auto' : 'hidden' });
  element('layout').style.gridTemplateColumns = narrow ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)';
  element('steps').style.overflowY = narrow ? 'visible' : 'auto';
  element('console').style.height = narrow ? '80vh' : 'auto';
}
function markStep(id, complete) {
  const check = document.querySelector(`#step-${id} .step-check`);
  check.textContent = complete ? '✓' : '○';
  check.setAttribute('aria-label', complete ? 'Complete' : 'Not complete');
  check.style.color = complete ? '#17623d' : '#8290a0';
  check.style.background = complete ? '#e0f2e7' : '#edf1f5';
}
async function updateCompletion(result) {
  const version = ++completionVersion;
  const title = result.title, artifacts = title?.artifacts ?? {};
  markStep('open', Boolean(title));
  for (const id of ['plan', 'reference', 'dub', 'assemble']) markStep(id, false);
  if (!title) return;
  const hasPlan = Boolean(artifacts.originalAudio && artifacts.dialogueAudio && artifacts.transcript && artifacts.edits && result.edits);
  if (!hasPlan) {
    markStep('reference', Boolean(result.transcript && title.references.length));
    return;
  }
  try {
    let edits = result.edits.edits, dubs = result.dubs?.dubs ?? [];
    const total = result.edits.totalEdits;
    if (result.edits.offset !== 0 || edits.length !== total) {
      edits = []; dubs = [];
      for (let offset = 0; offset < total; offset += 100) {
        const page = await send('title.get', { editOffset: offset, limit: 100 });
        if (version !== completionVersion || page.title?.work !== title.work ||
            ['edits', 'dubs', 'corrections'].some(key => page.title.artifacts[key] !== artifacts[key])) return;
        edits.push(...page.edits.edits); dubs.push(...(page.dubs?.dubs ?? []));
      }
    }
    const prepared = !edits.some(edit => edit.stale && edit.status !== 'rejected');
    const reviewed = edits.every(edit => edit.status === 'rejected' || (edit.status === 'approved' && !edit.stale && !edit.unresolved));
    const approved = edits.filter(edit => edit.status === 'approved');
    let dubbed = reviewed;
    const fingerprints = new Map();
    for (const edit of approved) {
      const value = JSON.stringify([edit.id, edit.segmentId, edit.start, edit.end, edit.replacement, edit.reference ?? null, edit.sourceFingerprint ?? null]);
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
      const fingerprint = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
      fingerprints.set(edit.id, fingerprint);
      if (!dubs.some(dub => dub.editId === edit.id && !dub.stale && dub.editFingerprint === fingerprint)) dubbed = false;
    }
    if (dubs.some(dub => dub.stale || fingerprints.get(dub.editId) !== dub.editFingerprint)) dubbed = false;
    if (version !== completionVersion) return;
    markStep('plan', prepared);
    markStep('reference', Boolean(result.transcript && (title.references.length || (reviewed && approved.every(edit => edit.reference)))));
    markStep('dub', reviewed && dubbed);
    markStep('assemble', reviewed && dubbed && Boolean(result.outputCurrent));
  } catch { /* Keep incomplete indicators when all saved pages cannot be verified. */ }
}

function notice(text) { element('notice').textContent = text; }
function log(direction, value) {
  const events = element('events');
  const follow = events.scrollTop + events.clientHeight >= events.scrollHeight - 24;
  messages.push(`${direction} ${JSON.stringify(value).slice(0, 12000)}`);
  if (messages.length > 80) messages.shift();
  events.textContent = messages.join('\n');
  if (follow) events.scrollTop = events.scrollHeight;
}
function send(op, data = {}, envelope) {
  if (socket?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('The server is disconnected'));
  const message = envelope ?? { v: 1, id: crypto.randomUUID(), t: 'req', op, d: data };
  if (pending.has(message.id)) return Promise.reject(new Error('Use a fresh request ID'));
  return new Promise((resolve, reject) => {
    pending.set(message.id, { resolve, reject });
    socket.send(JSON.stringify(message)); log('→', message);
  });
}
async function action(op, data = {}) {
  try {
    notice(`Running ${op}…`);
    const view = { transcriptOffset: snapshot?.transcript?.offset ?? 0, editOffset: snapshot?.edits?.offset ?? 0 };
    const result = await send(op, data);
    if (Object.hasOwn(result, 'title')) {
      if (!['title.open', 'title.get'].includes(op) && (view.transcriptOffset || view.editOffset)) render(await send('title.get', view));
      else render(result);
    }
    else element('services').textContent = JSON.stringify(result, null, 2);
    notice(`Completed ${op}.`);
    return result;
  } catch (error) { notice(error.message); return null; }
}
function connect() {
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  socket.addEventListener('open', () => {
    element('connection').textContent = 'Connected';
    void action('title.get');
    void send('app.status').then(result => { element('services').textContent = JSON.stringify(result, null, 2); }).catch(error => notice(error.message));
  });
  socket.addEventListener('message', event => {
    let message;
    try { message = JSON.parse(event.data); } catch { notice('Invalid message received'); return; }
    log('←', message);
    if (message.t === 'evt') notice(`${message.op}: ${message.d.phase}`);
    const request = pending.get(message.id);
    if (!request) return;
    if (message.t === 'res') { pending.delete(message.id); request.resolve(message.d.result); }
    if (message.t === 'err') { pending.delete(message.id); request.reject(new Error(`${message.d.code}: ${message.d.msg}`)); }
  });
  socket.addEventListener('close', () => {
    element('connection').textContent = 'Disconnected; reconnecting…';
    for (const request of pending.values()) request.reject(new Error('Connection lost. Work may still be running; refresh saved state after reconnecting.'));
    pending.clear(); setTimeout(connect, 2000);
  });
  socket.addEventListener('error', () => { element('connection').textContent = 'Connection error'; });
}
function input(value, type = 'text') {
  const field = document.createElement('input'); field.type = type; field.value = value;
  if (type === 'number') { field.min = '0'; field.step = 'any'; }
  return field;
}
function button(text, run) {
  const result = document.createElement('button'); result.textContent = text;
  result.addEventListener('click', run); return result;
}
function paragraph(text) { const p = document.createElement('p'); p.textContent = text; return p; }
function mediaUrl(key, id, version = '') { return `/media?${new URLSearchParams({ key, ...(id ? { id } : {}), v: version })}`; }
function referenceSelect(value, allowKeep = false) {
  const select = document.createElement('select');
  if (allowKeep) select.add(new Option('Keep current reference', '__keep'));
  select.add(new Option('Use default reference', ''));
  for (const reference of snapshot?.title?.references ?? []) select.add(new Option(reference.name, reference.id));
  if (value && [...select.options].some(option => option.value === value)) select.value = value;
  return select;
}
function render(result) {
  const changedTitle = snapshot?.title?.work !== result.title?.work;
  snapshot = result;
  if (changedTitle) selected.clear();
  const title = result.title;
  element('title').textContent = title ? JSON.stringify({ name: title.name, input: title.input, work: title.work,
    artifacts: title.artifacts, lastOperation: title.operations.at(-1) ?? null }, null, 2) : 'No title open.';
  if (title) { element('input').value = title.input; element('work').value = title.work; element('track').value = title.track; }
  renderTranscript(); renderEdits(); renderReferences();
  const original = element('original-video'), edited = element('edited-video');
  if (original.dataset.path !== (title?.input ?? '')) {
    original.dataset.path = title?.input ?? '';
    if (title) original.src = mediaUrl('source', '', title.input); else original.removeAttribute('src');
  }
  const output = title?.artifacts.output;
  if (edited.dataset.path !== (output ?? '')) {
    edited.dataset.path = output ?? '';
    if (output) edited.src = mediaUrl('output', '', output); else edited.removeAttribute('src');
  }
  element('output').replaceChildren();
  if (output) {
    const link = document.createElement('a'); link.href = `${mediaUrl('output', '', output)}&download=1`; link.textContent = `Download edited movie: ${output}`;
    element('output').append(document.createTextNode(snapshot.outputCurrent ? 'Current output: ' : 'Earlier output — rebuild after recent changes: '), link);
  }
  styleClient();
  void updateCompletion(result);
}
function renderTranscript() {
  const container = element('transcript'); container.replaceChildren();
  const segments = snapshot?.transcript?.segments ?? [];
  const total = snapshot?.transcript?.totalSegments ?? 0, offset = snapshot?.transcript?.offset ?? 0;
  element('page').textContent = `${total} lines; showing ${total ? offset + 1 : 0}–${offset + segments.length}`;
  for (const segment of segments) {
    const fieldset = document.createElement('fieldset'), legend = document.createElement('legend');
    legend.textContent = segment.id; fieldset.append(legend);
    const checkbox = input('', 'checkbox'); checkbox.checked = selected.has(segment.id);
    checkbox.addEventListener('change', () => { checkbox.checked ? selected.add(segment.id) : selected.delete(segment.id); renderSelected(); });
    const label = document.createElement('label'); label.append(checkbox, document.createTextNode(' Select for voice reference '));
    const start = input(segment.start, 'number'), end = input(segment.end, 'number');
    const text = document.createElement('textarea'); text.value = segment.text; text.rows = 2; text.cols = 70;
    fieldset.append(label, document.createTextNode('Start '), start, document.createTextNode(' End '), end, document.createElement('br'), text,
      button('Save correction', () => { void action('title.correct', { corrections: [{ segmentId: segment.id, start: Number(start.value), end: Number(end.value), text: text.value }] }); }),
      button('Play original here', () => playOriginalSegment(segment)));
    container.append(fieldset);
  }
  renderSelected();
}
function renderSelected() { element('selected').textContent = `Selected: ${[...selected].join(', ') || 'none'}`; }
function renderReferences() {
  const container = element('references'); container.replaceChildren();
  for (const reference of snapshot?.title?.references ?? []) {
    const audio = document.createElement('audio'); audio.controls = true; audio.preload = 'none'; audio.src = mediaUrl('reference', reference.id);
    container.append(paragraph(`${reference.name}: ${reference.path}`), audio);
  }
  const current = element('default-reference').value;
  const replacement = referenceSelect(current); replacement.id = 'default-reference';
  element('default-reference').replaceWith(replacement);
}
function renderEdits() {
  const container = element('edits'); container.replaceChildren();
  const total = snapshot?.edits?.totalEdits ?? 0, offset = snapshot?.edits?.offset ?? 0;
  element('edit-page').textContent = `${total} edits; showing ${total ? offset + 1 : 0}–${offset + (snapshot?.edits?.edits.length ?? 0)}`;
  for (const edit of snapshot?.edits?.edits ?? []) {
    const fieldset = document.createElement('fieldset'), legend = document.createElement('legend');
    legend.textContent = `${edit.id}: ${edit.status}${edit.stale ? ' — STALE: confirm timing' : ''}${edit.unresolved ? ' — needs explicit review' : ''}`;
    fieldset.append(legend, paragraph(`Original: ${edit.original}`), paragraph(`${edit.reason ?? ''} ${(edit.warnings ?? []).join(', ')}`));
    const text = document.createElement('textarea'); text.value = edit.replacement; text.rows = 2; text.cols = 70;
    const start = input(edit.start, 'number'), end = input(edit.end, 'number');
    const referenceId = snapshot.title.references.find(reference => reference.path === edit.reference)?.id;
    const reference = referenceSelect(referenceId ?? '__keep', true);
    const review = status => {
      const data = { editId: edit.id, status };
      if (status === 'approved') {
        Object.assign(data, { replacement: text.value, start: Number(start.value), end: Number(end.value) });
        if (reference.value !== '__keep') data.referenceId = reference.value || null;
      }
      void action('title.review', data);
    };
    fieldset.append(text, document.createElement('br'), document.createTextNode('Start '), start, document.createTextNode(' End '), end,
      document.createTextNode(' Reference '), reference, button('Approve', () => review('approved')), button('Reject', () => review('rejected')));
    const dub = snapshot.dubs?.dubs.find(item => item.editId === edit.id);
    if (dub) {
      const audio = document.createElement('audio'); audio.controls = true; audio.preload = 'none'; audio.src = mediaUrl('dub', edit.id, dub.path);
      fieldset.append(paragraph(`Dub${dub.stale ? ' (STALE)' : ''}${dub.needsReview ? ' (timing fit needs listening)' : ''}`), audio);
    }
    container.append(fieldset);
  }
}

element('open').addEventListener('click', () => {
  const data = { work: element('work').value, track: Number(element('track').value) };
  if (element('input').value.trim()) data.input = element('input').value.trim();
  void action('title.open', data);
});
element('refresh').addEventListener('click', () => { void action('title.get'); });
element('status').addEventListener('click', () => { void action('app.status'); });
for (const control of document.querySelectorAll('[data-op]')) control.addEventListener('click', () => { void action(control.dataset.op); });
element('import-transcript').addEventListener('click', () => { void action('title.import', { kind: 'transcript', path: element('transcript-path').value }); });
element('import-reference').addEventListener('click', () => { void action('title.import', { kind: 'reference', path: element('reference-path').value }); });
element('plan').addEventListener('click', () => { void action('title.plan', { ai: element('ai').checked, topics: element('topics').checked }); });
function navigate(kind, direction) {
  const view = { transcriptOffset: snapshot?.transcript?.offset ?? 0, editOffset: snapshot?.edits?.offset ?? 0 };
  const total = kind === 'transcript' ? snapshot?.transcript?.totalSegments ?? 0 : snapshot?.edits?.totalEdits ?? 0;
  const key = kind === 'transcript' ? 'transcriptOffset' : 'editOffset';
  view[key] = Math.max(0, Math.min(Math.max(0, Math.ceil(total / 30) - 1) * 30, view[key] + direction * 30));
  void action('title.get', view);
}
element('previous').addEventListener('click', () => navigate('transcript', -1));
element('next').addEventListener('click', () => navigate('transcript', 1));
element('previous-edits').addEventListener('click', () => navigate('edits', -1));
element('next-edits').addEventListener('click', () => navigate('edits', 1));
element('build-reference').addEventListener('click', () => { void action('title.reference', { name: element('reference-name').value || 'Voice reference', segmentIds: [...selected] }); });
element('build-ranges').addEventListener('click', () => {
  try { void action('title.reference', { name: element('reference-name').value || 'Voice reference', ranges: JSON.parse(element('ranges').value) }); }
  catch (error) { notice(error.message); }
});
element('dub').addEventListener('click', () => { const referenceId = element('default-reference').value; void action('title.dub', referenceId ? { referenceId } : {}); });
element('send-raw').addEventListener('click', async () => {
  try {
    const value = JSON.parse(element('raw').value);
    const result = await send(value.op, value.d ?? {}, value.v === undefined ? undefined : value);
    if (Object.hasOwn(result, 'title')) render(result);
    notice('Raw command completed.');
  } catch (error) { notice(error.message); }
});
styleClient();
window.matchMedia('(max-width: 800px)').addEventListener('change', responsiveLayout);
connect();
setInterval(() => {
  if (socket?.readyState === WebSocket.OPEN) void send('app.status').then(result => {
    element('services').textContent = JSON.stringify(result, null, 2);
  }).catch(error => notice(error.message));
}, 5000);
