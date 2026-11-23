import { useTranslation } from 'react-i18next';
import '../styles/brand.css';

/**
 * Shared Guestit wordmark: owner-supplied CMS typography and coral full stop.
 * The lettering is the logo; screen readers hear one name from the locale files.
 */
export function Wordmark({ product }: { product?: 'reservations' }) {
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
