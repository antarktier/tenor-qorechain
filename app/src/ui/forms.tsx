import { useCallback, useId, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { message } from "../state";

export function Field({
  label,
  hint,
  error,
  suffix,
  ...input
}: {
  label: string;
  hint?: ReactNode;
  error?: string;
  suffix?: string;
} & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="field-input">
        <input
          id={id}
          className="input-control"
          aria-invalid={error ? true : undefined}
          aria-describedby={
            [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") ||
            undefined
          }
          autoComplete="off"
          spellCheck={false}
          {...input}
        />
        {suffix && <span className="field-suffix">{suffix}</span>}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="field-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}

export function Facts({ items, label }: { items: [ReactNode, ReactNode][]; label?: string }) {
  return (
    <dl className="facts" aria-label={label}>
      {items.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface ActionState {
  busy: boolean;
  status?: string;
  error?: string;
  run: (pending: string, done: string, fn: () => Promise<unknown>) => Promise<boolean>;
  clear: () => void;
}

/** One in-flight action with a visible pending, success or error message (Nielsen #1, #9). */
export function useAction(): ActionState {
  const [state, setState] = useState<{ busy: boolean; status?: string; error?: string }>({
    busy: false,
  });
  const run = useCallback(async (pending: string, done: string, fn: () => Promise<unknown>) => {
    setState({ busy: true, status: pending });
    try {
      await fn();
      setState({ busy: false, status: done });
      return true;
    } catch (error) {
      setState({ busy: false, error: message(error) });
      return false;
    }
  }, []);
  return { ...state, run, clear: useCallback(() => setState({ busy: false }), []) };
}

export function ActionStatus({ action }: { action: ActionState }) {
  if (action.error)
    return (
      <p className="action-status error" role="alert">
        {action.error}
      </p>
    );
  return (
    <p className="action-status" role="status">
      {action.status ?? ""}
    </p>
  );
}
