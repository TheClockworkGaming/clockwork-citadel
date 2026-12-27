"use client";

import { useEffect, useRef } from "react";
import JsBarcode from "jsbarcode";

export function Barcode({ value }: { value: string }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    JsBarcode(ref.current, value, {
      format: "CODE128",
      displayValue: true,
      fontSize: 8,
      height: 22,
      margin: 0,
      width: 0.85,
      background: "#ffffff",
      lineColor: "#000000",
    });
  }, [value]);
  return <svg ref={ref} aria-label={`Barcode ${value}`} />;
}
