"use client";

export function CardImage({
  src,
  alt,
  large = false,
}: {
  src: string;
  alt: string;
  large?: boolean;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={large ? "card-art large" : "card-art"}
      src={src}
      alt={alt}
      loading="lazy"
    />
  );
}
