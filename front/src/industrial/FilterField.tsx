import { Search } from 'lucide-react';

function normal(text: string) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function matchesQuery(query: string, fields: (string | number | null | undefined)[]) {
  if (!query.trim()) return true;
  const text = normal(fields.join(' '));
  return normal(query.trim())
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export function FilterField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="dx-filter-field">
      <Search size={16} />
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onChange('');
        }}
      />
    </label>
  );
}
