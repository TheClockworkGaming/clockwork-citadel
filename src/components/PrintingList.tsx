"use client";

import { CardImage } from "@/components/CardImage";
import { formatMoney } from "@/lib/money";
import { cardImageSrc, defaultFinish, type PrintingGroup } from "@/lib/printings";
import { GAMES } from "@/lib/types";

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
      {groups.map((group) => {
        const finish = defaultFinish(group);
        return (
          <button key={group.key} className={`gallery-card ${highlight === groups.indexOf(group) ? "active" : ""}`} onClick={() => onOpen(group)}>
            <span className="badge">{group.prefix}</span>
            <CardImage src={cardImageSrc(group)} alt={`${group.name} ${group.setName}`} />
            <strong>{group.name}</strong>
            <span className="gallery-meta">
              {GAMES[group.prefix].name} · {group.setName || group.setCode} #{group.number || "—"}
            </span>
            <span className="money gallery-price">{formatMoney(finish.market)}</span>
          </button>
        );
      })}
    </div>
  );
}
