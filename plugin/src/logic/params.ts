/**
 * Device parameter pages. Live's banks hold up to 8 parameters; the deck has 6 dials, so a bank with more
 * than 6 has a second half (parameters 7–8). Pressing the lit bank key again flips halves.
 */
export interface Param {
  index: number; // index in device.parameters
  name: string;
  value: number;
  min: number;
  max: number;
  quantized: boolean;
  display: string;
}

export interface Bank {
  index: number;
  count: number;
  names: string[];
  params: Param[];
}

export const DIALS = 6;

export function halves(bank: Bank | null): number {
  return bank && bank.params.length > DIALS ? 2 : 1;
}

export function paramForSlot(bank: Bank | null, half: number, slot: number): Param | null {
  if (!bank) return null;
  const i = (half > 0 && halves(bank) > 1 ? DIALS : 0) + slot;
  return bank.params[i] ?? null;
}

export function pageLabel(bank: Bank | null, half: number): string {
  if (!bank || bank.count === 0) return "";
  const name = bank.names[bank.index] ?? `Bank ${bank.index + 1}`;
  return halves(bank) > 1 ? `${name} ${half + 1}/2` : name;
}

/** Parse /live/ext/device/get/bank args. */
export function parseBank(args: readonly unknown[]): Bank {
  const index = Number(args[0] ?? 0);
  const count = Number(args[1] ?? 0);
  const names = args.slice(2, 2 + count).map(String);
  const params: Param[] = [];
  for (let i = 2 + count; i + 6 < args.length; i += 7) {
    params.push({
      index: Number(args[i]), name: String(args[i + 1]), value: Number(args[i + 2]),
      min: Number(args[i + 3]), max: Number(args[i + 4]), quantized: Boolean(Number(args[i + 5])),
      display: String(args[i + 6]),
    });
  }
  return { index, count, names, params };
}
