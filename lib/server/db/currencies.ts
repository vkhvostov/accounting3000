import { getDb } from "./client";
import { currencies } from "./schema";

/** Lists global currency reference data ordered by code. */
export async function listCurrencies() {
  return getDb().select().from(currencies).orderBy(currencies.code);
}
