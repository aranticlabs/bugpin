import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { StarRating } from '@shared-ui/components/StarRating';
import type { Rating } from '@shared/ratings';

it('selects by keyboard and waits for explicit submission', async () => {
  const submit = vi.fn();
  const user = userEvent.setup();
  function RatingForm() {
    const [value, setValue] = useState<Rating>();
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit(value);
        }}
      >
        <StarRating
          label="Product rating"
          starLabel={(n) => n + ' of 5'}
          required
          value={value}
          onChange={setValue}
        />
        <button type="submit">Submit rating</button>
      </form>
    );
  }
  render(<RatingForm />);
  expect(screen.getByRole('group', { name: 'Product rating' })).toBeInTheDocument();
  expect(screen.getAllByRole('radio')).toHaveLength(5);
  await user.tab();
  await user.keyboard(' {ArrowRight}{ArrowRight}{Enter}');
  expect(screen.getByRole('radio', { name: '3 of 5' })).toBeChecked();
  expect(submit).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Submit rating' }));
  expect(submit).toHaveBeenCalledWith(3);
});
