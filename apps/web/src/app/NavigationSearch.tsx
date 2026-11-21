import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Icon } from '../ui/Icon';
import { groupItems, type NavigationGroup } from './workspace-navigation';

/** Searches only this user's permitted pages. No guest data or cross-location API search. */
export function NavigationSearch({ groups, onNavigate }: { groups: NavigationGroup[]; onNavigate: () => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);
  const term = query.trim().toLocaleLowerCase();
  const matches = groups
    .flatMap((group) => groupItems(group).map((item) => ({ ...item, group: group.label })))
    .filter((item) => `${item.group} ${item.label}`.toLocaleLowerCase().includes(term));
  const visible = open && term.length > 0;
  const close = () => {
    setOpen(false);
    setQuery('');
  };
  return (
    <div
      className="cms-search"
      role="search"
      aria-label={t('shell.search.label')}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          close();
          input.current?.focus();
        }
      }}
    >
      <Icon name="search" />
      <input
        ref={input}
        type="search"
        value={query}
        aria-label={t('shell.search.label')}
        placeholder={t('shell.search.placeholder')}
        autoComplete="off"
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(event) => {
          if (visible && (event.key === 'ArrowDown' || event.key === 'Enter')) {
            event.preventDefault();
            results.current?.querySelector('a')?.focus();
          }
        }}
      />
      {visible ? (
        <div className="cms-search-results">
          <p role="status">{t('shell.search.results', { count: matches.length })}</p>
          <ul ref={results} aria-label={t('shell.search.label')}>
            {matches.map((item) => (
              <li key={item.to}>
                <Link
                  to={item.to}
                  onClick={() => {
                    close();
                    onNavigate();
                  }}
                >
                  <span>{item.label}</span>
                  <small>{item.group}</small>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
