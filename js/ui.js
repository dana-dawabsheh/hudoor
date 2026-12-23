// Shared interface pieces: icons, toast, dialogs, formatting
import { esc } from './sdk.js';

const path = {
  plus: 'M12 5v14M5 12h14', check: 'M5 12.5l4.5 4.5L19 7.5', x: 'M6 6l12 12M18 6L6 18',
  sheet: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5', expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  down: 'M12 4v11M7 11l5 5 5-5M5 20h14', out: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9', menu: 'M4 7h16M4 12h16M4 17h16',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', chev: 'M9 6l6 6-6 6', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4'
};
export const icon = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${path[n]}"/></svg>`;
export const logo = '<svg class="logo" viewBox="0 0 28 28" aria-hidden="true"><path d="M2 2h10v10H2zM16 2h10v10H16zM2 16h10v10H2z"/><path class="tick" d="M15.5 20.5l4 4 7-8"/></svg>';

export const clock = t => new Date(t?.toMillis ? t.toMillis() : t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function toast(text) {
  const t = document.getElementById('toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('on'), 4000);
}

// Resolves to null when cancelled, true when confirmed, or the text typed
export function ask({ title, body = '', yes, danger = false, input = null }) {
  return new Promise(done => {
    const d = document.createElement('dialog');
    d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${body && `<p>${esc(body)}</p>`}
      ${input ? `<label>${esc(input)}<input name="v" autocomplete="off"></label>` : ''}
      <div class="row end"><button type="button" class="btn">Cancel</button>
      <button class="btn ${danger ? 'danger' : 'main'}" value="yes">${esc(yes)}</button></div></form>`;
    d.querySelector('[type=button]').onclick = () => d.close();
    d.onclose = () => { done(d.returnValue === 'yes' ? (input ? d.querySelector('input').value.trim() : true) : null); d.remove(); };
    document.body.append(d);
    d.showModal();
  });
}
