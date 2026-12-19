import { render } from 'preact';
import { WidgetLauncherButton } from '../../src/components/WidgetLauncherButton';
import { defaultConfig, type WidgetConfig } from '../../src/config';
import { setLocale } from '../../src/i18n';
import { adoptStylesheet } from '../../src/lib/adopt-stylesheet';
import styles from '../../src/styles/main.css?inline';

const shadow = document.body
  .appendChild(document.createElement('div'))
  .attachShadow({ mode: 'open' });
adoptStylesheet(shadow, styles);
const root = shadow.appendChild(document.createElement('div'));
root.id = 'bugpin-root';
const after = document.body.appendChild(document.createElement('button'));
after.textContent = 'Next';
const select = (name: string) => {
  document.documentElement.dataset.selected = name;
};
function mount(position: WidgetConfig['position']) {
  render(
    <WidgetLauncherButton
      {...defaultConfig}
      position={position}
      buttonShape={position.startsWith('top') ? 'rectangle' : 'round'}
      enableQuickActions
      onClick={() => select('report')}
      onScreenshot={() => select('screenshot')}
      onLiveAnnotation={() => select('live')}
      onRecording={() => select('recording')}
    />,
    root
  );
}

setLocale('fr');
mount('bottom-right');
Object.assign(window, { mountLauncher: mount });
document.documentElement.dataset.ready = 'true';
