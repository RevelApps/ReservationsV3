import { useTranslation } from 'react-i18next';
import { GuestitMark, ModuleName } from '../../vendor/guestit-one/react/GuestitMark';
import '../styles/brand.css';

/**
 * guestit. one (OS-002): the original wordmark SVG on its true ratio, with the module name beside it; never lettering.
 * Below 128 px the package switches to the bow by itself. Screen readers hear one name from the locale files.
 */
export function Wordmark({
  product,
  background = 'light',
  width = 132,
}: {
  product?: 'book';
  background?: 'light' | 'dark';
  width?: number;
}) {
  const { t } = useTranslation();
  return (
    <span className="guestit-brand" role="img" aria-label={product ? t('app.productName') : t('app.brand')}>
      <GuestitMark className="guestit-mark" width={width} background={background} label="" />
      {product ? <ModuleName className="guestit-module" name="Book" /> : null}
    </span>
  );
}
