import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { useId, useState } from "react";

/** 深色背景上的粒子色板，依次为紫、淡紫、蓝、青、金、朱红、品红、白。 */
export const particlePalette = [
  "#8052ff",
  "#b19aff",
  "#538bff",
  "#23c9af",
  "#ffb829",
  "#ff804a",
  "#ff52a2",
  "#ffffff",
] as const;

export function Panel({
  children,
  className = "",
  compact,
  ...props
}: ComponentPropsWithoutRef<"section"> & { compact?: boolean }) {
  return (
    <section
      className={`${compact ? "ui-panel" : "panel"} ${className}`}
      {...props}
    >
      {children}
    </section>
  );
}

export function Button({
  variant = "plain",
  className = "",
  ...props
}: ComponentPropsWithoutRef<"button"> & {
  variant?: "plain" | "outline" | "primary";
}) {
  return (
    <button
      type="button"
      className={`ui-button ${className}`}
      data-variant={variant}
      {...props}
    />
  );
}

export function Tabs<T extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: { id: T; label: ReactNode; content: ReactNode; disabled?: boolean }[];
  value: T;
  onChange: (id: T) => void;
}) {
  const prefix = useId();
  const available = items.filter((item) => !item.disabled);
  return (
    <>
      <div role="tablist" aria-label={label} className="ui-tabs">
        {items.map((item) => (
          <Button
            key={item.id}
            id={`${prefix}-tab-${item.id}`}
            role="tab"
            aria-selected={value === item.id}
            aria-controls={`${prefix}-panel-${item.id}`}
            tabIndex={value === item.id ? 0 : -1}
            disabled={item.disabled}
            onClick={() => onChange(item.id)}
            onKeyDown={(event) => {
              const current = available.indexOf(item);
              let next: number;
              switch (event.key) {
                case "ArrowRight":
                  next = (current + 1) % available.length;
                  break;
                case "ArrowLeft":
                  next = (current + available.length - 1) % available.length;
                  break;
                case "Home":
                  next = 0;
                  break;
                case "End":
                  next = available.length - 1;
                  break;
                default:
                  return;
              }
              event.preventDefault();
              const id = available[next].id;
              onChange(id);
              document.getElementById(`${prefix}-tab-${id}`)?.focus();
            }}
          >
            {item.label}
          </Button>
        ))}
      </div>
      {items.map((item) => (
        <div
          role="tabpanel"
          key={item.id}
          id={`${prefix}-panel-${item.id}`}
          aria-labelledby={`${prefix}-tab-${item.id}`}
          hidden={value !== item.id}
        >
          {item.content}
        </div>
      ))}
    </>
  );
}

export function TextInput(props: ComponentPropsWithoutRef<"input">) {
  return <input className="ui-entry" {...props} />;
}

export function TextArea(props: ComponentPropsWithoutRef<"textarea">) {
  return <textarea className="ui-entry" {...props} />;
}

export function Select({
  className = "",
  ...props
}: ComponentPropsWithoutRef<"select">) {
  return <select className={`ui-select ${className}`} {...props} />;
}

export function Switch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="ui-switch">
      {label}
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
    </label>
  );
}

type FieldProps = {
  id?: string;
  label: string;
  value: string;
  type: "text" | "number";
  unit?: ReactNode;
  min?: number;
  max?: number;
  step?: number | "any";
  pattern?: string;
  onCommit: (next: string) => void;
};

// 连续输入时保留草稿。失焦或回车提交一次，Esc 放弃当前输入。
function Field({ label, value, unit, onCommit, ...props }: FieldProps) {
  const [draft, setDraft] = useState<string>();
  return (
    <span className="ui-field">
      <input
        {...props}
        aria-label={label}
        value={draft ?? value}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={(event) => {
          const input = event.currentTarget;
          setDraft(undefined);
          if (input.value && input.validity.valid && input.value !== value)
            onCommit(input.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            if (event.currentTarget.reportValidity())
              event.currentTarget.blur();
          }
          if (event.key === "Escape") {
            event.currentTarget.value = value;
            event.currentTarget.blur();
          }
        }}
      />
      {unit && <span>{unit}</span>}
    </span>
  );
}

export function NumberField({
  label,
  value,
  onCommit,
  step = "any",
  ...props
}: Pick<FieldProps, "min" | "max" | "step" | "unit" | "label"> & {
  value: number;
  onCommit: (next: number) => void;
}) {
  const id = useId();
  return (
    <label className="ui-number" htmlFor={id}>
      <span>{label}</span>
      <Field
        id={id}
        label={label}
        type="number"
        step={step}
        value={String(value)}
        {...props}
        onCommit={(next) => {
          if (Number(next) !== value) onCommit(Number(next));
        }}
      />
    </label>
  );
}

export function ColorField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: string;
  onCommit: (hex: string) => void;
}) {
  function commit(next: string) {
    const hex = next.toUpperCase();
    if (hex !== value) onCommit(hex);
  }
  return (
    <div className="ui-color">
      <input
        type="color"
        aria-label={`选取${label}`}
        title={`选取${label}`}
        key={value}
        defaultValue={value}
        ref={(input) => {
          if (!input) return;
          const change = () => commit(input.value);
          input.addEventListener("change", change);
          return () => input.removeEventListener("change", change);
        }}
      />
      <span title={label}>{label}</span>
      <Field
        type="text"
        label={`${label}色值`}
        value={value}
        pattern="#[a-fA-F0-9]{6}"
        onCommit={commit}
      />
    </div>
  );
}

export const colorSets = [
  { name: "松烟", colors: ["#F7F5ED", "#233D39", "#B95C3E", "#AF985F"] },
  { name: "朱砂", colors: ["#F6E6CB", "#A33824", "#263F3C", "#C49F60"] },
  { name: "靛青", colors: ["#E3E9EE", "#2C486F", "#AB7B50", "#7E958D"] },
  { name: "秋香", colors: ["#FFF2CB", "#89642A", "#355E56", "#A75035"] },
];
