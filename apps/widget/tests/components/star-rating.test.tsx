import { expect, it } from 'bun:test';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { useState } from 'preact/hooks';
import type { Rating } from '@shared/ratings';
import { StarRating } from '../../src/components/StarRating';
import { installDom } from '../helpers/dom';

it('selects and clears labelled stars inside a shadow root without submitting', () => {
  const restore = installDom();
  const root = document.body
    .attachShadow({ mode: 'open' })
    .appendChild(document.createElement('div'));
  let submitted = false;
  function Form() {
    const [value, setValue] = useState<Rating>();
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submitted = true;
        }}
      >
        <StarRating
          value={value}
          onChange={setValue}
          label="Rating"
          starLabel={(n) => n + ' of 5'}
          clearLabel="Clear"
        />
        <button type="submit">Submit rating</button>
      </form>
    );
  }
  try {
    act(() => render(<Form />, root));
    const radios = root.querySelectorAll<HTMLInputElement>('input[type=radio]');
    expect(radios.length).toBe(5);
    expect(root.querySelector('legend')?.textContent).toBe('Rating');
    expect(radios[0].getAttribute('aria-label')).toBe('1 of 5');
    act(() => radios[0].click());
    expect(radios[0].checked).toBe(true);
    expect(
      radios[0].dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      )
    ).toBe(false);
    act(() => root.querySelector<HTMLButtonElement>('button[type=button]')!.click());
    expect(root.querySelector(':checked')).toBeNull();
    expect(submitted).toBe(false);
  } finally {
    render(null, root);
    restore();
  }
});
