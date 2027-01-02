import { Card } from 'even-toolkit/web/card';
import { COMMAND_GROUPS } from '../../commands';

/**
 * The status screen's permanent reference of what each glasses screen responds to. Same
 * heading + <Card> idiom as WhatsNew.tsx, but never dismissed.
 */
export function Commands() {
  return (
    <Card padding="sm" className="mt-4">
      <h2 className="text-[13px] tracking-[-0.13px] text-text-dim mb-2">Commands</h2>
      <div className="space-y-3">
        {COMMAND_GROUPS.map((group) => (
          <section key={group.screen} aria-label={group.screen}>
            <h3 className="text-[13px] text-text-dim mb-1">{group.screen}</h3>
            <ul className="list-disc pl-4 space-y-1">
              {group.commands.map(({ gesture, effect }) => (
                <li key={gesture} className="text-[13px] text-text">
                  {`${gesture}: ${effect}`}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Card>
  );
}
