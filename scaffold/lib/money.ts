/** Money is handled as integer paisa internally to avoid float errors; strings at the API edge ("1500.00"). */
export const toPaisa = (amount: string | number): number => {
  const n = typeof amount === 'number' ? amount : Number(amount);
  if (!Number.isFinite(n)) throw new Error(`Invalid money amount: ${amount}`);
  return Math.round(n * 100);
};
export const fromPaisa = (paisa: number): string => (paisa / 100).toFixed(2);
export const addMoney = (a: string, b: string): string => fromPaisa(toPaisa(a) + toPaisa(b));
export const formatBdt = (amount: string | number, locale: 'en' | 'bn' = 'en'): string =>
  new Intl.NumberFormat(locale === 'bn' ? 'bn-BD' : 'en-BD', { style: 'currency', currency: 'BDT' }).format(Number(amount));
