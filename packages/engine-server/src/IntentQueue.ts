import { TurnSchema, type Turn } from "@openfront/engine-api/Schemas";

/**
 * Validated, ordered turn queue. The caller must bind every intent's clientID
 * to the authenticated websocket identity before enqueueing.
 */
export class IntentQueue {
  private readonly turns: Turn[] = [];
  private lastTurnNumber = -1;

  enqueue(input: unknown): Turn {
    const parsed = TurnSchema.parse(input);
    if (parsed.turnNumber <= this.lastTurnNumber) {
      throw new Error("turn number must be strictly increasing");
    }
    this.lastTurnNumber = parsed.turnNumber;
    this.turns.push(parsed);
    return parsed;
  }

  dequeue(): Turn | undefined {
    return this.turns.shift();
  }

  get size(): number {
    return this.turns.length;
  }

  clear(): void {
    this.turns.length = 0;
    this.lastTurnNumber = -1;
  }
}
