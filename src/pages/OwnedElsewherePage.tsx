interface OwnedElsewhereProps {
  title: string;
  /** The services behind the page, in words, e.g. "markets and market-data". */
  services: string;
}

/**
 * Stands in for a page that comes with its services. The route, its menu entry and its access rule already exist in
 * routes/route-table.tsx; the real page only replaces the element there.
 */
export function OwnedElsewherePage({ title, services }: OwnedElsewhereProps) {
  return (
    <section>
      <h1>{title}</h1>
      <div className="placeholder" data-placeholder={services}>
        <p>
          <strong>Placeholder.</strong> This page belongs to the {services} service and arrives with it.
        </p>
        <p>Its address, menu entry and access rule are in place already.</p>
      </div>
    </section>
  );
}
