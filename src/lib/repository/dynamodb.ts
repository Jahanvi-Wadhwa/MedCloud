import { randomUUID } from "node:crypto";
import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  BatchWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";
import type { DoseLog, Medicine, User } from "../types";
import { DuplicateEmailError } from "./errors";
import type { Repository } from "./types";

/**
 * Single-table design. All of a user's data shares the partition key USER#<id>, so every query is
 * scoped to one user and ownership is enforced by the key itself.
 *
 *   pk                 sk                                  item
 *   USER#<id>          PROFILE                             User
 *   USER#<id>          MED#<medicineId>                    Medicine
 *   USER#<id>          DOSE#<date>#<HH:mm>#<medicineId>    DoseLog (one per dose, so no duplicates)
 *   EMAIL#<lowercase>  EMAIL                               { userId }  (unique-email lock)
 */
export interface DynamoOptions {
  tableName: string;
  region: string;
  /** Only for DynamoDB Local / emulators. Leave unset for real AWS. */
  endpoint?: string;
}

type Item<T> = T & { pk: string; sk: string };

const userKey = (userId: string) => `USER#${userId}`;
const medSk = (id: string) => `MED#${id}`;
const doseSk = (date: string, time: string, medicineId: string) => `DOSE#${date}#${time}#${medicineId}`;
const emailKey = (email: string) => `EMAIL#${email.toLowerCase()}`;

function strip<T>(item: Item<T> | undefined): T | null {
  if (!item) return null;
  const { pk: _pk, sk: _sk, ...rest } = item;
  void _pk;
  void _sk;
  return rest as T;
}

const now = () => new Date().toISOString();

export function createDynamoRepository(options: DynamoOptions): Repository {
  // Credentials come from the standard AWS provider chain: environment variables (AWS Academy's
  // temporary keys), the shared credentials file, or an attached IAM role. Nothing is hardcoded.
  const client = DynamoDBDocumentClient.from(
    new DynamoDBClient({
      region: options.region,
      ...(options.endpoint ? { endpoint: options.endpoint } : {}),
    }),
    { marshallOptions: { removeUndefinedValues: true } },
  );
  const TableName = options.tableName;

  async function getItem<T>(pk: string, sk: string): Promise<T | null> {
    const { Item } = await client.send(new GetCommand({ TableName, Key: { pk, sk } }));
    return strip(Item as Item<T> | undefined);
  }

  async function queryAll(
    input: Omit<ConstructorParameters<typeof QueryCommand>[0], "TableName">,
  ): Promise<Record<string, unknown>[]> {
    const items: Record<string, unknown>[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const out = await client.send(new QueryCommand({ TableName, ...input, ExclusiveStartKey }));
      items.push(...(out.Items ?? []));
      ExclusiveStartKey = out.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }

  async function ownsMedicine(userId: string, id: string): Promise<boolean> {
    const { Item } = await client.send(
      new GetCommand({ TableName, Key: { pk: userKey(userId), sk: medSk(id) }, ProjectionExpression: "pk" }),
    );
    return Boolean(Item);
  }

  return {
    backend: "dynamodb",
    description: `Amazon DynamoDB table “${options.tableName}” (${options.region})`,

    async findUserByEmail(email) {
      const lock = await getItem<{ userId: string }>(emailKey(email), "EMAIL");
      return lock ? this.findUserById(lock.userId) : null;
    },

    findUserById: (id) => getItem<User>(userKey(id), "PROFILE"),

    async createUser(input) {
      const user: User = { ...input, email: input.email, id: randomUUID(), createdAt: now() };
      try {
        await client.send(
          new PutCommand({
            TableName,
            Item: { pk: emailKey(input.email), sk: "EMAIL", userId: user.id },
            ConditionExpression: "attribute_not_exists(pk)",
          }),
        );
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) throw new DuplicateEmailError();
        throw err;
      }
      try {
        await client.send(new PutCommand({ TableName, Item: { pk: userKey(user.id), sk: "PROFILE", ...user } }));
      } catch (err) {
        // Don't leave an email locked to an account that was never created.
        await client
          .send(new DeleteCommand({ TableName, Key: { pk: emailKey(input.email), sk: "EMAIL" } }))
          .catch(() => undefined);
        throw err;
      }
      return user;
    },

    async listMedicines(userId) {
      const items = await queryAll({
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :p)",
        ExpressionAttributeValues: { ":pk": userKey(userId), ":p": "MED#" },
      });
      return (items as unknown as Item<Medicine>[]).map((i) => strip(i)!).sort((a, b) => a.name.localeCompare(b.name));
    },

    getMedicine: (userId, id) => getItem<Medicine>(userKey(userId), medSk(id)),

    async createMedicine(userId, input) {
      const medicine: Medicine = { ...input, id: randomUUID(), userId, createdAt: now(), updatedAt: now() };
      await client.send(
        new PutCommand({ TableName, Item: { pk: userKey(userId), sk: medSk(medicine.id), ...medicine } }),
      );
      return medicine;
    },

    async updateMedicine(userId, id, input) {
      const existing = await getItem<Medicine>(userKey(userId), medSk(id));
      if (!existing) return null;
      // Replace, don't merge, so clearing an optional field (e.g. end date) really clears it.
      const updated: Medicine = { ...input, id, userId, createdAt: existing.createdAt, updatedAt: now() };
      try {
        await client.send(
          new PutCommand({
            TableName,
            Item: { pk: userKey(userId), sk: medSk(id), ...updated },
            ConditionExpression: "attribute_exists(pk)",
          }),
        );
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return null; // deleted meanwhile
        throw err;
      }
      return updated;
    },

    async deleteMedicine(userId, id) {
      const { Attributes } = await client.send(
        new DeleteCommand({
          TableName,
          Key: { pk: userKey(userId), sk: medSk(id) },
          ReturnValues: "ALL_OLD",
        }),
      );
      if (!Attributes) return false;
      const doses = await queryAll({
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :p)",
        FilterExpression: "medicineId = :m",
        ExpressionAttributeValues: { ":pk": userKey(userId), ":p": "DOSE#", ":m": id },
        ProjectionExpression: "pk, sk",
      });
      for (let i = 0; i < doses.length; i += 25) {
        let requests: { DeleteRequest: { Key: Record<string, unknown> } }[] = doses
          .slice(i, i + 25)
          .map((d) => ({ DeleteRequest: { Key: { pk: d.pk, sk: d.sk } } }));
        for (let attempt = 0; requests.length > 0 && attempt < 5; attempt++) {
          const out = await client.send(new BatchWriteCommand({ RequestItems: { [TableName]: requests } }));
          requests = (out.UnprocessedItems?.[TableName] ?? []) as typeof requests;
        }
        if (requests.length > 0) throw new Error("Could not delete all dose history for this medicine.");
      }
      return true;
    },

    async listDoseLogs(userId, from, to) {
      const items = await queryAll({
        KeyConditionExpression: "pk = :pk AND sk BETWEEN :a AND :b",
        ExpressionAttributeValues: { ":pk": userKey(userId), ":a": `DOSE#${from}`, ":b": `DOSE#${to}#~` },
      });
      return (items as unknown as Item<DoseLog>[]).map((i) => strip(i)!);
    },

    async recordDose(userId, input) {
      if (!(await ownsMedicine(userId, input.medicineId))) return null;
      const log: DoseLog = {
        id: `${input.medicineId}|${input.date}|${input.time}`,
        userId,
        medicineId: input.medicineId,
        date: input.date,
        time: input.time,
        status: input.status,
        recordedAt: now(),
      };
      // Same key for the same dose, so recording again replaces the status instead of duplicating.
      await client.send(
        new PutCommand({
          TableName,
          Item: { pk: userKey(userId), sk: doseSk(input.date, input.time, input.medicineId), ...log },
        }),
      );
      return log;
    },

    async clearDose(userId, key) {
      const { Attributes } = await client.send(
        new DeleteCommand({
          TableName,
          Key: { pk: userKey(userId), sk: doseSk(key.date, key.time, key.medicineId) },
          ReturnValues: "ALL_OLD",
        }),
      );
      return Boolean(Attributes);
    },
  };
}
