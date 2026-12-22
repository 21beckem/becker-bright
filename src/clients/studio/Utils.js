export class Utils {
  static movieTime(time) { return `${String(Math.floor(time / 60)).padStart(2, '0')}:${(time % 60).toFixed(3).padStart(6, '0')}`; }
  static bindPlaybackControls(root, playback, prefix = '') {
    const element = name => root.querySelector(`#${prefix}${name}`);
    element('play-preview').addEventListener('click', () => { void playback.toggle(); });
    element('back-preview').addEventListener('click', () => { void playback.seek(playback.time - 5); });
    element('forward-preview').addEventListener('click', () => { void playback.seek(playback.time + 5); });
    element('seek-form').addEventListener('submit', event => { event.preventDefault(); void playback.seek(Number(element('seek-seconds').value)); });
  }
  static notice(element, message, error = false) {
    element.textContent = message; element.hidden = false; element.classList.toggle('error', error); element.setAttribute('role', error ? 'alert' : 'status');
  }
}
