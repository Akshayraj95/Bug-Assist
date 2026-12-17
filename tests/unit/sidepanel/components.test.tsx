import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import ListEditor from '@/sidepanel/components/ListEditor';
import Combobox from '@/sidepanel/components/Combobox';

function Harness({ initial }: { initial: string[] }) {
  const [items, setItems] = useState(initial);
  return (
    <>
      <ListEditor label="Steps" numbered items={items} onChange={setItems} />
      <output data-testid="out">{JSON.stringify(items)}</output>
    </>
  );
}

describe('ListEditor (FR-17 reorderable steps)', () => {
  it('edits, reorders, adds and removes', () => {
    render(<Harness initial={['a', 'b']} />);
    fireEvent.change(screen.getByLabelText('Steps item 1'), { target: { value: 'A' } });
    fireEvent.click(screen.getByLabelText('Move item 2 up'));
    expect(screen.getByTestId('out').textContent).toBe('["b","A"]');
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByLabelText('Remove item 1'));
    expect(screen.getByTestId('out').textContent).toBe('["A",""]');
  });
});

describe('Combobox (FR-21 debounce + keyboard)', () => {
  it('debounces 400 ms and selects with keyboard', async () => {
    vi.useFakeTimers();
    const search = vi.fn(async (q: string) => [
      { id: '1', name: `${q}-one` },
      { id: '2', name: `${q}-two` },
    ]);
    const onSelect = vi.fn();
    render(
      <Combobox
        label="Assignee"
        value={null}
        getKey={(x) => x.id}
        getLabel={(x) => x.name}
        search={search}
        onSelect={onSelect}
        extraOptions={[{ label: 'Unassigned', onSelect: () => onSelect(null) }]}
      />,
    );
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    search.mockClear();
    fireEvent.change(input, { target: { value: 'a' } });
    fireEvent.change(input, { target: { value: 'an' } });
    await act(async () => void (await vi.advanceTimersByTimeAsync(399)));
    expect(search).not.toHaveBeenCalled();
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith('an');
    expect(screen.getByText('an-two')).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith({ id: '2', name: 'an-two' });
    vi.useRealTimers();
  });
});
