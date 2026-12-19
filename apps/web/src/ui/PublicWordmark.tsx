import { useTranslation } from 'react-i18next';
import '../styles/brand.css';

/**
 * The booking pages' Guestit lettering (owner-supplied CMS typography, coral full stop). The booking pages keep
 * the restaurant's own style (BOOK-A, 19-12-2026); staff and admin use the guestit. one mark in Wordmark.tsx.
 * The lettering is the logo; screen readers hear one name from the locale files.
 */
export function PublicWordmark({ product }: { product?: 'book' }) {
  const { t } = useTranslation();
  return (
    <span className="guestit-brand" role="img" aria-label={product ? t('app.productName') : t('app.brand')}>
      <span className="guestit-wordmark" aria-hidden="true">
        guestit<span className="guestit-wordmark-dot">.</span>
      </span>
      {product ? (
        <span className="guestit-product" aria-hidden="true">
          {product}
        </span>
      ) : null}
    </span>
  );
}
