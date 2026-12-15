'use client';
import { useEffect, useRef, useState } from 'react';
import { Button } from './button';
import { Field } from './field';

/*
 * The app's own question box. The browser's confirm / prompt / alert boxes are not used anywhere: call `confirmAction` or `ask`.
 * <DialogHost /> is mounted once, in the root layout.
 */
export interface DialogField { name: string; label: string; value?: string; optional?: boolean; inputMode?: 'text' | 'decimal'; pattern?: string; minLength?: number; maxLength?: number; options?: { value: string; label: string }[] }
export interface DialogOptions { title?: string; message?: string; fields?: DialogField[]; confirm?: string; danger?: boolean }
export interface DialogLabels { title: string; confirm: string; close: string }
type Answer = Record<string, string> | null;
type Open = DialogOptions & { key: number; done: (a: Answer) => void };

let show: ((o: DialogOptions) => Promise<Answer>) | null = null;

/** Resolves with what was typed (an empty object when there are no fields), or null when the person closes the box. */
export const ask = (o: DialogOptions): Promise<Answer> => (show ? show(o) : Promise.resolve(null));
/** A yes-or-no question: true only when the person presses the confirm button. */
export const confirmAction = async (message: string, o: Omit<DialogOptions, 'message' | 'fields'> = {}) => (await ask({ ...o, message })) !== null;

export function DialogHost({ labels }: { labels: DialogLabels }) {
  const [open, setOpen] = useState<Open | null>(null);
  const count = useRef(0);
  useEffect(() => {
    show = (o) => new Promise<Answer>((done) => setOpen((before) => { before?.done(null); return { ...o, key: ++count.current, done }; }));
    return () => { show = null; };
  }, []);
  return open ? <Dialog {...open} key={open.key} labels={labels} done={(a) => { setOpen(null); open.done(a); }} /> : null;
}

function Dialog({ title, message, fields = [], confirm, danger, labels, done }: DialogOptions & { labels: DialogLabels; done: (a: Answer) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.name, f.value ?? ''])));
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);       // showModal keeps focus inside and closes on Esc

  return (
    <dialog ref={ref} aria-labelledby="dialog-title" onCancel={(e) => { e.preventDefault(); done(null); }}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-[var(--radius-card)] border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/50">
      <form className="grid gap-4 p-5 sm:p-6" onSubmit={(e) => { e.preventDefault(); done(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]))); }}>
        <div>
          <h2 id="dialog-title" className="text-lg font-semibold">{title ?? labels.title}</h2>
          {message && <p className="mt-1 whitespace-pre-line text-sm text-muted">{message}</p>}
        </div>
        {fields.map((f, i) => f.options ? (
          <label key={f.name} htmlFor={`dialog-${f.name}`} className="grid gap-1.5 text-sm">
            <span className="text-muted">{f.label}</span>
            <select id={`dialog-${f.name}`} value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-fg">
              {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
        ) : (
          <Field key={f.name} id={`dialog-${f.name}`} label={f.label} value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
            required={!f.optional} autoFocus={i === 0} inputMode={f.inputMode} pattern={f.pattern} minLength={f.minLength} maxLength={f.maxLength} />
        ))}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" data-dialog="close" onClick={() => done(null)}>{labels.close}</Button>
          <Button type="submit" data-dialog="confirm" className={danger ? '!bg-danger !text-white' : ''}>{confirm ?? labels.confirm}</Button>
        </div>
      </form>
    </dialog>
  );
}
