"use client";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cva } from "class-variance-authority";
import { clsx } from "clsx";
import type { ComponentProps } from "react";
import { twMerge } from "tailwind-merge";

const track = cva(
  "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:outline-2 disabled:cursor-default disabled:opacity-50",
  {
    variants: {
      tone: { terminal: "bg-[#374044] data-[state=checked]:bg-[#77e6b7]" },
    },
    defaultVariants: { tone: "terminal" },
  },
);
export function Switch({
  className,
  ...props
}: ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={twMerge(clsx(track(), className))}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-4 translate-x-px rounded-full bg-white transition-transform data-[state=checked]:translate-x-4 data-[state=checked]:bg-[#153328]"
      />
    </SwitchPrimitive.Root>
  );
}
