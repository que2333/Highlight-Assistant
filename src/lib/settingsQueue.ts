export class SettingsQueue<T extends object> {
  private saved: T | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private patches = new Map<number, Partial<T>>();
  private sequence = 0;

  constructor(
    private save: (value: T) => Promise<T>,
    private publish: (value: T) => void,
    private reload?: () => Promise<T>,
  ) {}

  get isSaving() { return this.patches.size > 0; }

  async flush() {
    while (this.isSaving) await this.tail;
  }

  replace(value: T) {
    this.saved = value;
    this.render();
  }

  private render() {
    if (!this.saved) return;
    let value = { ...this.saved };
    for (const patch of this.patches.values()) value = { ...value, ...patch };
    this.publish(value);
  }

  commit(patch: Partial<T>): Promise<T> {
    if (!this.saved) return Promise.reject(new Error("设置尚未加载，请稍后再试。"));
    const sequence = ++this.sequence;
    this.patches.set(sequence, patch);
    this.render();
    const result = this.tail.then(async () => {
      try {
        const saved = await this.save({ ...this.saved!, ...patch });
        this.saved = saved;
        return saved;
      } catch (error) {
        if (this.reload) {
          try { this.saved = await this.reload(); } catch {}
        }
        throw error;
      } finally {
        this.patches.delete(sequence);
        this.render();
      }
    });
    this.tail = result.catch(() => undefined);
    return result;
  }
}
