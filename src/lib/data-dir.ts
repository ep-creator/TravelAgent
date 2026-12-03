import { join } from "node:path";

/** Pasta base de dados graváveis (.data por padrão, ou DATA_DIR no Docker / servidor). */
export function dataDir(): string {
  const custom = process.env.DATA_DIR?.trim();
  return custom || join(process.cwd(), ".data");
}

export function dataPath(...parts: string[]): string {
  return join(dataDir(), ...parts);
}
