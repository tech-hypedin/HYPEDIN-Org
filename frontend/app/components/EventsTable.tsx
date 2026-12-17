"use client";

import { useRouter } from "next/navigation";
import { formatDate } from "../lib/format";
import type { CampaignEvent } from "../lib/types";
import { EventStatusBadge, NocBadge } from "./Badges";
import { cardClass, tableCell, tableHead } from "./ui";

// The event drill-down list, used on the Events page and inside a campaign
export default function EventsTable({
  events,
  showCampaign = false,
  dimmed = false,
}: {
  events: CampaignEvent[];
  showCampaign?: boolean;
  dimmed?: boolean;
}) {
  const router = useRouter();

  return (
    <div className={`${cardClass} overflow-x-auto ${dimmed ? "opacity-60" : ""}`}>
      <table className="w-full min-w-[900px]">
        <thead className="border-b border-line">
          <tr>
            <th className={tableHead}>Location</th>
            {showCampaign && <th className={tableHead}>Campaign</th>}
            <th className={tableHead}>Date</th>
            <th className={tableHead}>Status</th>
            <th className={tableHead}>NOC</th>
            <th className={tableHead}>Count</th>
            <th className={tableHead}>Checklist</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr
              key={e._id}
              onClick={() => router.push(`/events/${e._id}`)}
              className="cursor-pointer border-b border-line/60 transition last:border-0 hover:bg-raised"
            >
              <td className={tableCell}>
                <p className="font-semibold">{e.campus.name}</p>
                <p className="text-xs text-muted">
                  <span className="tabular font-semibold text-brand-bright">{e.code}</span> • {e.venue}
                </p>
              </td>
              {showCampaign && (
                <td className={tableCell}>
                  <p className="font-semibold">{e.campaign.name}</p>
                  <p className="text-xs text-muted">{e.campaign.brand}</p>
                </td>
              )}
              <td className={`${tableCell} tabular`}>
                <p>{formatDate(e.date)}</p>
                <p className="text-xs text-muted">
                  {e.reportTime}
                  {e.endTime ? ` – ${e.endTime}` : ""}
                </p>
              </td>
              <td className={tableCell}>
                <EventStatusBadge status={e.status} />
              </td>
              <td className={tableCell}>
                <NocBadge status={e.nocStatus} />
              </td>
              <td className={`${tableCell} tabular`}>
                <p className="font-semibold">
                  {e.metricCount.toLocaleString("en-IN")}
                  {e.metricTarget ? <span className="font-normal text-muted"> / {e.metricTarget.toLocaleString("en-IN")}</span> : null}
                </p>
                <p className="text-xs text-muted">{e.metricType}</p>
              </td>
              <td className={`${tableCell} tabular text-muted`}>
                {e.checklistDone}/{e.checklist.length}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
