import type {
  ExchangeJob,
  ExchangeJobRunner,
  IExchangeJobDispatcher,
} from "@univerjs-pro/collaboration-exchange-service";

export const EXCHANGE_QUEUE_KEY = "univer:exchange:jobs";

export interface RedisListProducer {
  lPush(key: string, element: string): Promise<number>;
}

export interface RedisListConsumer {
  brPop(key: string, timeout: number): Promise<{ key: string; element: string } | null>;
}

/**
 * Dispatches JSON-serializable `ExchangeJob` payloads onto a Redis list consumed by independent
 * Exchange Worker processes. Production systems may substitute BullMQ, SQS, RabbitMQ, or PG queues.
 */
export class RedisExchangeJobDispatcher implements IExchangeJobDispatcher {
  constructor(
    private readonly redis: RedisListProducer,
    private readonly queueKey: string = EXCHANGE_QUEUE_KEY,
  ) {}

  async dispatch(job: ExchangeJob): Promise<void> {
    await this.redis.lPush(this.queueKey, JSON.stringify(job));
  }
}

export interface ExchangeJobConsumerHandle {
  stop(): Promise<void>;
}

/**
 * Consumes Exchange jobs sequentially (concurrency = 1 per Worker OS process) so each Worker
 * isolates memory/OOM and can be recycled cleanly between jobs.
 */
export function startExchangeJobConsumer(
  redis: RedisListConsumer,
  runner: ExchangeJobRunner,
  workerID: string,
  queueKey: string = EXCHANGE_QUEUE_KEY,
): ExchangeJobConsumerHandle {
  let stopping = false;

  const loop = (async () => {
    while (!stopping) {
      let item: { key: string; element: string } | null;
      try {
        // Short blocking timeout so SIGTERM exits promptly once idle.
        item = await redis.brPop(queueKey, 2);
      } catch (error) {
        if (stopping) break;
        console.error(`[${workerID}] redis queue read failed: ${error instanceof Error ? error.message : String(error)}`);
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        continue;
      }
      if (!item) continue;

      let job: ExchangeJob;
      try {
        job = JSON.parse(item.element) as ExchangeJob;
      } catch (error) {
        console.error(`[${workerID}] dropped malformed exchange job payload: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }

      const outcome = await runner.run(job);
      console.info(`[${workerID}] ${job.kind} taskID=${job.taskID} outcome=${outcome.status}`);
    }
  })();

  return {
    async stop() {
      stopping = true;
      await loop;
    },
  };
}
