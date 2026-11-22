import { Button, Theme } from "@radix-ui/themes";
import type { ComponentProps, ReactNode } from "react";
export function Btn({
  children,
  primary = false,
  ...p
}: ComponentProps<typeof Button> & { primary?: boolean; children: ReactNode }) {
  return (
    <Button
      type="button"
      variant={primary ? "solid" : "soft"}
      {...p}
      className={(primary ? "primary " : "") + (p.className || "")}
    >
      {children}
    </Button>
  );
}
export function Shell({ children }: { children: ReactNode }) {
  return (
    <Theme
      appearance="dark"
      accentColor="gold"
      grayColor="slate"
      radius="small"
    >
      {children}
    </Theme>
  );
}
export function Wordmark() {
  return <img className="wordmark-image" src="/wordmark.svg" alt="orunara." />;
}
export const signed = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}R`;
export function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  return (
    <label className="field">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((v) => (
          <option key={v} value={v}>
            {v || "Any"}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Numeric({
  label,
  value,
  step,
  onChange,
}: {
  label: string;
  value: number;
  step: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="field">
      {label}
      <input
        type="number"
        key={Number(value.toFixed(6))}
        step={step}
        defaultValue={Number(value.toFixed(6))}
        onBlur={(e) => {
          if (
            e.target.value !== "" &&
            Number.isFinite(e.target.valueAsNumber) &&
            Math.abs(e.target.valueAsNumber - value) > 1e-7
          )
            onChange(e.target.valueAsNumber);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </label>
  );
}
