export class LibraryView {
  #root; #request; #onOpen; #titles = []; #selectedWork = null; #connected = false; #busy = false; #inspectedPath = null;
  constructor(root, request, onOpen) { this.#root = root; this.#request = request; this.#onOpen = onOpen; this.#bind(); }
  static fromObject({ root, request, onOpen = () => {} }) { return new LibraryView(root, request, onOpen); }
  get selectedWork() { return this.#selectedWork; }
  #element(id) { return this.#root.querySelector(`#${id}`); }
  #bind() {
    this.#element('show-add').addEventListener('click', () => { this.#element('add-panel').hidden = false; this.#element('video-path').focus(); });
    this.#element('close-add').addEventListener('click', () => { this.#element('add-panel').hidden = true; });
    this.#element('search').addEventListener('input', () => this.#render());
    this.#element('refresh').addEventListener('click', () => { void this.refresh(); });
    this.#element('video-path').addEventListener('input', () => { this.#inspectedPath = null; this.#element('track-fields').hidden = true; this.#controls(); });
    this.#root.querySelectorAll('input[name="mode"]').forEach(input => input.addEventListener('change', () => {
      const video = this.#mode() === 'video';
      this.#element('video-fields').hidden = !video; this.#element('workspace-fields').hidden = video;
      this.#controls(); this.#element(video ? 'video-path' : 'workspace-path').focus();
    }));
    this.#element('inspect').addEventListener('click', () => { void this.#run(async () => {
      this.#inspectedPath = null; this.#element('track-fields').hidden = true;
      const input = this.#path('video-path');
      const result = await this.#request('library.inspect', { input });
      this.#inspectedPath = input;
      const tracks = this.#element('audio-track'); tracks.replaceChildren();
      for (const track of result.tracks) {
        const option = document.createElement('option'); option.value = track.index;
        option.textContent = [`Track ${track.index + 1}`, track.language, track.name, track.codec, track.channels ? `${track.channels} channels` : null].filter(Boolean).join(' · ');
        tracks.append(option);
      }
      this.#element('video-info').textContent = result.duration ? `Video checked · ${Math.round(result.duration / 60 * 10) / 10} minutes` : 'Video checked';
      this.#element('track-fields').hidden = false;
      this.#notice('Video checked. Choose the audio track, then add it to your library.');
    }, 'Checking video…'); });
    this.#element('add-form').addEventListener('submit', event => {
      event.preventDefault();
      void this.#run(async () => {
        const video = this.#mode() === 'video';
        const data = video ? { input: this.#path('video-path'), track: Number(this.#element('audio-track').value) } : { work: this.#path('workspace-path') };
        if (video && data.input !== this.#inspectedPath) throw new Error('Check the video before adding it');
        const result = await this.#request('library.add', data);
        this.#notice(result.duplicate ? 'This title is already in your library.' : 'Title added. Open it from the list below.');
        this.#element('add-panel').hidden = true;
        await this.#load();
      }, 'Saving to library…');
    });
  }
  #path(id) {
    const path = this.#element(id).value.trim().replace(/^"(.*)"$/, '$1');
    if (!path) throw new Error('Enter a path first');
    return path;
  }
  #mode() { return this.#root.querySelector('input[name="mode"]:checked').value; }
  #notice(message, error = false) {
    const notice = this.#element('notice'); notice.hidden = false; notice.textContent = message;
    notice.classList.toggle('error', error); notice.setAttribute('role', error ? 'alert' : 'status');
  }
  #controls() {
    this.#root.querySelectorAll('.requires-connection').forEach(button => { button.disabled = !this.#connected || this.#busy; });
    this.#element('add-fields').disabled = !this.#connected || this.#busy;
    this.#element('add-submit').disabled ||= this.#mode() === 'video' && !this.#inspectedPath;
    this.#root.querySelectorAll('.open-title, .open-title-view').forEach(button => { button.disabled = !this.#connected || this.#busy; });
    this.#element('close-add').disabled = this.#busy;
  }
  setConnected(connected) {
    this.#connected = connected; this.#controls();
    if (!connected) this.#notice('Server disconnected. Reconnecting automatically; unsent form entries stay here.', true);
  }
  async #run(action, progress = '') {
    if (this.#busy) return;
    this.#busy = true; this.#controls(); this.#element('add-progress').textContent = progress;
    try { await action(); } catch (error) { this.#notice(error.message, true); }
    finally { this.#busy = false; this.#element('add-progress').textContent = ''; this.#controls(); }
  }
  async #load() {
    const result = await this.#request('library.list');
    this.#titles = result.titles; this.#selectedWork = result.selectedWork;
    this.#element('workspace-location').textContent = `New workspaces: ${result.workspaceDirectory}`;
    this.#render();
  }
  async refresh() { await this.#run(async () => { await this.#load(); this.#notice('Library is up to date.'); }); }
  #render() {
    const search = this.#element('search').value.trim().toLocaleLowerCase();
    const titles = this.#titles.filter(title => title.name.toLocaleLowerCase().includes(search));
    this.#element('title-count').textContent = `${titles.length} ${titles.length === 1 ? 'title' : 'titles'}`;
    const rows = this.#element('title-rows'); rows.replaceChildren();
    for (const title of titles) {
      const row = document.createElement('tr'); row.classList.toggle('selected', title.work === this.#selectedWork);
      const name = document.createElement('td'), button = document.createElement('button');
      button.className = 'open-title'; button.textContent = title.name; button.title = `Open ${title.name}`;
      button.setAttribute('aria-pressed', String(title.work === this.#selectedWork));
      button.addEventListener('click', () => { void this.#run(async () => {
        const result = await this.#request('library.open', { id: title.id });
        this.#selectedWork = result.title.work;
        this.#titles = this.#titles.map(item => item.id === title.id ? result.title : item);
        this.#render(); this.#notice(`Opened ${result.title.name}.`);
        await this.#onOpen(result.title.work);
      }); });
      name.append(button);
      const status = document.createElement('td'), badge = document.createElement('span');
      badge.className = title.issue ? 'badge attention' : 'badge'; badge.textContent = title.status; status.append(badge);
      if (title.issue) status.title = title.issue;
      const activity = document.createElement('td'); activity.className = 'activity'; activity.textContent = this.#date(title.lastActivity);
      row.append(name, status, activity); rows.append(row);
    }
    const empty = this.#element('empty'); empty.hidden = titles.length > 0;
    empty.querySelector('h2').textContent = this.#titles.length ? 'No matching titles' : 'Your library starts here';
    empty.querySelector('p').textContent = this.#titles.length ? 'Try another title name or clear your search.' : 'Add a video or register an existing workspace to get started.';
    this.#details(); this.#controls();
  }
  #date(value) { return value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—'; }
  #details() {
    const title = this.#titles.find(item => item.work === this.#selectedWork), body = this.#element('detail-body');
    this.#element('detail-heading').textContent = title?.name ?? 'Select a title'; body.replaceChildren();
    if (!title) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = 'Open a title to see its source and saved workspace.'; body.append(p); return; }
    const list = document.createElement('dl');
    for (const [label, value] of [['Status', title.status], ['Original video', title.input ?? 'Unavailable'], ['Audio track', title.track === null ? 'Unavailable' : `Track ${title.track + 1}`], ['Workspace', title.work], ['Last opened', this.#date(title.lastOpenedAt)]]) {
      const term = document.createElement('dt'), detail = document.createElement('dd'); term.textContent = label; detail.textContent = value; list.append(term, detail);
    }
    body.append(list);
    if (title.issue) { const issue = document.createElement('p'); issue.className = 'detail-warning'; issue.textContent = title.issue; body.append(issue); }
    const next = document.createElement('button'); next.className = 'primary open-title-view'; next.textContent = 'Open transcript';
    next.disabled = !this.#connected || this.#busy;
    next.addEventListener('click', () => { void this.#onOpen(title.work); }); body.append(next);
  }
}
