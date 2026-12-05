import { Select } from 'even-toolkit/web/select';
import type { ComponentProps } from 'react';

type LabeledSelectProps = ComponentProps<typeof Select> & { label: string };

/**
 * even-toolkit's `Select` with a visible label that screen readers announce.
 *
 * `Select` renders an id-less `<button>` trigger and takes no `id` prop, so a sibling
 * `<label htmlFor>` points at nothing and the dropdown is announced without a name. Wrapping
 * it in the `<label>` associates the two implicitly: the trigger is the label's first
 * labelable descendant, so it gets the label text as its accessible name.
 */
export function LabeledSelect({ label, ...selectProps }: LabeledSelectProps) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is Select's <button> trigger, which Biome can't see through the component.
    <label className="block">
      <span className="text-[13px] tracking-[-0.13px] text-text-dim mb-1 block">{label}</span>
      <Select {...selectProps} />
    </label>
  );
}
