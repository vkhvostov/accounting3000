import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const appUsers = pgTable(
  "app_user",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    displayName: text("display_name").notNull(),
    passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("app_user_email_unique").on(sql`lower(${table.email})`)],
);

export const sessions = pgTable(
  "session",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "cascade" }),
    // The raw token lives only in the HTTP-only browser cookie.
    tokenHash: text("token_hash").notNull(),
    userAgent: text("user_agent"),
    ipAddress: text("ip_address"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("session_token_hash_unique").on(table.tokenHash),
    index("session_user_id_idx").on(table.userId),
    index("session_expires_at_idx").on(table.expiresAt),
  ],
);

export const currencies = pgTable("currency", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  symbol: text("symbol").notNull(),
  minorUnit: smallint("minor_unit").notNull().default(2),
});

/** Singleton household settings row (`id = 1`). */
export const appSettings = pgTable(
  "app_setting",
  {
    id: smallint("id").primaryKey().default(1),
    baseCurrencyCode: text("base_currency_code").notNull().default("EUR"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("app_setting_singleton", sql`${table.id} = 1`)],
);

/** Latest cached exchange rates: `rate` units of `quoteCode` equal 1 unit of `baseCode`. */
export const exchangeRates = pgTable(
  "exchange_rate",
  {
    baseCode: text("base_code").notNull(),
    quoteCode: text("quote_code").notNull(),
    rateDate: date("rate_date").notNull(),
    rate: text("rate").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.baseCode, table.quoteCode] })],
);

export const accounts = pgTable(
  "account",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    type: text("type").notNull(),
    currencyCode: text("currency_code").notNull().default("EUR"),
    openingBalanceMinor: bigint("opening_balance_minor", { mode: "number" }).notNull().default(0),
    institution: text("institution"),
    accountRef: text("account_ref"),
    isShared: boolean("is_shared").notNull().default(true),
    includeInBalance: boolean("include_in_balance").notNull().default(true),
    isArchived: boolean("is_archived").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("account_user_id_idx").on(table.userId)],
);

export type AccountRow = typeof accounts.$inferSelect;
export type NewAccount = typeof accounts.$inferInsert;

export const categories = pgTable(
  "category",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    icon: text("icon").notNull(),
    color: text("color").notNull(),
    // Transaction types the category can be used for: a non-empty subset of expense/income.
    types: text("types").array().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("category_user_id_idx").on(table.userId),
    uniqueIndex("category_name_unique").on(sql`lower(${table.name})`),
  ],
);

export type CategoryRow = typeof categories.$inferSelect;
export type NewCategory = typeof categories.$inferInsert;

export const transactions = pgTable(
  "transaction",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id").references(() => categories.id, {
      onDelete: "set null",
    }),
    createdById: uuid("created_by_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "cascade" }),
    // expense | income | transfer. The sign of amountMinor must match (see the CHECK below).
    type: text("type").notNull(),
    // Shared by the two legs of a transfer; null for every other transaction.
    transferGroupId: uuid("transfer_group_id"),
    // Negative values are expenses; positive values are income. A transfer leg is negative on source and positive on destination.
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    description: text("description"),
    notes: text("notes"),
    merchant: text("merchant_name"),
    // YYYY-MM-DD: date used for filtering and reports.
    bookedOn: date("booked_on").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("transaction_amount_non_zero", sql`${table.amountMinor} <> 0`),
    check(
      "transaction_type_matches_amount",
      sql`(${table.type} = 'expense' AND ${table.amountMinor} < 0) OR (${table.type} = 'income' AND ${table.amountMinor} > 0) OR ${table.type} = 'transfer'`,
    ),
    check("transaction_transfer_group", sql`(${table.type} = 'transfer') = (${table.transferGroupId} IS NOT NULL)`),
    index("transaction_transfer_group_id_idx").on(table.transferGroupId),
    index("transaction_account_booked_on_idx").on(table.accountId, table.bookedOn),
    index("transaction_category_id_idx").on(table.categoryId),
  ],
);

export type TransactionRow = typeof transactions.$inferSelect;
export type NewTransaction = typeof transactions.$inferInsert;
