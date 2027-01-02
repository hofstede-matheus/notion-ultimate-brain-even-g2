/**
 * What each glasses screen responds to, as listed by the status screen's Commands card
 * (screens/components/Commands.tsx). Static, because the phone does not know which glasses
 * screen is open.
 *
 * app.json's `description` (the Even Hub listing) carries the same lines — commands.test.tsx
 * fails if the two drift. The behaviour itself is specified in
 * docs/features/glasses/the-five-gestures.feature and the two action-menu.feature files.
 */
export interface CommandGroup {
  screen: string;
  commands: { gesture: string; effect: string }[];
}

export const COMMAND_GROUPS: CommandGroup[] = [
  {
    screen: 'Everywhere',
    commands: [
      { gesture: 'Tap', effect: 'choose what is highlighted' },
      { gesture: 'Swipe', effect: 'move the highlight or scroll' },
      { gesture: 'Double-tap', effect: 'go back, or close the app from the main menu' },
    ],
  },
  {
    screen: 'Lists',
    commands: [
      { gesture: 'Tap', effect: 'open the item' },
      { gesture: 'Hold', effect: 'does nothing' },
    ],
  },
  {
    screen: 'Task details',
    commands: [
      { gesture: 'Hold', effect: 'mark the task done, then confirm' },
      {
        gesture: 'Tap and hold',
        effect: 'open page, change due date, change project, mark as done or delete',
      },
    ],
  },
  {
    screen: 'Note details',
    commands: [
      { gesture: 'Hold', effect: 'does nothing' },
      { gesture: 'Tap and hold', effect: 'open page, change project or delete' },
    ],
  },
];
