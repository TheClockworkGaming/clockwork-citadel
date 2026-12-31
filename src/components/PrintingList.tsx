"use client";

import { CardImage } from "@/components/CardImage";
import { formatMoney } from "@/lib/money";
import { cardImageSrc, type PrintingGroup } from "@/lib/printings";

function marketLabel(group: PrintingGroup): string {
  const markets = group.finishes.map((finish) => finish.market).filter((value) => Number.isFinite(value));
  if (!markets.length) return formatMoney(0);
  const min = Math.min(...markets);
  const max = Math.max(...markets);
  return min === max ? formatMoney(min) : `${formatMoney(min)}–${formatMoney(max)}`;
}

export function PrintingList({
  groups,
  onOpen,
  highlight = -1,
}: {
  groups: PrintingGroup[];
  onOpen: (group: PrintingGroup) => void;
  highlight?: number;
}) {
  return (
    <div className="card-gallery">
      {groups.map((group, index) => (
        <button key={group.key} className={`gallery-card ${highlight === index ? "active" : ""}`} onClick={() => onOpen(group)}>
          <CardImage src={cardImageSrc(group)} alt={`${group.name} ${group.setName}`} />
          <strong>{group.name}</strong>
          <span className="gallery-meta">
            {group.setName || group.setCode} #{group.number || "—"}
          </span>
          <span className="money gallery-price">{marketLabel(group)}</span>
        </button>
      ))}
    </div>
  );
}
