"use client";

import { useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

function getPrintRoot(): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const existing = document.getElementById("print-root");
  if (existing) return existing;
  const root = document.createElement("div");
  root.id = "print-root";
  document.body.appendChild(root);
  return root;
}

export function PrintPortal({ children }: { children: ReactNode }) {
  const [root, setRoot] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    setRoot(getPrintRoot());
  }, []);

  if (!root) return null;
  return createPortal(children, root);
}
