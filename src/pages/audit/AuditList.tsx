import { useCallback, useState } from "react";
import { useApi } from "../../api/ApiContext";
import { listAuditEntries, narrows } from "../../api/audit";
import type { AuditEntry, AuditFilters } from "../../api/audit";
import { ListFooter } from "../../components/ListFooter";
import { ProblemDisplay } from "../../components/ProblemDisplay";
import { StatusMessage } from "../../components/StatusMessage";
import { Time } from "../../components/Time";
import { usePagedList } from "../../lib/use-paged-list";
import { eventTitle } from "./wording";

const COLUMNS = 6;

const idOrNone = (id: string | null) => (id ? <code>{id}</code> : "None");

/** What does not fit the row: the ids to filter by, the hashes that chain the entry and the event's data. */
function EntryDetails({ entry }: { entry: AuditEntry }) {
  return (
    <dl className="details">
      <dt>Correlation id</dt>
      <dd>{idOrNone(entry.correlationId)}</dd>
      <dt>Caused by request</dt>
      <dd>{idOrNone(entry.causationId)}</dd>
      <dt>Event id</dt>
      <dd>
        <code>{entry.eventId}</code>
      </dd>
      <dt>Source</dt>
      <dd>
        <code>{entry.source}</code>
      </dd>
      <dt>Recorded</dt>
      <dd>
        <Time value={entry.recordedAt} />
      </dd>
      <dt>Hash</dt>
      <dd>
        <code>{entry.hash}</code>
      </dd>
      <dt>Hash of the entry before</dt>
      <dd>
        <code>{entry.prevHash}</code>
      </dd>
      <dt>Data</dt>
      <dd>
        <pre className="payload">{JSON.stringify(entry.payload, null, 2)}</pre>
      </dd>
    </dl>
  );
}

function EntryRow({ entry }: { entry: AuditEntry }) {
  const [open, setOpen] = useState(false);
  const detailsId = `audit-entry-${entry.seq}`;
  const title = eventTitle(entry.eventType);
  return (
    <>
      <tr>
        <td data-label="No.">{entry.seq}</td>
        <td data-label="When">
          <Time value={entry.occurredAt} />
        </td>
        <th scope="row">
          {title === entry.eventType ? (
            <code>{entry.eventType}</code>
          ) : (
            <>
              {title}{" "}
              <span className="cell-note">
                <code>{entry.eventType}</code>
              </span>
            </>
          )}
        </th>
        <td data-label="Subject">
          <code>{entry.subject}</code>
        </td>
        <td data-label="Actor">{idOrNone(entry.actor)}</td>
        <td>
          <button type="button" className="button button-quiet" aria-expanded={open} aria-controls={open ? detailsId : undefined} onClick={() => setOpen((shown) => !shown)}>
            Details <span className="sr-only">of entry {entry.seq}</span>
          </button>
        </td>
      </tr>
      {open ? (
        <tr className="row-note" id={detailsId}>
          <td colSpan={COLUMNS}>
            <EntryDetails entry={entry} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

/** The log for one set of filters, newest first. Other filters are another list: the page gives it a new key. */
export function AuditList({ filters }: { filters: AuditFilters }) {
  const api = useApi();
  const fetchPage = useCallback((cursor: string | null, signal: AbortSignal) => listAuditEntries(api, filters, cursor, signal), [api, filters]);
  const list = usePagedList(fetchPage);

  if (list.phase === "loading") return <StatusMessage>Loading the entries...</StatusMessage>;
  if (list.phase === "error") {
    return (
      <>
        <ProblemDisplay error={list.error} heading="Could not load the audit log" />
        <button type="button" className="button button-quiet" onClick={list.reload}>
          Try again
        </button>
      </>
    );
  }
  if (list.items.length === 0) {
    return (
      <div className="empty">
        <p>{narrows(filters) ? "No entry matches the filter." : "Nothing is recorded yet. Entries appear as members join, markets open and credits move."}</p>
      </div>
    );
  }
  return (
    <>
      <div className="table-wrap">
        <table>
          <caption className="sr-only">Audit log, newest first</caption>
          <thead>
            <tr>
              <th scope="col">No.</th>
              <th scope="col">When</th>
              <th scope="col">Event</th>
              <th scope="col">Subject</th>
              <th scope="col">Actor</th>
              <th scope="col">More</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((entry) => (
              <EntryRow key={entry.seq} entry={entry} />
            ))}
          </tbody>
        </table>
      </div>
      <ListFooter list={list} what="older entries" />
    </>
  );
}
