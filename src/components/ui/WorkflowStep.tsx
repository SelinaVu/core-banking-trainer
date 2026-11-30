"use client";

import React from "react";
import { Check } from "lucide-react";

export type StepStatus = "done" | "active" | "upcoming";

export interface WorkflowStepItem {
  stepNumber: number;
  title: string;
  subtitle?: string;
  status: StepStatus;
}

interface WorkflowStepperProps {
  steps: WorkflowStepItem[];
  onStepClick?: (stepNumber: number) => void;
}

export function WorkflowStepper({ steps, onStepClick }: WorkflowStepperProps) {
  return (
    <div className="flex items-center gap-1.5 overflow-x-auto rounded-md border border-slate-200 bg-white px-3 py-2">
      {steps.map((step, index) => {
        const isLast = index === steps.length - 1;
        const clickable = Boolean(onStepClick);
        return (
          <React.Fragment key={step.stepNumber}>
            <button
              type="button"
              disabled={!clickable}
              onClick={() => onStepClick?.(step.stepNumber)}
              className={`flex shrink-0 items-center gap-2 rounded-[5px] px-2 py-1 text-left transition ${
                step.status === "active"
                  ? "bg-[#15489F]/10 ring-1 ring-[#15489F]/30"
                  : step.status === "done"
                    ? "bg-emerald-50/70 hover:bg-emerald-50"
                    : "hover:bg-slate-50"
              } ${clickable ? "cursor-pointer" : "cursor-default"}`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold ${
                  step.status === "done"
                    ? "bg-emerald-600 text-white"
                    : step.status === "active"
                      ? "bg-[#15489F] text-white"
                      : "border border-slate-300 bg-slate-100 text-slate-500"
                }`}
              >
                {step.status === "done" ? <Check className="h-3 w-3" /> : step.stepNumber}
              </span>
              <div className="leading-tight">
                <div
                  className={`text-xs font-semibold whitespace-nowrap ${
                    step.status === "active"
                      ? "text-[#0E326F]"
                      : step.status === "done"
                        ? "text-emerald-800"
                        : "text-slate-500"
                  }`}
                >
                  {step.title}
                </div>
                {step.subtitle && (
                  <div className="font-mono text-[10px] text-slate-400">{step.subtitle}</div>
                )}
              </div>
            </button>
            {!isLast && (
              <div
                className={`h-px min-w-4 flex-1 ${
                  step.status === "done" ? "bg-emerald-300" : "bg-slate-200"
                }`}
              />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}
