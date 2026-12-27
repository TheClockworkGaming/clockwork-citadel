"use client";

import { CardImage } from "@/components/CardImage";
import { formatMoney } from "@/lib/money";
import { cardImageSrc, defaultFinish, type PrintingGroup } from "@/lib/printings";
import { GAMES } from "@/lib/types";

export function PrintingList({
  groups,
  onOpen,
}: {
  groups: PrintingGroup[];
  onOpen: (group: PrintingGroup) => void;
}) {
  return (
    <div className="card-gallery">
      {groups.map((group) => {
        const finish = defaultFinish(group);
        return (
          <button key={group.key} className="gallery-card" onClick={() => onOpen(group)}>
            <CardImage src={cardImageSrc(group)} alt={`${group.name} ${group.setName}`} />
            <strong>{group.name}</strong>
            <span className="gallery-meta">
              {GAMES[group.prefix].name} · {group.setCode || group.setName} #{group.number || "—"}
            </span>
            <span className="money gallery-price">{formatMoney(finish.market)}</span>
          </button>
        );
      })}
    </div>
  );
}
