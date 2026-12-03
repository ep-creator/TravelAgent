"use client";
/* eslint-disable @next/next/no-img-element */

import { useState } from "react";

/** Foto externa dinâmica (Google Hotels/Maps ou Wikipedia) com degradação silenciosa caso falhe ou não exista. */
export function PlacePhoto({
  src,
  alt,
  className = "",
  width = 320,
  height = 240,
}: {
  src?: string;
  alt: string;
  className?: string;
  width?: number;
  height?: number;
}) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) return null;
  return (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
      className={className}
    />
  );
}
