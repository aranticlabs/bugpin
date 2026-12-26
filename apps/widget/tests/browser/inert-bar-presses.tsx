import { render } from 'preact';
import { useInertBarPresses } from '../../src/hooks/use-inert-bar-presses';

// The control overflows its bar and will be covered by the host dialog's backdrop.
document.body.innerHTML = `
  <main style="width: 300px; height: 100px">Host</main>
  <aside data-live-annotation-ui style="position: fixed; top: 150px; width: 40px">
    <button style="position: absolute; left: 200px; width: 80px; height: 40px">Tool</button>
  </aside>`;
const main = document.querySelector('main')!;
const control = document.querySelector('button')!;
const bar = { current: document.querySelector('aside') };
const state = document.documentElement.dataset;
const rect = control.getBoundingClientRect.bind(control);
control.getBoundingClientRect = () => {
  state.measured = 'yes';
  return rect();
};
control.onclick = () => {
  state.activated = 'yes';
};

// An earlier listener dirties layout. Reading the button now would force synchronous layout.
window.addEventListener(
  'pointerdown',
  () => {
    main.style.width = '301px';
  },
  true
);
main.onclick = () => {
  const outer = main.attachShadow({ mode: 'open' });
  const inner = outer.appendChild(document.createElement('div')).attachShadow({ mode: 'open' });
  inner.appendChild(document.createElement('dialog')).showModal();
};

function Pass() {
  useInertBarPresses(bar, false, true);
  return null;
}
render(<Pass />, document.body.appendChild(document.createElement('div')));
state.ready = '';
