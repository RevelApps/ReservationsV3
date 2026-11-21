import '../styles/brand.css';

/** Shared Guestit wordmark: owner-supplied CMS typography and coral full stop. */
export function Wordmark({ product }: { product?: string }) {
  const name = product ? `Guestit ${product.charAt(0).toUpperCase()}${product.slice(1)}` : 'Guestit';
  return (
    <span className="guestit-brand" role="img" aria-label={name}>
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
