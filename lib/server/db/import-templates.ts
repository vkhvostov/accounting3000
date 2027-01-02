import { asc, eq, sql } from "drizzle-orm";

import { getDb } from "./client";
import { importTemplates, type ImportTemplateRow, type NewImportTemplate } from "./schema";

export async function listImportTemplates(): Promise<ImportTemplateRow[]> {
  return getDb().select().from(importTemplates).orderBy(asc(sql`lower(${importTemplates.name})`));
}

export async function findImportTemplateByName(name: string): Promise<ImportTemplateRow | null> {
  const [row] = await getDb()
    .select()
    .from(importTemplates)
    .where(sql`lower(${importTemplates.name}) = lower(${name})`)
    .limit(1);
  return row ?? null;
}

export async function insertImportTemplate(values: NewImportTemplate): Promise<ImportTemplateRow> {
  const [row] = await getDb().insert(importTemplates).values(values).returning();
  return row!;
}

export async function deleteImportTemplateById(templateId: string): Promise<boolean> {
  const deleted = await getDb()
    .delete(importTemplates)
    .where(eq(importTemplates.id, templateId))
    .returning({ id: importTemplates.id });
  return deleted.length > 0;
}
