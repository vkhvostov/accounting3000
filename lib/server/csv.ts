export type ExportRow = {
  account: string;
  currencyCode: string;
  bookedOn: string;
  type: string;
  category: string | null;
  merchant: string | null;
  description: string | null;
  amountMinor: number;
  minorUnit: number;
};

/** Quotes text and neutralizes spreadsheet formulas, including whitespace-prefixed formulas. */
export function csvCell(value: string | null): string {
  const text = value ?? "";
  const safeText = /^\s*[=+\-@]|^[\t\r\n]/.test(text) ? `'${text}` : text;
  return `"${safeText.replaceAll('"', '""')}"`;
}

/** Formats export rows as a UTF-8 BOM spreadsheet-safe CSV string. */
export function formatTransactionsCsv(rows: ExportRow[]): string {
  const lines = rows.map((row) => {
    const digits = Math.abs(row.amountMinor)
      .toString()
      .padStart(row.minorUnit + 1, "0");
    const magnitude =
      row.minorUnit === 0 ? digits : `${digits.slice(0, -row.minorUnit)}.${digits.slice(-row.minorUnit)}`;
    const amount = `${row.amountMinor < 0 ? "-" : ""}${magnitude}`;
    return [
      ...[row.account, row.currencyCode, row.bookedOn, row.type, row.category, row.merchant, row.description].map(
        csvCell,
      ),
      amount,
    ].join(",");
  });
  return `\uFEFFaccount,currency,date,type,category,merchant,description,amount\r\n${lines.length ? `${lines.join("\r\n")}\r\n` : ""}`;
}
