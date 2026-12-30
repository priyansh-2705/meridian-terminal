"use client";
import { useEffect, useRef } from "react";
import { money, num } from "../lib/types";
export function TickPrice({
  value,
  plain = false,
}: {
  value: number;
  plain?: boolean;
}) {
  const el = useRef<HTMLSpanElement>(null),
    previous = useRef(value);
  useEffect(() => {
    const old = previous.current;
    previous.current = value;
    if (
      value === old ||
      !el.current ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const anim = el.current.animate?.(
      [
        { backgroundColor: value > old ? "#12cc9150" : "#ff695650" },
        { backgroundColor: "transparent" },
      ],
      480,
    );
    return () => anim?.cancel();
  }, [value]);
  return (
    <span
      ref={el}
      style={{ fontVariantNumeric: "tabular-nums", borderRadius: 4 }}
    >
      {plain ? num(value) : money(value)}
    </span>
  );
}
