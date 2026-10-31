import { randomUUID } from "node:crypto";
import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  BatchWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import type {
  AuditEvent,
  DoseLog,
  Invitation,
  Medicine,
  NotificationRecord,
  ProfessionalCode,
  Share,
  ShareKind,
  StoredDocument,
  User,
} from "../types";
import { DuplicateEmailError } from "./errors";
import { decideClaim } from "./notification-claim";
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
 *   USER#<patient>     INVITE#<id>                         Invitation
 *   INVITE#<sha256>    INVITE                              { patientId, id }  (token lookup)
 *   USER#<patient>     SHARE#<kind>#<granteeId>            Share  (authoritative)
 *   GRANTEE#<grantee>  SHARE#<patientId>#<kind>            Share  (copy, discovery only)
 *   USER#<patient>     AUDIT#<iso>#<id>                    AuditEvent
 *   USER#<owner>       DOC#<id>                            StoredDocument metadata
 *   PROCODE#<sha256>   CODE                                ProfessionalCode
 *   REMINDERS          USER#<id>                           reminder work list
 *   NOTIF#<who>#<date> <key>                               NotificationRecord
 */
export interface DynamoOptions {
  tableName: string;
  region: string;
  /** Only for DynamoDB Local / emulators. Leave unset for real AWS. */
  endpoint?: string;
  /** Tests only: called before every command is sent, so a test can make a chosen write fail. */
  beforeSend?: (command: unknown) => void | Promise<void>;
}

type Item<T> = T & { pk: string; sk: string };

const userKey = (userId: string) => `USER#${userId}`;
const medSk = (id: string) => `MED#${id}`;
const doseSk = (date: string, time: string, medicineId: string) => `DOSE#${date}#${time}#${medicineId}`;
const emailKey = (email: string) => `EMAIL#${email.toLowerCase()}`;
const shareSk = (kind: ShareKind, granteeId: string) => `SHARE#${kind}#${granteeId}`;
const granteeSk = (patientId: string, kind: ShareKind) => `SHARE#${patientId}#${kind}`;
const notifPk = (recipientId: string, date: string) => `NOTIF#${recipientId}#${date}`;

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
  if (options.beforeSend) {
    const hook = options.beforeSend;
    const original = client.send.bind(client);
    client.send = (async (command: unknown) => {
      await hook(command);
      return original(command as never);
    }) as typeof client.send;
  }
  const TableName = options.tableName;
  // Every read below sets ConsistentRead: real DynamoDB reads are eventually consistent by default, so a
  // just-written item (or a just-revoked share) could otherwise be missed. Emulators hide this; real AWS does not.

  async function getItem<T>(pk: string, sk: string): Promise<T | null> {
    const { Item } = await client.send(new GetCommand({ TableName, Key: { pk, sk }, ConsistentRead: true }));
    return strip(Item as Item<T> | undefined);
  }

  async function queryAll(
    input: Omit<ConstructorParameters<typeof QueryCommand>[0], "TableName">,
  ): Promise<Record<string, unknown>[]> {
    const items: Record<string, unknown>[] = [];
    let ExclusiveStartKey: Record<string, unknown> | undefined;
    do {
      const out = await client.send(new QueryCommand({ TableName, ...input, ExclusiveStartKey, ConsistentRead: true }));
      items.push(...(out.Items ?? []));
      ExclusiveStartKey = out.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }

  async function ownsMedicine(userId: string, id: string): Promise<boolean> {
    const { Item } = await client.send(
      new GetCommand({ TableName, Key: { pk: userKey(userId), sk: medSk(id) }, ProjectionExpression: "pk", ConsistentRead: true }),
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

    async updateUser(userId, patch) {
      const user = await getItem<User>(userKey(userId), "PROFILE");
      if (!user) return null;
      const updated: User = { ...user };
      for (const key of ["timeZone", "professional", "reminders", "emailVerifiedAt"] as const) {
        if (patch[key] !== undefined) Object.assign(updated, { [key]: patch[key] });
      }
      try {
        await client.send(
          new PutCommand({
            TableName,
            Item: { pk: userKey(userId), sk: "PROFILE", ...updated },
            ConditionExpression: "attribute_exists(pk)",
          }),
        );
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return null;
        throw err;
      }
      const registry = { pk: "REMINDERS", sk: userKey(userId) };
      if (updated.reminders) {
        await client.send(new PutCommand({ TableName, Item: registry }));
      } else {
        await client.send(new DeleteCommand({ TableName, Key: registry }));
      }
      return updated;
    },

    async listReminderUserIds() {
      const items = await queryAll({
        KeyConditionExpression: "pk = :pk",
        ExpressionAttributeValues: { ":pk": "REMINDERS" },
      });
      return items.map((i) => String(i.sk).replace(/^USER#/, ""));
    },

    async createInvitation(invitation) {
      await client.send(
        new PutCommand({ TableName, Item: { pk: userKey(invitation.patientId), sk: `INVITE#${invitation.id}`, ...invitation } }),
      );
      await client.send(
        new PutCommand({
          TableName,
          Item: { pk: `INVITE#${invitation.tokenHash}`, sk: "INVITE", patientId: invitation.patientId, id: invitation.id },
        }),
      );
      return invitation;
    },

    async getInvitationByTokenHash(tokenHash) {
      const ref = await getItem<{ patientId: string; id: string }>(`INVITE#${tokenHash}`, "INVITE");
      return ref ? getItem<Invitation>(userKey(ref.patientId), `INVITE#${ref.id}`) : null;
    },

    async listInvitations(patientId) {
      const items = await queryAll({
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :p)",
        ExpressionAttributeValues: { ":pk": userKey(patientId), ":p": "INVITE#" },
      });
      return (items as unknown as Item<Invitation>[])
        .map((i) => strip(i)!)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async resolveInvitation(patientId, id, status, resolvedAt) {
      try {
        const out = await client.send(
          new UpdateCommand({
            TableName,
            Key: { pk: userKey(patientId), sk: `INVITE#${id}` },
            UpdateExpression: "SET #s = :new, resolvedAt = :at",
            ConditionExpression: "attribute_exists(pk) AND #s = :pending",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: { ":new": status, ":at": resolvedAt, ":pending": "pending" },
            ReturnValues: "ALL_NEW",
          }),
        );
        return strip(out.Attributes as Item<Invitation>);
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return null;
        throw err;
      }
    },

    async upsertShare(share) {
      // The patient-side item is authoritative; the grantee-side copy is only for discovery.
      await client.send(
        new PutCommand({ TableName, Item: { pk: userKey(share.patientId), sk: shareSk(share.kind, share.granteeId), ...share } }),
      );
      await client.send(
        new PutCommand({ TableName, Item: { pk: `GRANTEE#${share.granteeId}`, sk: granteeSk(share.patientId, share.kind), ...share } }),
      );
      return share;
    },

    getShare: (patientId, granteeId, kind) => getItem<Share>(userKey(patientId), shareSk(kind, granteeId)),

    async listSharesByPatient(patientId) {
      const items = await queryAll({
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :p)",
        ExpressionAttributeValues: { ":pk": userKey(patientId), ":p": "SHARE#" },
      });
      return (items as unknown as Item<Share>[]).map((i) => strip(i)!);
    },

    async listSharesByGrantee(granteeId) {
      const items = await queryAll({
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :p)",
        ExpressionAttributeValues: { ":pk": `GRANTEE#${granteeId}`, ":p": "SHARE#" },
      });
      return (items as unknown as Item<Share>[]).map((i) => strip(i)!);
    },

    async revokeShare(patientId, granteeId, kind, at) {
      // Two separate writes, NOT a transaction: the patient-side item is authoritative, the grantee-side
      // copy is for discovery. Every access decision reads the authoritative item, so a failure after
      // the first write can never grant access. It is safe to retry: if the first write already
      // happened, the retry below finds it and rewrites the copy instead of reporting "nothing to do".
      let share: Share | null;
      try {
        const out = await client.send(
          new UpdateCommand({
            TableName,
            Key: { pk: userKey(patientId), sk: shareSk(kind, granteeId) },
            UpdateExpression: "SET #s = :revoked, revokedAt = :at",
            ConditionExpression: "attribute_exists(pk) AND #s = :active",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: { ":revoked": "revoked", ":at": at, ":active": "active" },
            ReturnValues: "ALL_NEW",
          }),
        );
        share = strip(out.Attributes as Item<Share>);
      } catch (err) {
        if (!(err instanceof ConditionalCheckFailedException)) throw err;
        const authoritative = await getItem<Share>(userKey(patientId), shareSk(kind, granteeId));
        if (!authoritative || authoritative.status !== "revoked") return null;
        const copy = await getItem<Share>(`GRANTEE#${granteeId}`, granteeSk(patientId, kind));
        if (copy?.status === "revoked") return null; // fully revoked already
        share = authoritative; // an earlier attempt died between the two writes: finish it
      }
      if (share) {
        await client.send(
          new PutCommand({ TableName, Item: { pk: `GRANTEE#${granteeId}`, sk: granteeSk(patientId, kind), ...share } }),
        );
      }
      return share;
    },

    async setShareAlert(patientId, granteeId, kind, alertOnMissed) {
      let share: Share | null;
      try {
        const out = await client.send(
          new UpdateCommand({
            TableName,
            Key: { pk: userKey(patientId), sk: shareSk(kind, granteeId) },
            UpdateExpression: "SET alertOnMissed = :a",
            ConditionExpression: "attribute_exists(pk) AND #s = :active",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: { ":a": alertOnMissed, ":active": "active" },
            ReturnValues: "ALL_NEW",
          }),
        );
        share = strip(out.Attributes as Item<Share>);
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return null;
        throw err;
      }
      if (share) {
        await client.send(
          new PutCommand({ TableName, Item: { pk: `GRANTEE#${granteeId}`, sk: granteeSk(patientId, kind), ...share } }),
        );
      }
      return share;
    },

    async appendAudit(event) {
      const full: AuditEvent = { ...event, id: randomUUID(), at: now() };
      await client.send(
        new PutCommand({ TableName, Item: { pk: userKey(event.patientId), sk: `AUDIT#${full.at}#${full.id}`, ...full } }),
      );
      return full;
    },

    async listAudit(patientId, limit) {
      const out = await client.send(
        new QueryCommand({
          TableName,
          KeyConditionExpression: "pk = :pk AND begins_with(sk, :p)",
          ExpressionAttributeValues: { ":pk": userKey(patientId), ":p": "AUDIT#" },
          ScanIndexForward: false,
          Limit: limit,
          ConsistentRead: true,
        }),
      );
      return ((out.Items ?? []) as unknown as Item<AuditEvent>[]).map((i) => strip(i)!);
    },

    async createProfessionalCode(code) {
      await client.send(new PutCommand({ TableName, Item: { pk: `PROCODE#${code.tokenHash}`, sk: "CODE", ...code } }));
      return code;
    },

    async consumeProfessionalCode(tokenHash, userId, email, at) {
      try {
        const out = await client.send(
          new UpdateCommand({
            TableName,
            Key: { pk: `PROCODE#${tokenHash}`, sk: "CODE" },
            UpdateExpression: "SET #s = :used, usedBy = :u",
            ConditionExpression: "attribute_exists(pk) AND #s = :pending AND expiresAt > :now AND email = :email",
            ExpressionAttributeNames: { "#s": "status" },
            ExpressionAttributeValues: {
              ":used": "used",
              ":u": userId,
              ":pending": "pending",
              ":now": at,
              ":email": email.toLowerCase(),
            },
            ReturnValues: "ALL_NEW",
          }),
        );
        return strip(out.Attributes as Item<ProfessionalCode>);
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return null;
        throw err;
      }
    },

    async createDocument(doc) {
      await client.send(new PutCommand({ TableName, Item: { pk: userKey(doc.ownerId), sk: `DOC#${doc.id}`, ...doc } }));
      return doc;
    },

    async listDocuments(ownerId) {
      const items = await queryAll({
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :p)",
        ExpressionAttributeValues: { ":pk": userKey(ownerId), ":p": "DOC#" },
      });
      return (items as unknown as Item<StoredDocument>[])
        .map((i) => strip(i)!)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    getDocument: (ownerId, id) => getItem<StoredDocument>(userKey(ownerId), `DOC#${id}`),

    async setDocumentShared(ownerId, id, shared) {
      try {
        const out = await client.send(
          new UpdateCommand({
            TableName,
            Key: { pk: userKey(ownerId), sk: `DOC#${id}` },
            UpdateExpression: "SET sharedWithCareTeam = :s",
            ConditionExpression: "attribute_exists(pk)",
            ExpressionAttributeValues: { ":s": shared },
            ReturnValues: "ALL_NEW",
          }),
        );
        return strip(out.Attributes as Item<StoredDocument>);
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return null;
        throw err;
      }
    },

    async deleteDocument(ownerId, id) {
      const { Attributes } = await client.send(
        new DeleteCommand({ TableName, Key: { pk: userKey(ownerId), sk: `DOC#${id}` }, ReturnValues: "ALL_OLD" }),
      );
      return strip(Attributes as Item<StoredDocument> | undefined);
    },

    async claimNotification(record, at, maxAttempts) {
      const Key = { pk: notifPk(record.recipientId, record.date), sk: record.key };
      const { Item } = await client.send(new GetCommand({ TableName, Key, ConsistentRead: true }));
      const existing = strip(Item as Item<NotificationRecord> | undefined) ?? undefined;
      const next = decideClaim(existing, record, at, maxAttempts);
      if (!next) return null;
      try {
        await client.send(
          new PutCommand({
            TableName,
            Item: { ...Key, ...next },
            ...(existing
              ? {
                  // Optimistic lock: only win if nobody changed the record since we read it.
                  ConditionExpression: "attempts = :a AND updatedAt = :u AND #s = :st",
                  ExpressionAttributeNames: { "#s": "status" },
                  ExpressionAttributeValues: { ":a": existing.attempts, ":u": existing.updatedAt, ":st": existing.status },
                }
              : { ConditionExpression: "attribute_not_exists(pk)" }),
          }),
        );
      } catch (err) {
        if (err instanceof ConditionalCheckFailedException) return null;
        throw err;
      }
      return next;
    },

    async finishNotification(recipientId, date, key, status, at, errorCode) {
      await client.send(
        new UpdateCommand({
          TableName,
          Key: { pk: notifPk(recipientId, date), sk: key },
          UpdateExpression:
            status === "failed"
              ? "SET #s = :s, updatedAt = :at, lastErrorCode = :c"
              : "SET #s = :s, updatedAt = :at REMOVE lastErrorCode",
          ConditionExpression: "attribute_exists(pk)",
          ExpressionAttributeNames: { "#s": "status" },
          ExpressionAttributeValues:
            status === "failed" ? { ":s": status, ":at": at, ":c": errorCode ?? "UNKNOWN" } : { ":s": status, ":at": at },
        }),
      ).catch((err) => {
        if (!(err instanceof ConditionalCheckFailedException)) throw err;
      });
    },

    async listNotifications(recipientId, date) {
      const items = await queryAll({
        KeyConditionExpression: "pk = :pk",
        ExpressionAttributeValues: { ":pk": notifPk(recipientId, date) },
      });
      return (items as unknown as Item<NotificationRecord>[]).map((i) => strip(i)!);
    },
  };
}
