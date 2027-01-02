import type en from "@/messages/en.json";
import type uk from "@/messages/uk.json";

type HasKeysOf<Catalogue extends Reference, Reference> = Catalogue;

export type CataloguesMatchEnglish = [
  HasKeysOf<typeof uk, typeof en>,
  HasKeysOf<typeof en, typeof uk>,
];
