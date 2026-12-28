import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { WidgetRecordSchema, type WidgetRecord } from "../shared/schema";

const PersistedStoreSchema = z.object({
  version: z.literal(1),
  widgets: z.array(WidgetRecordSchema),
});

export function resolveDefaultDataDir(): string {
  const paseoHome = process.env.PASEO_HOME?.trim() || path.join(os.homedir(), ".paseo");
  return path.join(paseoHome, "plugin-data", "paseo-panel");
}

export class PanelStorage {
  private readonly dataDir: string;
  private readonly filePath: string;
  private writeChain: Promise<void> = Promise.resolve();
  private widgets: WidgetRecord[] = [];
  private loaded = false;

  constructor(dataDir: string = resolveDefaultDataDir()) {
    this.dataDir = dataDir;
    this.filePath = path.join(dataDir, "widgets.json");
  }

  getDataDir(): string {
    return this.dataDir;
  }

  async init(): Promise<void> {
    if (this.loaded) return;
    await fs.mkdir(this.dataDir, { recursive: true });
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const parsedJson = JSON.parse(raw);
      const parsed = PersistedStoreSchema.safeParse(parsedJson);
      if (parsed.success) {
        this.widgets = parsed.data.widgets;
      } else {
        // Recover valid widgets individually and back up the original file
        const backupPath = `${this.filePath}.invalid-${Date.now()}`;
        await fs.copyFile(this.filePath, backupPath).catch(() => {});
        const maybeWidgets = Array.isArray((parsedJson as { widgets?: unknown })?.widgets)
          ? (parsedJson as { widgets: unknown[] }).widgets
          : [];
        this.widgets = [];
        for (const item of maybeWidgets) {
          const r = WidgetRecordSchema.safeParse(item);
          if (r.success) this.widgets.push(r.data);
        }
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "ENOENT") {
        const backupPath = `${this.filePath}.corrupt-${Date.now()}`;
        await fs.rename(this.filePath, backupPath).catch(() => {});
      }
      this.widgets = [];
    }
    this.loaded = true;
  }

  getAll(): WidgetRecord[] {
    return [...this.widgets].sort((a, b) => a.order - b.order);
  }

  getById(id: string): WidgetRecord | undefined {
    return this.widgets.find((w) => w.id === id);
  }

  async saveAll(nextWidgets: WidgetRecord[]): Promise<void> {
    this.widgets = [...nextWidgets];
    const payload = JSON.stringify({ version: 1, widgets: this.widgets }, null, 2);
    await this.enqueueWrite(payload);
  }

  private enqueueWrite(payload: string): Promise<void> {
    const task = this.writeChain.then(async () => {
      await fs.mkdir(this.dataDir, { recursive: true });
      const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
      const handle = await fs.open(tmpPath, "wx");
      try {
        await handle.writeFile(payload, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(tmpPath, this.filePath);
    });
    this.writeChain = task.catch(() => {});
    return task;
  }
}
