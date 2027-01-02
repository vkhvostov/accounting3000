import { NextResponse, type NextRequest } from "next/server";

import { getSessionUser } from "@/lib/server/auth";
import { formatTransactionsCsv } from "@/lib/server/csv";
import { findOwnedAccount } from "@/lib/server/db/accounts";
import { findOwnedCategory } from "@/lib/server/db/categories";
import { transactionsForExport } from "@/lib/server/db/transactions";
import { MoneyRangeError, parseAnalyticsFilters } from "@/lib/server/validation";

export const dynamic = "force-dynamic";

/** Downloads bounded, filtered transactions, including transfer legs, as spreadsheet-safe UTF-8 CSV. */
export async function GET(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const params = request.nextUrl.searchParams;
  if (params.get("format") !== "csv") {
    return NextResponse.json({ error: "format must be csv" }, { status: 400 });
  }

  const rawQuery: Record<string, string | undefined> = {
    from: params.get("from") ?? undefined,
    to: params.get("to") ?? undefined,
    accountId: params.get("accountId") ?? undefined,
    categoryId: params.get("categoryId") ?? undefined,
    type: params.get("type") ?? undefined,
  };
  const filters = parseAnalyticsFilters(rawQuery);
  if ("error" in filters) {
    return NextResponse.json({ error: filters.error }, { status: 400 });
  }

  try {
    if (filters.accountId !== undefined && !(await findOwnedAccount(filters.accountId, user.id))) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }
    if (filters.categoryId !== undefined && !(await findOwnedCategory(filters.categoryId, user.id))) {
      return NextResponse.json({ error: "Category not found" }, { status: 404 });
    }

    const rows = await transactionsForExport(user.id, filters);
    const csv = formatTransactionsCsv(rows);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="transactions.csv"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 422 });
    }
    console.error("CSV export failed:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
