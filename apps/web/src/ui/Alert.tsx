import type { ReactNode } from 'react';

/** An inline message. Errors are announced at once (role=alert), notices politely (role=status). */
export function Alert({ tone, children }: { tone: 'error' | 'info' | 'success'; children: ReactNode }) {
  return (
    <div className={`alert alert-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  );
}
