"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

interface PilotLogoProps {
  className?: string;
  size?: number;
}

/**
 * Custom Horizon / Radar Pilot emblem for the QuotaPilot HUD Ribbon.
 */
export function PilotLogo({ className, size = 18 }: PilotLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn("shrink-0", className)}
    >
      {/* Outer radar horizon arc */}
      <path
        d="M4.2 14.5A8.5 8.5 0 0 1 19.8 14.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        opacity="0.9"
      />
      {/* Inner telemetry arc */}
      <path
        d="M7.4 14.5A5 5 0 0 1 16.6 14.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        opacity="0.45"
      />
      {/* Horizon baseline */}
      <path
        d="M3 16.5H21"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        opacity="0.7"
      />
      {/* Pilot telemetry vector needle */}
      <path
        d="M12 14.5L17.2 7.2"
        stroke="#22D3EE"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      {/* Radar core beacon */}
      <circle cx="12" cy="14.5" r="2" fill="currentColor" />
      <circle cx="17.5" cy="6.8" r="1.35" fill="#10B981" />
    </svg>
  );
}
