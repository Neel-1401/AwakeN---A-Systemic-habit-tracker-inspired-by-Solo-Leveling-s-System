import type { Range } from '../../../core/progress';

const RANGES: readonly { value: Range; label: string }[] = [
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
];

interface RangePickerProps {
  value: Range;
  onChange(range: Range): void;
}

export function RangePicker({ value, onChange }: RangePickerProps) {
  return (
    <div className="seg" role="group" aria-label="Time range">
      {RANGES.map((range) => (
        <button key={range.value} type="button" aria-pressed={range.value === value} onClick={() => onChange(range.value)}>
          {range.label}
        </button>
      ))}
    </div>
  );
}
