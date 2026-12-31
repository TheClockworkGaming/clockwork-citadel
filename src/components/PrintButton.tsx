"use client";

export function PrintButton() {
  return (
    <button className="btn" style={{ marginLeft: 12 }} onClick={() => window.print()}>
      Print agreement
    </button>
  );
}
