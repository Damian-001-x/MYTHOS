import { useState, type FormEvent } from 'react';
import { appendDateCondition } from '../lib/date-search';

/** Adds reviewable UTC-day conditions to the normal, savable search text. */
export function DateSearchBuilder({ query, onChange }: { query: string; onChange: (query: string) => void }) {
  const [field, setField] = useState<'created' | 'updated'>('created');
  const [comparison, setComparison] = useState<'=' | '<' | '<=' | '>' | '>='>('>=');
  const [day, setDay] = useState('');
  const [message, setMessage] = useState<{ text: string; error: boolean; query: string } | null>(null);

  function add(event: FormEvent) {
    event.preventDefault();
    const result = appendDateCondition(query, field, comparison, day);
    if (!result.ok) {
      setMessage({ error: true, text: result.message, query });
      return;
    }
    onChange(result.query);
    setMessage({
      error: false,
      text: 'Date condition added to the search. Save a view to keep it.',
      query: result.query,
    });
  }

  return (
    <form className="date-search-builder" onSubmit={add}>
      <fieldset>
        <legend>Add a date condition</legend>
        <p>
          Dates use UTC calendar days, not fictional event dates. A literal search is kept as a quoted text
          condition.
        </p>
        <div className="date-search-fields">
          <label className="field">
            <span>Date field</span>
            <select
              value={field}
              onChange={(event) => {
                setField(event.target.value as typeof field);
                setMessage(null);
              }}
            >
              <option value="created">Created</option>
              <option value="updated">Last edited</option>
            </select>
          </label>
          <label className="field">
            <span>Date comparison</span>
            <select
              value={comparison}
              onChange={(event) => {
                setComparison(event.target.value as typeof comparison);
                setMessage(null);
              }}
            >
              <option value="=">On</option>
              <option value="<">Before</option>
              <option value="<=">On or before</option>
              <option value=">">After</option>
              <option value=">=">On or after</option>
            </select>
          </label>
          <label className="field">
            <span>UTC date</span>
            <input
              type="date"
              min="0001-01-01"
              max="9999-12-31"
              value={day}
              onChange={(event) => {
                setDay(event.target.value);
                setMessage(null);
              }}
            />
          </label>
        </div>
        <button type="submit" className="button button-subtle">
          Add date to search
        </button>
        {message?.query === query && (
          <p
            className={message.error ? 'advanced-search-error' : 'date-search-message'}
            role={message.error ? 'alert' : 'status'}
          >
            {message.text}
          </p>
        )}
      </fieldset>
    </form>
  );
}
