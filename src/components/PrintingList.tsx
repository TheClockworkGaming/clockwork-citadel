"use client";

import { CardImage } from "@/components/CardImage";
import { formatMoney } from "@/lib/money";
import { cardImageSrc, defaultFinish, finishLabel, type PrintingGroup } from "@/lib/printings";

export function PrintingList({
  groups,
  onOpen,
}: {
  groups: PrintingGroup[];
  onOpen: (group: PrintingGroup) => void;
}) {
  return (
    <div>
      {groups.map((group) => {
        const low = defaultFinish(group).market;
        return (
          <button key={group.key} className="printing-row" onClick={() => onOpen(group)}>
            <CardImage src={cardImageSrc(group)} alt={`${group.name} ${group.setName}`} />
            <div className="printing-copy">
              <span className="badge">{group.prefix}</span>
              <strong>
                {group.name}
              </strong>
              <div className="muted">
                {group.setName} #{group.number || "—"}
              </div>
              <div className="muted">
                {group.finishes.length} finish{group.finishes.length === 1 ? "" : "es"} ·{" "}
                {group.finishes.map((finish) => finishLabel(group.prefix, finish.finish)).join(" / ")}
              </div>
            </div>
            <div className="money">{formatMoney(low)}</div>
          </button>
        );
      })}
    </div>
  );
}
