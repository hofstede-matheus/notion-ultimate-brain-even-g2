// @vitest-environment jsdom
/**
 * The status screen's permanent Commands card, and the Even Hub listing (app.json's
 * `description`) that carries the same text.
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import appJson from '../../../app.json';
import { COMMAND_GROUPS } from '../../web/commands';
import { UiStateProvider } from '../../web/providers/UiStateProvider';
import { StatusScreen } from '../../web/screens/StatusScreen';

const EXPECTED: [string, string[]][] = [
  [
    'Everywhere',
    [
      'Tap: choose what is highlighted',
      'Swipe: move the highlight or scroll',
      'Double-tap: go back, or close the app from the main menu',
    ],
  ],
  ['Lists', ['Tap: open the item', 'Hold: does nothing']],
  [
    'Task details',
    [
      'Hold: mark the task done, then confirm',
      'Tap and hold: open page, change due date, change project, mark as done or delete',
    ],
  ],
  ['Note details', ['Hold: does nothing', 'Tap and hold: open page, change project or delete']],
];

function renderStatusScreen() {
  return render(
    <UiStateProvider>
      <StatusScreen />
    </UiStateProvider>,
  );
}

function expectAllCommands() {
  expect(screen.getByRole('heading', { name: 'Commands' })).toBeInTheDocument();
  for (const [name, commands] of EXPECTED) {
    const items = within(screen.getByRole('region', { name })).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual(commands);
  }
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('StatusScreen — Commands card', () => {
  it('lists the commands of each glasses screen', () => {
    renderStatusScreen();
    expectAllCommands();
  });

  it("sits below What's new and stays when that card is dismissed", async () => {
    const user = userEvent.setup();
    renderStatusScreen();
    const whatsNew = await screen.findByText("What's new");
    const commands = screen.getByRole('heading', { name: 'Commands' });
    expect(whatsNew.compareDocumentPosition(commands)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    await user.click(screen.getByRole('button', { name: 'Got it' }));

    expect(screen.queryByText("What's new")).not.toBeInTheDocument();
    expectAllCommands();
  });
});

describe('Even Hub listing', () => {
  it('lists the same commands as the card, under the same screens', () => {
    const list = COMMAND_GROUPS.map(({ screen: name, commands }) =>
      [name, ...commands.map((c) => `- ${c.gesture}: ${c.effect}`)].join('\n'),
    ).join('\n\n');
    expect(appJson.description.endsWith(`\n\n${list}`)).toBe(true);
  });

  it('fits the limit `evenhub pack` enforces on app.json (1024, below the portal’s 2000)', () => {
    expect(appJson.description.length).toBeLessThanOrEqual(1024);
  });
});
