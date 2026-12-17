interface OwnedElsewhereProps {
  title: string;
  /** What the page will show, for its users, e.g. "Price history and charts of the markets". */
  coming: string;
}

/**
 * Stands in for a page that comes with its services. The route, its menu entry and its access rule already exist in
 * routes/route-table.tsx; the real page only replaces the element there.
 */
export function OwnedElsewherePage({ title, coming }: OwnedElsewhereProps) {
  return (
    <section>
      <h1>{title}</h1>
      <div className="placeholder">
        <p>
          <strong>Coming soon.</strong> {coming} will be here.
        </p>
      </div>
    </section>
  );
}
