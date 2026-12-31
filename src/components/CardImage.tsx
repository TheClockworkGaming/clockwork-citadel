"use client";

import { useState } from "react";

export function CardImage({
  src,
  alt,
  large = false,
}: {
  src: string;
  alt: string;
  large?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (failed || !src) {
    return (
      <span className={large ? "card-art large card-art-fallback" : "card-art card-art-fallback"} role="img" aria-label={alt}>
        {alt.slice(0, 18)}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={large ? "card-art large" : "card-art"}
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}
