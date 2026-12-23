import amqp, { type Channel, type ChannelModel, type ConfirmChannel, type ConsumeMessage } from "amqplib";
import type {
  ExchangeJob,
  ExchangeJobRunner,
  IExchangeJobDispatcher,
} from "@univerjs-pro/collaboration-exchange-service";

export const EXCHANGE_JOB_QUEUE = "univer.exchange.jobs";
export const EXCHANGE_DLX = "univer.exchange.dlx";
export const EXCHANGE_DLQ = "univer.exchange.jobs.dlq";

/**
 * Declares the durable work queue and its dead-letter queue idempotently.
 * Both intake nodes and Workers assert the same topology on startup.
 */
async function assertExchangeTopology(channel: Channel): Promise<void> {
  await channel.assertExchange(EXCHANGE_DLX, "direct", { durable: true });
  await channel.assertQueue(EXCHANGE_DLQ, { durable: true });
  await channel.bindQueue(EXCHANGE_DLQ, EXCHANGE_DLX, EXCHANGE_DLQ);

  await channel.assertQueue(EXCHANGE_JOB_QUEUE, {
    durable: true,
    deadLetterExchange: EXCHANGE_DLX,
    deadLetterRoutingKey: EXCHANGE_DLQ,
  });
}

/**
 * Production-grade RabbitMQ dispatcher using Publisher Confirms and persistent messages.
 * Ensures the broker has persisted the job before `dispatch()` resolves so failed
 * publishes surface immediately instead of leaving tasks stuck in `pending`.
 */
export class RabbitMqExchangeJobDispatcher implements IExchangeJobDispatcher {
  private constructor(
    private readonly connection: ChannelModel,
    private readonly channel: ConfirmChannel,
  ) {}

  static async create(url: string, label: string): Promise<RabbitMqExchangeJobDispatcher> {
    const connection = await amqp.connect(url);
    connection.on("error", (error) => console.error(`[${label}] rabbitmq connection error: ${error.message}`));
    const channel = await connection.createConfirmChannel();
    channel.on("error", (error) => console.error(`[${label}] rabbitmq channel error: ${error.message}`));
    await assertExchangeTopology(channel);
    return new RabbitMqExchangeJobDispatcher(connection, channel);
  }

  dispatch(job: ExchangeJob): Promise<void> {
    const payload = Buffer.from(JSON.stringify(job), "utf8");
    return new Promise<void>((resolve, reject) => {
      this.channel.sendToQueue(
        EXCHANGE_JOB_QUEUE,
        payload,
        {
          persistent: true,
          contentType: "application/json",
          messageId: job.taskID,
        },
        (error) => {
          if (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
            return;
          }
          resolve();
        },
      );
    });
  }

  async close(): Promise<void> {
    await this.channel.close();
    await this.connection.close();
  }
}

export interface ExchangeJobConsumerHandle {
  /** Stops pulling new deliveries while keeping the channel open so in-flight work can ack. */
  stopAccepting(): Promise<void>;
  /** Waits for any in-flight message handler to ack/nack, then closes the channel and connection. */
  close(): Promise<void>;
}

/**
 * Consumes Exchange jobs from RabbitMQ with `prefetch(1)` fair dispatch and manual acks.
 * Malformed payloads or unexpected runner exceptions are nacked without requeue so they route
 * to the dead-letter queue (`univer.exchange.jobs.dlq`) instead of causing an infinite loop.
 */
export async function startRabbitMqExchangeJobConsumer(
  url: string,
  runner: ExchangeJobRunner,
  workerID: string,
): Promise<ExchangeJobConsumerHandle> {
  const connection = await amqp.connect(url);
  connection.on("error", (error) => console.error(`[${workerID}] rabbitmq connection error: ${error.message}`));
  const channel = await connection.createChannel();
  channel.on("error", (error) => console.error(`[${workerID}] rabbitmq channel error: ${error.message}`));

  await assertExchangeTopology(channel);
  // Fair dispatch: hold at most one unacknowledged heavy conversion per Worker process.
  await channel.prefetch(1);

  let inFlight: Promise<void> = Promise.resolve();

  const handleMessage = async (msg: ConsumeMessage): Promise<void> => {
    let job: ExchangeJob;
    try {
      job = JSON.parse(msg.content.toString("utf8")) as ExchangeJob;
    } catch (error) {
      console.error(`[${workerID}] invalid job JSON, routing to DLQ:`, error);
      channel.nack(msg, false, false);
      return;
    }

    try {
      console.info(`[${workerID}] exchange.job.start taskID=${job.taskID} kind=${job.kind}`);
      await runner.run(job);
      console.info(`[${workerID}] exchange.job.done taskID=${job.taskID} kind=${job.kind}`);
      channel.ack(msg);
    } catch (error) {
      console.error(`[${workerID}] exchange.job.error taskID=${job.taskID}, routing to DLQ:`, error);
      channel.nack(msg, false, false);
    }
  };

  const { consumerTag } = await channel.consume(
    EXCHANGE_JOB_QUEUE,
    (msg) => {
      if (!msg) return;
      inFlight = handleMessage(msg);
    },
    { noAck: false },
  );

  let cancelled = false;
  return {
    async stopAccepting() {
      if (cancelled) return;
      cancelled = true;
      await channel.cancel(consumerTag);
    },
    async close() {
      if (!cancelled) {
        cancelled = true;
        await channel.cancel(consumerTag).catch(() => undefined);
      }
      await inFlight;
      await channel.close();
      await connection.close();
    },
  };
}
